You are building the frontend (`src/`) for "CityHall — Fairfax County Permit Blindspot Radar & Law-to-Spec Software Factory" in React, TypeScript, Tailwind CSS, and `lucide-react` (using Vite).

STRICT TEAM & GIT GOVERNANCE RULES:
1. I am working in parallel with a teammate who owns `server/`. You MUST ONLY create or edit files inside `src/` (plus `vite.config.ts` and frontend dependencies in `package.json`). Never create or modify anything inside `server/`.
2. Import all shared request/response types (`FairfaxParcelContext`, `RuleVerdict`, `CompiledRuleSpec`, `QaReport`, `AnalyzeParcelRequest`, `AnalyzeParcelResponse`, `Sync2026MigrationResponse`, `CompileLawRequest`, `CompileLawResponse`, `ApiErrorResponse`) from `src/contract.ts`. Do NOT modify or rename any types in `src/contract.ts`.
3. STRICT LIVE-ONLY MODE: Do NOT silently fall back to hardcoded mock parcel fixtures or fake verdicts when `server/` returns an error or is offline. Call the `/api/*` endpoints live and visibly surface any `ApiErrorResponse` (`{ error, stage, details }`) error banner in the UI so failures are immediately obvious. (Client-side deterministic evaluation should only run when dragging the interactive Cliff-Edge Sandbox Sliders against an already-fetched `FairfaxParcelContext` and `CompiledRuleSpec`.)
4. V2-ONLY RULESET (NO V1 vs V2 TOGGLE): We dropped `v1` vs `v2` switching. Everything runs directly on the July 2026 ruleset (`Fairfax ZO § 4102.6.A + Va. Code § 15.2-2209.5 / HB 153`). Do NOT build a v1/v2 toggle or revert flow.

WHAT TO BUILD IN `src/`:

1. SPLIT-SCREEN ARCHITECTURE (`src/App.tsx`):
   - Top Header:
     - Brand: "CityHall" with badge "Fairfax County, VA — Permit Blindspot Radar & Law-to-Spec Software Factory".
     - Active Law Version indicator: `Active Ruleset: Fairfax ZO § 4102.6.A + Va. Code § 15.2-2209.5 (July 2026)`.
     - Action button: **"Re-Verify 2026 Ruleset (Live Gemini)"** (calls `POST /api/sync-2026`, displays live QA report + compilation attempts, and surfaces any `ApiErrorResponse` if it fails).
     - View switcher: `Split View` | `Applicant` | `Factory SDLC`.

2. LEFT PANE — CITIZEN & BUILDER BLINDSPOT RADAR:
   - Natural language search bar (`"Can I build a 95,000 sq ft, 120 MW data center at 14800 Conference Center Dr, Chantilly, VA?"`) with an **"Analyze Parcel"** button that calls `POST /api/analyze` (`{ query }`).
   - 3 clickable Fairfax County test parcel chips below the search bar (using real Fairfax County addresses whose live GIS data resolves cleanly):
     1. `Chantilly / Dulles South (95k sq ft, 120 MW)` — `14800 Conference Center Dr, Chantilly, VA` (Live Fairfax GIS Zone `I-3`).
     2. `Tysons Corner (65k sq ft, 45 MW)` — `8400 Westpark Dr, McLean, VA` (Live Fairfax GIS Zone `PTC`).
     3. `Willard Rd Industrial (250k sq ft, 150 MW)` — `14158 Willard Rd, Chantilly, VA` (Live Fairfax GIS Zone `I-5`).
   - **Spatial Blindspot Radar Card** split into two columns:
     - Column 1 ("Extracted From Your Prompt"): Site Address, Building Size (`sqFt`), IT Power Load (`powerMw`).
     - Column 2 ("Hidden Blindspots Uncovered via Live Fairfax GIS"): Zoning District (`zone` + `zoneName`), Nearest Residential (`distResidentialFt`), Nearest Metro (`distMetroFt` in miles + `nearestMetroName`), plus the live `source` badge (`live_arcgis`).
   - **Interactive Cliff-Edge Sandbox Sliders**: Sliders for Building Size (`20,000`–`250,000 sq ft`), Residential Distance (`100`–`1,200 ft`), and Power Load (`20`–`200 MW`) that re-evaluate rules locally against the active `CompiledRuleSpec` on every drag so we can demo `80,000` vs `80,001 sq ft` or `99` vs `100 MW` on stage.
   - **Deterministic Compliance Scorecard**:
     - Overall status banner (`BY-RIGHT PERMIT ELIGIBLE` vs. `SPECIAL EXCEPTION REQUIRED` + `NEW 2026 MANDATE` count).
     - Rule-by-rule cards showing status badge (`PASS`, `SPECIAL_EXCEPTION`, `NEW_2026_MANDATE`), exact statutory citation, plain-English `explanation`, `actualValue` vs. `thresholdLabel`. Note: only rules applicable to the parcel's zoning district are returned/shown.

3. RIGHT PANE — AI SOFTWARE FACTORY (4 SDLC STAGES):
   - Dark terminal-style inspector (`bg-slate-950`) with 4 tabs:
     - **Tab 1 (`1. Law-to-Spec`)**: Shows the active `Fairfax ZO § 4102.6.A + Va. Code § 15.2-2209.5` statutory text + an interactive **"Compile Custom Ordinance"** input box wired to `POST /api/compile` (`CompileLawRequest` -> `CompileLawResponse`) alongside the compiled `CompiledRuleSpec` JSON.
     - **Tab 2 (`2. Code Gen`)**: Displays the deterministic TypeScript rule evaluator logic (`0 LLM Runtime Calls` during rule evaluation) and active `CompiledRule` definitions.
     - **Tab 3 (`3. QA Gate`)**: Displays `QaReport` (`passed/total Passing` badge + per-test `QaTestResult` rows for boundary cliff-edges) with a **"Re-Run Live Compile & QA"** button.
     - **Tab 4 (`4. 2026 Mandate`)**: Shows the July 1, 2026 `Va. Code § 15.2-2209.5 (HB 153 / SB 94)` 100 MW HEUF sound study mandate summary and live GIS / Gemini health diagnostics.

4. VITE PROXY CONFIG (`vite.config.ts`):
   - Configure Vite's dev server proxy so `/api/*` forwards to `http://localhost:3001` where my teammate's Express server will run.

Set up the frontend cleanly inside `src/`, verify there are zero TypeScript errors, and start the Vite dev server.
