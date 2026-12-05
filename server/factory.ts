import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import type {
  CompileLawResponse,
  CompiledRule,
  CompiledRuleSpec,
  QaTestCase,
} from '../src/contract';
import { CityHallApiError } from './errors';
import { runQaGate } from './evaluator';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GEMINI_MODEL = 'gemini-3.5-flash';
const MAX_SELF_REPAIR_RETRIES = 3;

export const RAW_V2_STATUTORY_TEXT = `
FAIRFAX COUNTY ZONING ORDINANCE § 4102.6.A (DATA CENTERS):
1. In the I-2, I-3, and I-4 industrial districts, a data center is permitted by-right up to 80,000 square feet of gross floor area (sqFt <= 80000). Any facility exceeding 80,000 sq ft requires Board of Supervisors Special Exception approval.
2. In the C-3 and C-4 office districts, a data center is permitted by-right up to 40,000 square feet of gross floor area (sqFt <= 40000). Any facility exceeding 40,000 sq ft requires Special Exception approval.
3. All data center buildings must maintain a minimum setback of 200 feet from any residential zoning district lot line (distResidentialFt >= 200), otherwise Special Exception approval is required.
4. Data centers must be located at least 1 mile (5,280 feet) from a Metrorail station entrance (distMetroFt >= 5280), otherwise Special Exception review is required.

VIRGINIA CODE § 15.2-2209.5 (HB 153 / SB 94, EFFECTIVE JULY 1, 2026):
5. High Energy Use Facility (HEUF) Sound Study Mandate: Prior to local approval for any data center reasonably anticipated to require 100 megawatts (MW) or more of electrical power (powerMw < 100 avoids the mandate; powerMw >= 100 triggers NEW_2026_MANDATE), the locality must require a pre-approval sound profile site assessment evaluating noise impact on residential units and schools within 500 feet.
`.trim();

const COMPILED_SPEC_JSON_SCHEMA = {
  type: 'object',
  required: ['version', 'effectiveDate', 'statuteCitation', 'rules', 'qaTests'],
  properties: {
    version: { type: 'string' },
    effectiveDate: { type: 'string' },
    statuteCitation: { type: 'string' },
    rules: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: [
          'id',
          'title',
          'citation',
          'isNew2026',
          'checks',
          'failStatus',
          'actualTemplate',
          'thresholdLabel',
          'passExplanation',
          'failExplanation',
        ],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          citation: { type: 'string' },
          isNew2026: { type: 'boolean' },
          when: {
            type: 'object',
            required: ['field', 'op', 'value'],
            properties: {
              field: { type: 'string' },
              op: { type: 'string', enum: ['eq', 'in'] },
              value: {
                anyOf: [
                  { type: 'string' },
                  { type: 'array', items: { type: 'string' } },
                ],
              },
            },
          },
          checks: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['field', 'op', 'threshold'],
              properties: {
                field: { type: 'string' },
                op: {
                  type: 'string',
                  enum: ['lte', 'gte', 'lt', 'gt', 'eq', 'or_gte_bool'],
                },
                threshold: {
                  anyOf: [{ type: 'number' }, { type: 'string' }, { type: 'boolean' }],
                },
                secondaryBoolField: { type: 'string' },
              },
            },
          },
          failStatus: {
            type: 'string',
            enum: ['SPECIAL_EXCEPTION', 'NEW_2026_MANDATE'],
          },
          actualTemplate: { type: 'string' },
          thresholdLabel: { type: 'string' },
          passExplanation: { type: 'string' },
          failExplanation: { type: 'string' },
        },
      },
    },
    qaTests: {
      type: 'array',
      minItems: 2,
      items: {
        type: 'object',
        required: ['name', 'mockInputs', 'targetRuleId', 'expectedStatus'],
        properties: {
          name: { type: 'string' },
          mockInputs: {
            type: 'object',
            properties: {
              zone: { type: 'string' },
              sqFt: { type: 'number' },
              powerMw: { type: 'number' },
              distResidentialFt: { type: 'number' },
              distMetroFt: { type: 'number' },
              nearestMetroName: { type: 'string' },
            },
          },
          targetRuleId: { type: 'string' },
          expectedStatus: {
            type: 'string',
            enum: ['PASS', 'SPECIAL_EXCEPTION', 'NEW_2026_MANDATE'],
          },
        },
      },
    },
  },
} as const;

export function loadDefaultV2Spec(): CompiledRuleSpec {
  const specPath = join(__dirname, 'specs', 'v2.json');
  return JSON.parse(readFileSync(specPath, 'utf-8')) as CompiledRuleSpec;
}

export function getGeminiClient(stage: 'nl_extract' | 'gemini_compile'): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new CityHallApiError(
      500,
      stage,
      'GEMINI_API_KEY is not configured on the server.',
      'Set GEMINI_API_KEY in .env or the shell environment; strict live-only mode disables mock/cached LLM fallbacks.',
    );
  }
  return new GoogleGenAI({ apiKey });
}

function mergeSpecs(base: CompiledRuleSpec, amendment: CompiledRuleSpec): CompiledRuleSpec {
  const ruleMap = new Map<string, CompiledRule>();
  for (const r of base.rules) ruleMap.set(r.id, r);
  for (const r of amendment.rules) ruleMap.set(r.id, r);

  const testMap = new Map<string, QaTestCase>();
  for (const t of base.qaTests) testMap.set(t.name, t);
  for (const t of amendment.qaTests) testMap.set(t.name, t);

  return {
    version: amendment.version || base.version,
    effectiveDate: amendment.effectiveDate || base.effectiveDate,
    statuteCitation: amendment.statuteCitation || base.statuteCitation,
    rules: Array.from(ruleMap.values()),
    qaTests: Array.from(testMap.values()),
  };
}

