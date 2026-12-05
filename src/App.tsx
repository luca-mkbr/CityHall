import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Activity, ArrowRight, Building2, Check, CircleAlert, Code2, FileCode2, FlaskConical,
  Landmark, Layers3, MapPin, Play, Radio, Radar, RefreshCw, Search, ShieldCheck,
  SlidersHorizontal, Terminal, Zap,
} from 'lucide-react';
import { computeOverallCompliance, evaluateGenericRules, runQaGate } from '../server/evaluator';
import evaluatorSource from '../server/evaluator.ts?raw';
import baseline from '../server/specs/v2.json';
import { request, RequestError } from './api';
import DemoRecorder from './DemoRecorder';
import type {
  AnalyzeParcelResponse, CompileLawResponse, CompiledRuleSpec, FairfaxParcelContext,
  QaReport, Sync2026MigrationResponse,
} from './contract';

declare const __CITYHALL_ORDINANCE__: string;
const bundledSpec = baseline as CompiledRuleSpec;
const bundledQa = runQaGate(bundledSpec);

const demoParcel: FairfaxParcelContext = {
  address: 'Sample site · Chantilly, VA',
  zone: 'I-3',
  zoneName: 'Industrial',
  sqFt: 80_000,
  powerMw: 99,
  distResidentialFt: 300,
  distMetroFt: 6_000,
  nearestMetroName: 'Sample station',
};

const demoIntro = 'Enter a project to screen zoning and power thresholds.';
const demoClosing = 'Screening complete. Review results before filing with Fairfax County.';
const demoSteps = [
  { title: 'Parcel baseline', detail: '80,000 sq ft and 99 MW clear the sample thresholds.', sqFt: 80_000, powerMw: 99 },
  { title: 'Add one square foot', detail: '80,001 sq ft exceeds the I-3 cap. Special exception flagged.', sqFt: 80_001, powerMw: 99 },
  { title: 'Reach 100 MW', detail: '100 MW flags Virginia sound assessment review. Sample IT load stands in for utility power.', sqFt: 80_001, powerMw: 100 },
  { title: 'Inspect the QA Gate', detail: 'Boundary tests verify when each result changes.', sqFt: 80_001, powerMw: 100 },
];
const recordingCues = [
  { at: 10, target: 'demo-guide' },
  { at: 22, target: 'demo-scorecard' },
  { at: 46, target: 'demo-scorecard' },
  { at: 66, target: 'demo-qa' },
] as const;

const number = new Intl.NumberFormat('en-US');

const parcels = [
  { name: 'Chantilly / Dulles South', address: '14800 Conference Center Dr, Chantilly, VA', metrics: '95k sq ft · 120 MW', size: '95,000', power: 120 },
  { name: 'Tysons Corner', address: '8400 Westpark Dr, McLean, VA', metrics: '65k sq ft · 45 MW', size: '65,000', power: 45 },
  { name: 'Willard Rd Industrial', address: '14158 Willard Rd, Chantilly, VA', metrics: '250k sq ft · 150 MW', size: '250,000', power: 150 },
];

function parcelQuery(parcel: typeof parcels[number]) {
  return 'Can I build a ' + parcel.size + ' sq ft, ' + parcel.power + ' MW data center at ' + parcel.address + '?';
}

const recordedPrompt = parcelQuery({
  ...parcels[0], size: number.format(demoParcel.sqFt), power: demoParcel.powerMw,
});

const controls = [
  { key: 'sqFt', label: 'Building size', unit: 'sq ft', min: 20_000, max: 250_000, edges: [80_000, 80_001] },
  { key: 'distResidentialFt', label: 'Residential distance', unit: 'ft', min: 100, max: 1_200, edges: [199, 200] },
  { key: 'powerMw', label: 'IT power load', unit: 'MW', min: 20, max: 200, edges: [99, 100] },
] as const;

const tabs = [
  { name: 'Law-to-Spec', icon: FileCode2 },
  { name: 'Code Gen', icon: Code2 },
  { name: 'QA Gate', icon: ShieldCheck },
  { name: '2026 Mandate', icon: Zap },
];

