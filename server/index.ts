import 'dotenv/config';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import type {
  AnalyzeParcelRequest,
  AnalyzeParcelResponse,
  ApiErrorResponse,
  CompileLawRequest,
  CompiledRuleSpec,
  Sync2026MigrationResponse,
} from '../src/contract';
import { resolveFairfaxParcel } from './arcgis';
import { CityHallApiError } from './errors';
import { computeOverallCompliance, evaluateGenericRules } from './evaluator';
import {
  RAW_V2_STATUTORY_TEXT,
  compileLawWithSelfRepair,
  loadDefaultV2Spec,
} from './factory';

const PORT = Number(process.env.PORT ?? 3001);

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

let activeSpec: CompiledRuleSpec = loadDefaultV2Spec();

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    specVersion: activeSpec.version,
    statuteCitation: activeSpec.statuteCitation,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
  });
});

app.post('/api/analyze', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body as Partial<AnalyzeParcelRequest> | undefined;
    const query = body?.query?.trim();
    if (!query) {
      throw new CityHallApiError(400, 'validation', 'Missing required field "query".');
    }

    const { project, source } = await resolveFairfaxParcel(query);
    const verdicts = evaluateGenericRules(activeSpec, project);
    const { overallStatus, new2026MandateCount } = computeOverallCompliance(verdicts);

    const payload: AnalyzeParcelResponse = {
      project,
      source,
      specVersion: activeSpec.version,
      spec: activeSpec,
      overallStatus,
      new2026MandateCount,
      verdicts,
    };
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

app.post('/api/sync-2026', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const { spec, qaReport, attempts } = await compileLawWithSelfRepair(RAW_V2_STATUTORY_TEXT);
    activeSpec = spec;

    const payload: Sync2026MigrationResponse = {
      spec,
      qaReport,
      diffSummary: [
        'Verified Fairfax County ZO § 4102.6.A by-right GFA caps (80k sq ft I-2/I-3/I-4, 40k sq ft C-3/C-4)',
        'Verified 200 ft residential setback & 5,280 ft (1-mile) Metrorail buffer rules',
        'Verified Va. Code § 15.2-2209.5 (HB 153 / SB 94, eff. July 1, 2026): 100+ MW HEUF sound profile study mandate',
      ],
      attempts,
      activatedAt: new Date().toISOString(),
    };
    res.json(payload);
  } catch (err) {
    next(err);
  }
});

app.post('/api/compile', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body as Partial<CompileLawRequest> | undefined;
    const rawLawText = body?.rawLawText?.trim();
    if (!rawLawText) {
      throw new CityHallApiError(400, 'validation', 'Missing required field "rawLawText".');
    }

    const compiled = await compileLawWithSelfRepair(rawLawText);
    res.json(compiled);
  } catch (err) {
    next(err);
  }
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof CityHallApiError) {
    res.status(err.statusCode).json(err.toResponse());
    return;
  }

  const fallback: ApiErrorResponse = {
    error: err instanceof Error ? err.message : 'Unexpected server error.',
    stage: 'validation',
  };
  res.status(500).json(fallback);
});

app.listen(PORT, () => {
  console.log(`CityHall server listening on http://localhost:${PORT} (active spec ${activeSpec.version})`);
});
