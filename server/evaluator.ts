import type {
  CompiledRule,
  CompiledRuleSpec,
  FairfaxParcelContext,
  OverallComplianceStatus,
  QaReport,
  QaTestResult,
  RuleCheck,
  RuleVerdict,
  RuleWhenCondition,
} from '../src/contract';

type ParcelValues = FairfaxParcelContext | Record<string, string | number | boolean | undefined>;

function matchesWhen(when: RuleWhenCondition | undefined, values: ParcelValues): boolean {
  if (!when) return true;
  const raw = (values as Record<string, unknown>)[when.field];
  if (raw === undefined || raw === null) return false;

  const normalized = String(raw).trim().toUpperCase();
  if (when.op === 'eq') {
    return normalized === String(when.value).trim().toUpperCase();
  }
  if (when.op === 'in') {
    const allowed = Array.isArray(when.value) ? when.value : [when.value];
    return allowed.some((item) => normalized === String(item).trim().toUpperCase());
  }
  return false;
}

function evaluateCheck(check: RuleCheck, values: ParcelValues): boolean {
  const record = values as Record<string, unknown>;
  const rawValue = record[check.field];

  if (check.op === 'eq') {
    if (typeof check.threshold === 'number') {
      const num = Number(rawValue);
      return Number.isFinite(num) && num === check.threshold;
    }
    if (typeof check.threshold === 'boolean') {
      return Boolean(rawValue) === check.threshold;
    }
    return String(rawValue ?? '').trim().toUpperCase() === String(check.threshold).trim().toUpperCase();
  }

  const numericValue = Number(rawValue);
  const numericThreshold = Number(check.threshold);
  if (!Number.isFinite(numericValue) || !Number.isFinite(numericThreshold)) {
    return false;
  }

  switch (check.op) {
    case 'lte':
      return numericValue <= numericThreshold;
    case 'gte':
      return numericValue >= numericThreshold;
    case 'lt':
      return numericValue < numericThreshold;
    case 'gt':
      return numericValue > numericThreshold;
    case 'or_gte_bool': {
      const boolSatisfied = check.secondaryBoolField
        ? Boolean(record[check.secondaryBoolField])
        : false;
      return numericValue >= numericThreshold || boolSatisfied;
    }
    default:
      return false;
  }
}

function formatTemplate(template: string, values: ParcelValues): string {
  const record = values as Record<string, unknown>;
  return template.replace(/\$\{(\w+)\}|\{\{(\w+)\}\}|\{(\w+)\}/g, (_match, k1?: string, k2?: string, k3?: string) => {
    const key = k1 ?? k2 ?? k3 ?? '';
    const val = record[key];
    if (val === undefined || val === null) return 'N/A';
    if (typeof val === 'number') return val.toLocaleString('en-US');
    return String(val);
  });
}

function evaluateSingleRule(rule: CompiledRule, values: ParcelValues): RuleVerdict {
  const passed = rule.checks.length > 0 && rule.checks.every((check) => evaluateCheck(check, values));
  return {
    ruleId: rule.id,
    title: rule.title,
    citation: rule.citation,
    status: passed ? 'PASS' : rule.failStatus,
    isNew2026: rule.isNew2026,
    actualValue: formatTemplate(rule.actualTemplate, values),
    thresholdLabel: rule.thresholdLabel,
    explanation: passed ? rule.passExplanation : rule.failExplanation,
  };
}

/**
 * Pure deterministic rule interpreter with zero LLM calls at runtime.
 * Omits rules whose `when` zoning/attribute condition does not match the parcel.
 */
export function evaluateGenericRules(
  spec: CompiledRuleSpec,
  parcelContext: ParcelValues,
): RuleVerdict[] {
  const verdicts: RuleVerdict[] = [];

  for (const rule of spec.rules) {
    if (!matchesWhen(rule.when, parcelContext)) {
      continue;
    }
    verdicts.push(evaluateSingleRule(rule, parcelContext));
  }

  return verdicts;
}

export function computeOverallCompliance(verdicts: RuleVerdict[]): {
  overallStatus: OverallComplianceStatus;
  new2026MandateCount: number;
} {
  const hasSpecialException = verdicts.some((v) => v.status === 'SPECIAL_EXCEPTION');
  const new2026MandateCount = verdicts.filter((v) => v.status === 'NEW_2026_MANDATE').length;
  return {
    overallStatus: hasSpecialException ? 'SPECIAL_EXCEPTION' : 'BY_RIGHT',
    new2026MandateCount,
  };
}

/**
 * Runs every boundary/cliff-edge QA test in `spec.qaTests` deterministically
 * against `evaluateGenericRules`.
 */
export function runQaGate(spec: CompiledRuleSpec): QaReport {
  const results: QaTestResult[] = spec.qaTests.map((testCase) => {
    const verdicts = evaluateGenericRules(spec, testCase.mockInputs);
    const targetVerdict = verdicts.find((v) => v.ruleId === testCase.targetRuleId);
    const actualStatus = targetVerdict ? targetVerdict.status : 'MISSING_RULE';

    return {
      name: testCase.name,
      targetRuleId: testCase.targetRuleId,
      expectedStatus: testCase.expectedStatus,
      actualStatus,
      passed: actualStatus === testCase.expectedStatus,
    };
  });

  const passed = results.filter((r) => r.passed).length;
  const total = results.length;

  return {
    passed,
    total,
    allPassed: total > 0 && passed === total,
    results,
  };
}
