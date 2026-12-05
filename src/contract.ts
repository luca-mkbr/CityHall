/**
 * Shared TypeScript API & Domain Contract for CityHall
 * (Fairfax County Permit Blindspot Radar & Law-to-Spec Software Factory)
 *
 * GOVERNANCE:
 * - Both `src/` (frontend) and `server/` (backend) import from this file.
 * - Do NOT modify or rename exported types without coordinating across both teams.
 */

export type RuleStatus = 'PASS' | 'SPECIAL_EXCEPTION' | 'NEW_2026_MANDATE';

export type RuleFailStatus = 'SPECIAL_EXCEPTION' | 'NEW_2026_MANDATE';

export type OverallComplianceStatus = 'BY_RIGHT' | 'SPECIAL_EXCEPTION';

export type DataSourceMode = 'live_arcgis' | 'cached_preset';

export interface FairfaxParcelContext {
  address: string;
  sqFt: number;
  powerMw: number;
  zone: string;
  zoneName: string;
  distResidentialFt: number;
  distMetroFt: number;
  nearestMetroName: string;
  lat?: number;
  lng?: number;
  parcelPin?: string;
}

export interface RuleWhenCondition {
  field: string;
  op: 'eq' | 'in';
  value: string | string[];
}

export interface RuleCheck {
  field: string;
  op: 'lte' | 'gte' | 'lt' | 'gt' | 'eq' | 'or_gte_bool';
  threshold: number | string | boolean;
  secondaryBoolField?: string;
}

export interface CompiledRule {
  id: string;
  title: string;
  citation: string;
  isNew2026: boolean;
  when?: RuleWhenCondition;
  checks: RuleCheck[];
  failStatus: RuleFailStatus;
  actualTemplate: string;
  thresholdLabel: string;
  passExplanation: string;
  failExplanation: string;
}

export interface QaTestCase {
  name: string;
  mockInputs: Record<string, string | number | boolean>;
  targetRuleId: string;
  expectedStatus: RuleStatus;
}

export interface CompiledRuleSpec {
  version: string;
  effectiveDate: string;
  statuteCitation: string;
  rules: CompiledRule[];
  qaTests: QaTestCase[];
}

export interface QaTestResult {
  name: string;
  targetRuleId: string;
  expectedStatus: RuleStatus;
  actualStatus: RuleStatus | 'MISSING_RULE';
  passed: boolean;
}

export interface QaReport {
  passed: number;
  total: number;
  allPassed: boolean;
  results: QaTestResult[];
}

export interface RuleVerdict {
  ruleId: string;
  title: string;
  citation: string;
  status: RuleStatus;
  isNew2026: boolean;
  actualValue: string;
  thresholdLabel: string;
  explanation: string;
}

/**
 * POST /api/analyze
 * Note: Backend evaluates against the active v2 ruleset (Fairfax ZO § 4102.6.A
 * + Va. Code § 15.2-2209.5). `isV2Synced` is kept optional for compatibility.
 */
export interface AnalyzeParcelRequest {
  query: string;
  isV2Synced?: boolean;
}

export interface AnalyzeParcelResponse {
  project: FairfaxParcelContext;
  source: DataSourceMode;
  specVersion: string;
  spec: CompiledRuleSpec;
  overallStatus: OverallComplianceStatus;
  new2026MandateCount: number;
  verdicts: RuleVerdict[];
}

/**
 * POST /api/sync-2026
 */
export interface Sync2026MigrationResponse {
  spec: CompiledRuleSpec;
  qaReport: QaReport;
  diffSummary: string[];
  attempts: number;
  activatedAt: string;
}

/**
 * POST /api/compile
 */
export interface CompileLawRequest {
  rawLawText: string;
}

export interface CompileLawResponse {
  spec: CompiledRuleSpec;
  qaReport: QaReport;
  attempts: number;
}

/**
 * Structured error returned on HTTP 4xx/5xx when live GIS or Gemini fails.
 */
export type ApiErrorStage =
  | 'validation'
  | 'nl_extract'
  | 'arcgis_geocode'
  | 'arcgis_zoning'
  | 'arcgis_metro'
  | 'gemini_compile'
  | 'qa_gate';

export interface ApiErrorResponse {
  error: string;
  stage: ApiErrorStage;
  details?: string;
}
