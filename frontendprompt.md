You are building the frontend (`src/`) for "CivicForge — Fairfax County Permit Blindspot Radar & Law-to-Spec Software Factory" in React, TypeScript, Tailwind CSS, and `lucide-react` (using Vite).

STRICT TEAM & GIT GOVERNANCE RULES:
1. I am working in parallel with a teammate who owns `server/`. You MUST ONLY create or edit files inside `src/`. Never create or modify anything inside `server/`.
2. Import all shared request/response types (`FairfaxParcelContext`, `RuleVerdict`, `AnalyzeParcelRequest`, `AnalyzeParcelResponse`, `Sync2026MigrationResponse`) from `src/contract.ts`. Do NOT modify or rename any types in `src/contract.ts`.
3. Every API call to `server/` MUST include an automatic client-side fallback using local fixtures and deterministic TypeScript rules so the app works immediately even if `server/` is offline or slow.

WHAT TO BUILD IN `src/`:

1. SPLIT-SCREEN ARCHITECTURE (`src/App.tsx`):
   - Top Header:
     - Brand: "CivicForge" with badge "Fairfax County, VA — Permit Blindspot Radar & Law-to-Spec Software Factory".
     - Active Law Version indicator (`v1.0 — Fairfax ZO § 4102.6.A (Sept 2024)` vs. `v2.0 — + Va. Code § 15.2-2209.5 (July 2026 Sync)`).
     - Primary button: **"Sync 2026 Virginia Law Update"** (calls `POST /api/sync-2026`, falling back to local v2 state toggle, triggers a top diff banner, and updates the live compliance scorecard + QA suite).
     - View switcher: `Split View` | `Applicant` | `Factory SDLC`.

2. LEFT PANE — CITIZEN & BUILDER BLINDSPOT RADAR:
   - Natural language search bar (`"Can I build a 95,000 sq ft, 120 MW data center at 14200 Willard Rd, Chantilly, VA?"`) with an **"Analyze Parcel"** button that calls `POST /api/analyze` (`{ query, isV2Synced }`) and falls back to local parsing + preset GIS data if the backend isn't running yet.
   - 3 clickable Fairfax County test parcel chips below the search bar:
     1. `Chantilly Rt. 28 (95k sq ft, 120 MW)` — Zone `I-3`, `350 ft` from residential, `4.20 mi` from Innovation Center Metro.
     2. `Tysons Corner (65k sq ft, 45 MW)` — Zone `C-4`, `420 ft` from residential, `0.38 mi` from Spring Hill Metro.
     3. `Dulles South I-5 (250k sq ft, 150 MW)` — Zone `I-5`, `1,200 ft` from residential, `6.80 mi` from Dulles Airport Metro.
   - **Spatial Blindspot Radar Card** split into two columns:
     - Column 1 ("Extracted From Your Prompt"): Site Address, Building Size (`sqFt`), IT Power Load (`powerMw`).
     - Column 2 ("Hidden Blindspots Uncovered via Fairfax GIS"): Zoning District (`zone` + `zoneName`), Nearest Residential (`distResidentialFt`), Nearest Metro (`distMetroFt` in miles + station name), plus a badge showing whether data came from `live_arcgis` or `cached_preset`.
   - **Interactive Cliff-Edge Sandbox Sliders**: Sliders for Building Size (`20,000`–`250,000 sq ft`), Residential Distance (`100`–`1,200 ft`), and Power Load (`20`–`200 MW`) that re-evaluate rules live on every drag so we can demo `80,000` vs `80,001 sq ft` on stage.
   - **Deterministic Compliance Scorecard**:
     - Overall status banner (`BY-RIGHT PERMIT ELIGIBLE` vs. `SPECIAL EXCEPTION REQUIRED` + `NEW 2026 MANDATE` count).
     - Rule-by-rule cards showing status badge (`PASS`, `SPECIAL_EXCEPTION`, `NEW_2026_MANDATE`), exact statutory citation (`Fairfax ZO § 4102.6.A(2)-(5)`, `Va. Code § 15.2-2209.5 (HB 153)`), plain-English explanation, Parcel Value vs. Statutory Threshold.

3. RIGHT PANE — AI SOFTWARE FACTORY (4 SDLC STAGES):
   - Dark terminal-style inspector (`bg-slate-950`) with 4 tabs:
     - **Tab 1 (`1. Law-to-Spec`)**: Shows the raw Fairfax County Zoning Ordinance text + an interactive **"Compile Custom Ordinance"** input box wired to `POST /api/compile` alongside the compiled JSON Rule Spec (`user_nl_extract` vs `fairfax_arcgis_blindspot`).
     - **Tab 2 (`2. Code Gen`)**: Displays the generated deterministic TypeScript rule evaluator (`0 LLM Runtime Calls`) that dynamically updates when v2 is synced.
     - **Tab 3 (`3. QA Gate`)**: Runs automated boundary cliff-edge tests (`80,000` vs `80,001 sq ft` in `I-3`, `40,000` vs `40,001 sq ft` in `C-4`, `199` vs `200 ft` residential setback, `5,279` vs `5,280 ft` Metro buffer, and `99` vs `100 MW` 2026 Virginia sound study mandate) with a **"Re-Run QA"** button and `10/10 Passing` badge.
     - **Tab 4 (`4. Drift Sync`)**: Shows the Virginia General Assembly `HB 153 / SB 94` (`Va. Code § 15.2-2209.5`, effective July 1, 2026) diff summary and button to apply/revert the preemption patch.

4. VITE PROXY CONFIG (`vite.config.ts`):
   - Configure Vite's dev server proxy so `/api/*` forwards to `http://localhost:3001` where my teammate's Express server will run.

Set up the project cleanly, verify there are zero TypeScript errors, and start the Vite dev server.