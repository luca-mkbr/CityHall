# CityHall — Team & Agent Alignment Guide

This repository is built in parallel by two developers/agents:
- **Backend (`server/`)**: Node.js + Express + TypeScript on port `3001`.
- **Frontend (`src/`)**: React + Vite + Tailwind CSS + `lucide-react`.

## Locked Architectural Decisions (Read Before Coding)

1. **Single Source of Truth (`src/contract.ts`)**:
   - All shared API and domain types live in `src/contract.ts`.
   - Do **not** modify or rename exported types in `src/contract.ts` without coordinating across both teams.
2. **Directory Ownership**:
   - Frontend agent: only create/edit files inside `src/` (plus `vite.config.ts` and frontend dependencies in `package.json`). Never modify `server/`.
   - Backend agent: only create/edit files inside `server/` (plus backend dependencies in `package.json` / `.env.example`). Never modify `src/` (beyond the already-locked `src/contract.ts`).
3. **v2-Only Ruleset (No v1 vs v2 Toggle)**:
   - We are **not** implementing `v1` vs `v2` switching or revert flows.
   - Everything runs directly on the active July 2026 ruleset: **Fairfax County ZO § 4102.6.A + Va. Code § 15.2-2209.5 (HB 153 / 100 MW HEUF Sound Study)**.
   - `isV2Synced` on `AnalyzeParcelRequest` and `POST /api/sync-2026` remain in `src/contract.ts` for compatibility, but `POST /api/analyze` always evaluates against the active 2026 ruleset.
4. **Strict Live-Only Mode (No Silent Fallbacks)**:
   - Backend calls Fairfax County GIS (`MasterAddressRepository`, `Zoning`, `FCDOT Metrorail Stations`) and Gemini live.
   - If live GIS or Gemini fails (or `GEMINI_API_KEY` is missing), the server returns a structured HTTP `4xx`/`5xx` `ApiErrorResponse` (`{ error, stage, details }`) rather than silently serving mock data.
   - Frontend must surface `ApiErrorResponse` errors visibly in the UI rather than hiding backend failures behind mock fixtures.
5. **Real Fairfax County GIS Data**:
   - Live Fairfax GIS queries return actual county zoning (e.g., `8400 Westpark Dr` → `PTC`, `14800 Conference Center Dr` → `I-3`, `14158 Willard Rd` → `I-5`). Do not hardcode mismatched sample zoning codes.
6. **Non-Applicable Zone Rules**:
   - `evaluateGenericRules` omits rules whose `when` zoning condition does not match the parcel's zone (e.g., an `I-5` parcel only shows rules that govern `I-5`).