function parseCompiledSpec(rawText: string | undefined): CompiledRuleSpec {
  if (!rawText) {
    throw new CityHallApiError(502, 'gemini_compile', 'Gemini returned an empty compilation response.');
  }
  let parsed: CompiledRuleSpec;
  try {
    parsed = JSON.parse(rawText) as CompiledRuleSpec;
  } catch (err) {
    throw new CityHallApiError(
      502,
      'gemini_compile',
      'Gemini returned invalid JSON for CompiledRuleSpec.',
      err instanceof Error ? err.message : String(err),
    );
  }

  if (!Array.isArray(parsed.rules) || parsed.rules.length === 0) {
    throw new CityHallApiError(502, 'gemini_compile', 'Compiled spec contained no rules.');
  }
  if (!Array.isArray(parsed.qaTests) || parsed.qaTests.length === 0) {
    throw new CityHallApiError(502, 'gemini_compile', 'Compiled spec contained no QA tests.');
  }
  return parsed;
}

const COMPILER_SYSTEM_INSTRUCTIONS = `You are a legal-to-spec compiler for Fairfax County, Virginia data center zoning & state energy ordinances.
Compile the provided statutory text into a deterministic CompiledRuleSpec JSON object.

Supported parcel fields in FairfaxParcelContext:
- zone (string, e.g. "I-3", "C-4", "I-5", "PTC")
- sqFt (number, building gross floor area in square feet)
- powerMw (number, IT power load in megawatts)
- distResidentialFt (number, distance in feet to nearest residential zone)
- distMetroFt (number, distance in feet to nearest Metrorail station)
- nearestMetroName (string)

Critical semantics:
- Each rule's "checks" define the PASSING condition (when all checks are true, verdict is PASS; otherwise verdict is failStatus).
- Example: "up to 80,000 sq ft by-right" => check { field: "sqFt", op: "lte", threshold: 80000 }, failStatus: "SPECIAL_EXCEPTION".
- Example: "100 MW or more triggers NEW_2026_MANDATE" => passing check is { field: "powerMw", op: "lt", threshold: 100 }, failStatus: "NEW_2026_MANDATE".
- If a rule only applies to specific zoning districts, set "when": { "field": "zone", "op": "in", "value": ["I-2", "I-3", "I-4"] }.
- Use double-brace {{field}} placeholders in actualTemplate (e.g. "{{sqFt}} sq ft", "{{powerMw}} MW").
- Every qaTest MUST include all fields referenced by the rule's "when" and "checks" in mockInputs, and test cliff-edge boundary values (e.g. N vs N+1 or N-1 vs N) for every rule.`;

/**
 * Compiles raw statutory text into a CompiledRuleSpec via Gemini live, runs all
 * generated cliff-edge qaTests through evaluateGenericRules, and performs up to
 * 3 automatic self-repair iterations if any QA test fails.
 */
export async function compileLawWithSelfRepair(
  rawLawText: string,
  previousSpec?: CompiledRuleSpec,
): Promise<CompileLawResponse> {
  const ai = getGeminiClient('gemini_compile');
  let prompt = `${COMPILER_SYSTEM_INSTRUCTIONS}\n\nSTATUTORY TEXT TO COMPILE:\n${rawLawText}`;

  let lastSpec: CompiledRuleSpec | null = null;
  let lastQaReport = null;

  for (let attempt = 1; attempt <= MAX_SELF_REPAIR_RETRIES + 1; attempt++) {
    let response;
    try {
      response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseJsonSchema: COMPILED_SPEC_JSON_SCHEMA,
          temperature: 0.1,
        },
      });
    } catch (err) {
      throw new CityHallApiError(
        502,
        'gemini_compile',
        'Live Gemini compilation request failed.',
        err instanceof Error ? err.message : String(err),
      );
    }

    const compiled = parseCompiledSpec(response.text);
    const candidateSpec = previousSpec ? mergeSpecs(previousSpec, compiled) : compiled;
    const qaReport = runQaGate(candidateSpec);

    lastSpec = candidateSpec;
    lastQaReport = qaReport;

    if (qaReport.allPassed) {
      return {
        spec: candidateSpec,
        qaReport,
        attempts: attempt,
      };
    }

    const failures = qaReport.results
      .filter((r) => !r.passed)
      .map(
        (r) =>
          `- Test "${r.name}" (targetRuleId=${r.targetRuleId}): expected ${r.expectedStatus}, got ${r.actualStatus}`,
      )
      .join('\n');

    prompt = `${COMPILER_SYSTEM_INSTRUCTIONS}

Your previous CompiledRuleSpec failed the deterministic QA Gate (${qaReport.passed}/${qaReport.total} passed).
Fix the rules, thresholds, operators ("checks" must describe the PASS condition!), or mockInputs so 100% of qaTests pass.

FAILURES:
${failures}

PREVIOUS SPEC JSON:
${JSON.stringify(compiled, null, 2)}

ORIGINAL STATUTORY TEXT:
${rawLawText}`;
  }

  throw new CityHallApiError(
    502,
    'qa_gate',
    `Self-repair failed QA Gate after ${MAX_SELF_REPAIR_RETRIES} repair retries (${lastQaReport?.passed ?? 0}/${lastQaReport?.total ?? 0} passing).`,
    lastSpec ? JSON.stringify(lastQaReport?.results.filter((r) => !r.passed)) : undefined,
  );
}