type View = 'Split View' | 'Applicant' | 'Factory SDLC';
type Health = { ok: boolean; specVersion: string; statuteCitation: string; geminiConfigured: boolean };
type Operation = 'analyze' | 'sync' | 'compile';
const views: View[] = ['Split View', 'Applicant', 'Factory SDLC'];

function Failure({ error }: { error?: Error }) {
  if (!error) return null;
  return (
    <div className="failure" role="alert">
      <CircleAlert size={17} />
      <div>
        <strong>{error.message}</strong>
        {error instanceof RequestError && (
          <>
            <div className="mono">{error.response.stage}</div>
            {error.response.details && <p>{error.response.details}</p>}
          </>
        )}
      </div>
    </div>
  );
}

function QaResults({ report }: { report: QaReport }) {
  return (
    <>
      <span className={'pill ' + (report.allPassed ? 'green' : 'amber')}>
        {report.allPassed ? <Check size={13} /> : <CircleAlert size={13} />}
        {report.passed}/{report.total} Passing
      </span>
      <ul className="qa-list">
        {report.results.map((result, index) => (
          <li key={result.targetRuleId + index}>
            {result.passed ? <Check className="qa-pass" size={16} /> : <CircleAlert size={16} />}
            <div>
              <strong>{result.name}</strong>
              <small>Expected {result.expectedStatus} · Actual {result.actualStatus}</small>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function PaneHeading({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="pane-heading">
      <div className="section-icon">{icon}</div>
      <div><h2>{title}</h2><p>{children}</p></div>
    </div>
  );
}

function scrollToRecordingSection(id: string) {
  const section = document.getElementById(id);
  if (!section) return;

  const headerHeight = document.querySelector('.site-header')?.getBoundingClientRect().height ?? 0;
  window.scrollTo({
    top: window.scrollY + section.getBoundingClientRect().top - headerHeight - 16,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}

export default function App() {
  const [view, setView] = useState<View>('Split View');
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [parcel, setParcel] = useState<AnalyzeParcelResponse>();
  const [liveScenario, setLiveScenario] = useState<FairfaxParcelContext>();
  const [demo, setDemo] = useState<{ step: number; scenario: FairfaxParcelContext }>();
  const recordingCue = useRef<number | undefined>(undefined);
  const [demoRecording, setDemoRecording] = useState(false);
  const [recordingClosing, setRecordingClosing] = useState(false);
  const [recordedInput, setRecordedInput] = useState<string>();
  const [sampleAnalysisPending, setSampleAnalysisPending] = useState(false);
  const [liveSpec, setSpec] = useState(bundledSpec);
  const [custom, setCustom] = useState<CompileLawResponse>();
  const [sync, setSync] = useState<Sync2026MigrationResponse>();
  const [health, setHealth] = useState<Health>();
  const [healthError, setHealthError] = useState<Error>();
  const [pending, setPending] = useState<Partial<Record<Operation, boolean>>>({});
  const [errors, setErrors] = useState<Partial<Record<Operation, Error>>>({});
  const [lastGisFailure, setLastGisFailure] = useState<string>();

  useEffect(() => {
    request<Health>('health').then(setHealth, setHealthError);
  }, []);

  useEffect(() => {
    if (!demo || recordingCue.current !== demo.step) return;
    recordingCue.current = undefined;
    scrollToRecordingSection(recordingCues[demo.step].target);
  }, [demo]);

  async function perform(operation: Operation, task: () => Promise<void>) {
    setPending((current) => ({ ...current, [operation]: true }));
    setErrors((current) => ({ ...current, [operation]: undefined }));
    try {
      await task();
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      setErrors((current) => ({ ...current, [operation]: failure }));
      if (operation === 'analyze' && failure instanceof RequestError && failure.response.stage.startsWith('arcgis_')) {
        setLastGisFailure(failure.message);
      }
    } finally {
      setPending((current) => ({ ...current, [operation]: false }));
    }
  }

  function analyze(event: FormEvent) {
    event.preventDefault();
    const submittedQuery = query.trim();
    if (!submittedQuery) return;
    setDemo(undefined);
    setParcel(undefined);
    setLiveScenario(undefined);
    void perform('analyze', async () => {
      const result = await request<AnalyzeParcelResponse>('analyze', { query: submittedQuery });
      setParcel(result);
      setLiveScenario(result.project);
      setSpec((current) => JSON.stringify(current) === JSON.stringify(result.spec) ? current : result.spec);
      setLastGisFailure(undefined);
    });
  }

  function verify() {
    setTab(2);
    if (view === 'Applicant') setView('Split View');
    void perform('sync', async () => {
      const result = await request<Sync2026MigrationResponse>('sync-2026', {});
      setSync(result);
      setSpec(result.spec);
      request<Health>('health').then((value) => {
        setHealth(value);
        setHealthError(undefined);
      }, setHealthError);
    });
  }

  function compile(event: FormEvent) {
    event.preventDefault();
    const rawLawText = draft.trim();
    if (!rawLawText) return;
    setCustom(undefined);
    void perform('compile', async () => {
      setCustom(await request<CompileLawResponse>('compile', { rawLawText }));
    });
  }

  function showDemoStep(step: number) {
    const { sqFt, powerMw } = demoSteps[step];
    setDemo({ step, scenario: { ...demoParcel, sqFt, powerMw } });
    setView('Split View');
    setTab(step === demoSteps.length - 1 ? 2 : 0);
  }

  function playRecordedDemo() {
    function activate(step: number) {
      recordingCue.current = step;
      showDemoStep(step);
    }

    setDemoRecording(true);
    setDemo(undefined);
    setView('Applicant');
    setRecordedInput('');
    window.scrollTo({ top: 0, behavior: 'instant' });
    const intro = window.setTimeout(() => {
      document.getElementById('parcel-query')?.focus({ preventScroll: true });
      scrollToRecordingSection('project-form');
    }, 2000);
    const typingStartsAt = performance.now() + 2400;
    let typed = 0;
    const typing = window.setInterval(() => {
      if (performance.now() < typingStartsAt) return;
      typed += 1;
      setRecordedInput(recordedPrompt.slice(0, typed));
      if (typed >= recordedPrompt.length) window.clearInterval(typing);
    }, 36);
    const submitCue = window.setTimeout(() => setSampleAnalysisPending(true), 7500);
    const closingCue = window.setTimeout(() => setRecordingClosing(true), 82000);
    const timers = recordingCues.map(({ at }, step) =>
      window.setTimeout(() => {
        setSampleAnalysisPending(false);
        activate(step);
      }, at * 1000),
    );

    return () => {
      window.clearInterval(typing);
      window.clearTimeout(intro);
      window.clearTimeout(submitCue);
      window.clearTimeout(closingCue);
      setRecordingClosing(false);
      timers.forEach((timer) => window.clearTimeout(timer));
      setRecordedInput(undefined);
      setSampleAnalysisPending(false);
      recordingCue.current = undefined;
      setDemoRecording(false);
    };
  }

  function updateScenario(field: typeof controls[number]['key'], value: number) {
    if (demo) {
      setDemo({ ...demo, scenario: { ...demo.scenario, [field]: value } });
    } else {
      setLiveScenario((current) => current && { ...current, [field]: value });
    }
  }

  const spec = demo ? bundledSpec : liveSpec;
  const scenario = demo?.scenario ?? liveScenario;
  const project = demo ? demoParcel : parcel?.project;
  const verdicts = scenario ? evaluateGenericRules(spec, scenario) : [];
  const compliance = computeOverallCompliance(verdicts);
  const adjusted = Boolean(project && scenario && controls.some(({ key }) => project[key] !== scenario[key]));
  const qa = sync?.spec === spec ? sync.qaReport : spec === bundledSpec ? bundledQa : runQaGate(spec);
  const busy = pending.sync || pending.analyze;

  return (
    <>
      <header className={'site-header' + (demoRecording ? ' recording-header' : '')}>
        <div className="header-inner">
          <div className="brand">
            <span className="brand-icon"><Landmark size={25} strokeWidth={1.8} /></span>
            <div>
              <div className="brand-name">CityHall<span>.</span></div>
              <div className="brand-caption">Fairfax County, VA — Permit Blindspot Radar &amp; Law-to-Spec Software Factory</div>
            </div>
          </div>
          <div className="header-actions">
            <DemoRecorder onRecordingStarted={playRecordedDemo} />
            <button className="button verify" disabled={busy || Boolean(demo)} onClick={verify}>
              <RefreshCw size={15} className={pending.sync ? 'spin' : ''} />
              {pending.sync ? 'Re-Verifying Ruleset…' : 'Re-Verify 2026 Ruleset'}
            </button>
          </div>
        </div>
        {demoRecording && (
          <div className="recording-caption" aria-live="polite" aria-atomic="true">
            {recordingClosing ? demoClosing : demo ? demoSteps[demo.step].detail : demoIntro}
          </div>
        )}
      </header>

      <main className="workspace">
        <div className="overview">
          <div>
            <div className="eyebrow"><span /> FAIRFAX COUNTY · DATA CENTER PERMITTING</div>
            <h1>Permit intelligence<span>.</span></h1>
            <p>Find zoning constraints and trace each decision back to the rules.</p>
          </div>
          <div className="ruleset">
            <span className="eyebrow"><ShieldCheck size={14} /> ACTIVE RULESET</span>
            <strong>Fairfax ZO § 4102.6.A + Va. Code § 15.2-2209.5</strong>
            <small>July 2026 ruleset <span>·</span> Spec {spec.version}</small>
            <small>Review date <span>·</span> Today ({new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/New_York' }).format(new Date())}, Fairfax time)</small>
            <small>Past and future dates require a dated ruleset.</small>
          </div>
        </div>

        {demo && (
          <section id="demo-guide" className="card demo-guide" aria-label="Chantilly demo scenario">
            <div className="demo-guide-heading">
              <div className="eyebrow"><Play size={13} /> CHANTILLY DEMO · SAMPLE INPUTS</div>
              {!demoRecording && <button type="button" className="text-button" onClick={() => setDemo(undefined)}>Exit demo</button>}
            </div>
            <div className="demo-steps" role="group" aria-label="Demo steps">
              {demoSteps.map(({ title }, index) => (
                <button className="button" key={title} disabled={demoRecording} aria-pressed={demo.step === index} onClick={() => showDemoStep(index)}>
                  {index + 1}. {title}
                </button>
              ))}
            </div>
            <p className="demo-explanation" aria-live="polite" aria-atomic="true">
              {demoSteps[demo.step].detail}
              {demo.step === demoSteps.length - 1 && ' ' + demoClosing}
            </p>
            <div className="demo-result" aria-live="polite">
              <strong>{compliance.overallStatus === 'BY_RIGHT' ? 'By-right permit eligible' : 'Special exception required'}</strong>
              <span>{compliance.new2026MandateCount} sound study mandate{compliance.new2026MandateCount === 1 ? '' : 's'}</span>
            </div>
          </section>
        )}

        <div className="toolbar">
          <div className="view-switch" role="group" aria-label="Workspace view">
            {views.map((item) => (
              <button key={item} aria-pressed={view === item} onClick={() => setView(item)}>
                {item === 'Split View' ? <Layers3 size={15} /> : item === 'Applicant' ? <Building2 size={15} /> : <Terminal size={15} />}
                {item}
              </button>
            ))}
          </div>
          <span className="workspace-status"><i className={health?.ok ? 'online' : ''} />{health?.ok ? 'API connected' : healthError ? 'API unavailable' : 'Connecting to API'}</span>
        </div>

        <div className={'panes ' + (view === 'Split View' ? 'split' : 'single')}>
          {view !== 'Factory SDLC' && (
            <section className="applicant" aria-label="Applicant">
              <PaneHeading icon={<Radar size={21} />} title="Permit Blindspot Radar">
                Check a proposed data center against Fairfax County zoning and state requirements.
              </PaneHeading>

              <section className="card search-card">
                <form id="project-form" onSubmit={analyze}>
                  <label className="card-title" htmlFor="parcel-query">Describe your project</label>
                  <div className="query-field">
                    <Search size={18} />
                    <textarea id="parcel-query" rows={2} value={recordedInput ?? query} readOnly={demoRecording} onChange={(event) => setQuery(event.target.value)}
                      placeholder={demoRecording ? undefined : parcelQuery(parcels[0])} required />
                  </div>
                  <button type="submit" className="button primary analyze" disabled={busy || demoRecording}>
                    {sampleAnalysisPending ? 'Analyzing sample parcel…' : pending.analyze ? 'Analyzing Parcel…' : 'Analyze Parcel'} <ArrowRight size={16} />
                  </button>
                </form>
                {!demo && <Failure error={errors.analyze} />}
                <div className="examples">
                  <div className="eyebrow">FAIRFAX TEST PARCELS</div>
                  <div className="parcel-chips">
                    {parcels.map((item) => (
                      <button key={item.address} className="parcel-chip" title={item.address}
                        aria-pressed={query === parcelQuery(item)} onClick={() => setQuery(parcelQuery(item))}>
                        <MapPin size={14} /><span><strong>{item.name}</strong><small>{item.metrics}</small></span>
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              <section className="card radar-card">
                <div className="card-header">
                  <h3><Radar size={17} /> Spatial Blindspot Radar</h3>
                  {demo ? <span className="pill amber">Sample inputs</span>
                    : parcel && <span className="pill green"><Radio size={12} /> {parcel.source}</span>}
                </div>
                <div className="radar-columns">
                  <div>
                    <h4>{demo ? 'Sample Project' : 'Extracted From Your Prompt'}</h4>
                    <dl>
                      <dt>Site address</dt><dd>{project?.address ?? '—'}</dd>
                      <dt>Building size</dt><dd>{project ? number.format(project.sqFt) + ' sq ft' : '—'}</dd>
                      <dt>IT power load</dt><dd>{project ? number.format(project.powerMw) + ' MW' : '—'}</dd>
                    </dl>
                  </div>
                  <div>
                    <h4>{demo ? 'Sample Zoning and Distances' : 'Hidden Blindspots Uncovered via Live Fairfax GIS'}</h4>
                    <dl>
                      <dt>Zoning district</dt><dd>{project ? project.zone + ' · ' + project.zoneName : '—'}</dd>
                      <dt>Nearest residential</dt><dd>{project ? number.format(project.distResidentialFt) + ' ft' : '—'}</dd>
                      <dt>Nearest Metro</dt><dd>{project ? (project.distMetroFt / 5280).toFixed(2) + ' mi · ' + project.nearestMetroName : '—'}</dd>
                    </dl>
                  </div>
                </div>
              </section>

              <section className="card sandbox">
                <div className="card-header">
                  <h3><SlidersHorizontal size={17} /> Cliff-Edge Sandbox</h3>
                  {adjusted && <button className="text-button" onClick={() => demo ? showDemoStep(0) : setLiveScenario(parcel?.project)}>{demo ? 'Reset demo' : 'Reset to parcel'}</button>}
                </div>
                <p>{scenario ? 'Changes update the scorecard locally.' : 'Analyze a parcel to test threshold changes.'}</p>
                {controls.map(({ key, label, unit, min, max, edges }) => (
                  <div className="control" key={key}>
                    <div className="control-label">
                      <label htmlFor={key}>{label}</label>
                      <output htmlFor={key}>{scenario ? number.format(scenario[key]) + ' ' + unit : '—'}</output>
                    </div>
                    <input type="range" id={key} min={min} max={max} step={1} disabled={!scenario}
                      value={Math.max(min, Math.min(max, scenario?.[key] ?? min))}
                      onChange={(event) => updateScenario(key, event.target.valueAsNumber)} />
                    <div className="edge-buttons">
                      {edges.map((value) => <button key={value} disabled={!scenario} onClick={() => updateScenario(key, value)}>{number.format(value)} {unit}</button>)}
                    </div>
                  </div>
                ))}
              </section>

              <section id="demo-scorecard" className="card scorecard">
                <div className="card-header"><h3><ShieldCheck size={17} /> Deterministic Compliance Scorecard</h3></div>
                {scenario ? (
                  <>
                    <div className={'result-banner ' + (compliance.overallStatus === 'BY_RIGHT' ? 'green' : 'amber')} aria-live="polite">
                      <strong>{compliance.overallStatus === 'BY_RIGHT' ? 'BY-RIGHT PERMIT ELIGIBLE' : 'SPECIAL EXCEPTION REQUIRED'}</strong>
                      <span>{compliance.new2026MandateCount} NEW 2026 MANDATE{compliance.new2026MandateCount === 1 ? '' : 'S'}</span>
                    </div>
                    {adjusted && <p className="scenario-note">{demo ? 'Showing sandbox results for the sample site.' : 'Showing sandbox results for this parcel.'}</p>}
                    {verdicts.map((verdict) => (
                      <article className="rule" key={verdict.ruleId}>
                        <div className="rule-heading">
                          <h4>{verdict.title}</h4>
                          <span className={'pill ' + (verdict.status === 'PASS' ? 'green' : 'amber')}>{verdict.status}</span>
                        </div>
                        <small>{verdict.citation}</small>
                        <p>{verdict.explanation}</p>
                        <dl><div><dt>Actual</dt><dd>{verdict.actualValue}</dd></div><div><dt>Threshold</dt><dd>{verdict.thresholdLabel}</dd></div></dl>
                      </article>
                    ))}
                    {verdicts.length === 0 && <p className="empty">No compiled rules apply to this parcel.</p>}
                  </>
                ) : <p className="empty">Applicable zoning rules and July 2026 mandates appear after analysis.</p>}
              </section>
            </section>
          )}

          {view !== 'Applicant' && (
            <section className="factory" aria-label="Factory SDLC">
              <PaneHeading icon={<Terminal size={21} />} title="AI Software Factory">
                Inspect the rules, deterministic evaluator, and boundary tests.
              </PaneHeading>
              <div className="terminal bg-slate-950">
                <div className="terminal-head">
                  <span><Terminal size={14} /> RULESET INSPECTOR</span>
                  <span className="terminal-version">v{spec.version}</span>
                </div>
                <div className="factory-tabs" role="group" aria-label="Factory stage">
                  {tabs.map(({ name, icon: Icon }, index) => (
                    <button key={name} aria-pressed={tab === index} onClick={() => setTab(index)}>
                      <Icon size={15} /><span>{index + 1}. {name}</span>
                    </button>
                  ))}
                </div>
                {!demo && tab !== 2 && <Failure error={errors.sync} />}
                <div className="terminal-content">
                  {tab === 0 && (
                    <>
                      <div className="terminal-label"><FileCode2 size={15} /> STATUTORY INPUT</div>
                      <div className="terminal-box law-text" tabIndex={0}>{__CITYHALL_ORDINANCE__}</div>
                      <form className="compile-form" onSubmit={compile}>
                        <label htmlFor="custom-law">Compile Custom Ordinance</label>
                        <textarea id="custom-law" value={draft} onChange={(event) => setDraft(event.target.value)}
                          placeholder="Paste ordinance text to compile…" required />
                        <button type="submit" className="button terminal-button" disabled={pending.compile}>
                          <Code2 size={15} /> {pending.compile ? 'Compiling…' : 'Compile Custom Ordinance'}
                        </button>
                      </form>
                      <Failure error={errors.compile} />
                      <div className="terminal-label"><Code2 size={15} /> ACTIVE SPEC JSON</div>
                      <pre className="terminal-box code" tabIndex={0}>{JSON.stringify(spec, null, 2)}</pre>
                      {custom && (
                        <div className="custom-qa">
                          <div className="terminal-label"><Code2 size={15} /> CUSTOM SPEC JSON</div>
                          <pre className="terminal-box code" tabIndex={0}>{JSON.stringify(custom.spec, null, 2)}</pre>
                          <p>{custom.attempts} compilation {custom.attempts === 1 ? 'attempt' : 'attempts'}</p>
                          <QaResults report={custom.qaReport} />
                        </div>
                      )}
                    </>
                  )}
                  {tab === 1 && (
                    <>
                      <div className="stage-heading"><h3>Deterministic TypeScript evaluator</h3><span className="pill green"><Activity size={13} /> 0 LLM Runtime Calls</span></div>
                      <pre className="terminal-box code evaluator" tabIndex={0}>{evaluatorSource}</pre>
                      <div className="terminal-label"><Code2 size={15} /> ACTIVE COMPILED RULES</div>
                      <pre className="terminal-box code" tabIndex={0}>{JSON.stringify(spec.rules, null, 2)}</pre>
                    </>
                  )}
                  {tab === 2 && (
                    <>
                      <div id="demo-qa" className="stage-heading">
                        <h3>Boundary QA Gate</h3>
                        <button className="button terminal-button" onClick={verify} disabled={busy || Boolean(demo)}>
                          <RefreshCw size={14} className={pending.sync ? 'spin' : ''} />
                          {pending.sync ? 'Running Live Compile & QA…' : 'Re-Run Live Compile & QA'}
                        </button>
                      </div>
                      {!demo && <Failure error={errors.sync} />}
                      <p className="terminal-note">
                        {sync?.spec === spec ? 'Live Gemini · ' + sync.attempts + ' compilation ' + (sync.attempts === 1 ? 'attempt' : 'attempts') : spec === bundledSpec ? 'Local QA · Bundled July 2026 ruleset' : 'Local QA · Ruleset returned by the API'}
                      </p>
                      <QaResults report={qa} />
                      {sync?.spec === spec && <ul className="diff-list">{sync.diffSummary.map((item) => <li key={item}>{item}</li>)}</ul>}
                    </>
                  )}
                  {tab === 3 && (
                    <>
                      <div className="mandate">
                        <span className="terminal-label"><Zap size={15} /> EFFECTIVE JULY 1, 2026</span>
                        <h3>100 MW sound study mandate</h3>
                        <p>Va. Code § 15.2-2209.5 (HB 153 / SB 94) requires a pre-approval sound profile site assessment for a data center anticipated to use 100 MW or more. The study evaluates noise impacts on residential units and schools within 500 feet.</p>
                      </div>
                      <div className="terminal-label"><Activity size={15} /> LIVE SERVICE DIAGNOSTICS</div>
                      <dl className="diagnostics terminal-box">
                        <dt>Express API</dt><dd>{health?.ok ? 'Connected · v' + health.specVersion : healthError ? 'Unavailable' : 'Checking…'}</dd>
                        <dt>Gemini</dt><dd>{health ? health.geminiConfigured ? 'API key configured' : 'API key missing' : 'Configuration unknown'}</dd>
                        <dt>Fairfax GIS</dt><dd>{demo ? 'Demo uses sample inputs' : lastGisFailure ? 'Last lookup failed · ' + lastGisFailure : parcel ? 'Last analysis source · ' + parcel.source : 'Awaiting parcel lookup'}</dd>
                      </dl>
                      <Failure error={healthError} />
                      <Failure error={errors.compile ?? (errors.analyze instanceof RequestError && errors.analyze.response.stage === 'nl_extract' ? errors.analyze : undefined)} />
                    </>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
        <footer><Landmark size={15} /> CityHall <span>·</span> Fairfax County permit analysis</footer>
      </main>
    </>
  );
}
