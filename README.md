# Snap & Play

**Turn any webcam photo, uploaded image, or 5-second doodle into a playable, never-ending arcade game** — powered by the **Claude API** (`@anthropic-ai/sdk`). Claude studies what your image depicts, imagines a fitting arcade loop (Subway Surfers runner, endless car racer, Flappy Bird flyer, Doodle Jump climber, dodger, shoot-'em-up, or pure brainrot chaos), and builds a self-contained HTML5 Canvas game that runs inside a network-blocked sandboxed iframe.

A secondary **Classic Level** mode preserves the original photo/doodle 2D platformer with sub-second live voice rule mutations.

## How It Works

Pipeline (**full spec in [`docs/master-prompt.md`](docs/master-prompt.md)**):

1. **Capture** — Snap via webcam, upload/drag-and-drop any photo, sketch on the Quick Doodle Pad, or pick a built-in sample scene.
2. **6 Director Filters (all default to `Auto`)** — Optionally steer **Genre**, **Camera / View**, **Graphics Style**, **Color Grading**, **Vibe / Brainrot Level**, and **Difficulty & Pace** (layered onto both stages as a `PLAYER DIRECTIVES` block).
3. **Stage 1 — Game Director (`CLAUDE_VISION_MODEL`)** — Studies the image and calls `emit_game_concept` to stream a structured `GameConcept` (title, tagline, detected subjects, genre, controls, obstacles, pickups, power-ups, difficulty curve, palette, image crop boxes, announcer lines, and death lines). The UI shows the **Game Concept Card** immediately while Stage 2 builds.
4. **Stage 2 — Game Builder (`CLAUDE_BUILDER_MODEL`)** — Streams live build progress and generates one self-contained HTML5 Canvas 2D + WebAudio game with zero external resources.
5. **Sandboxed Execution + Auto-Repair + Built-in Templates** — Runs inside `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) with a strict network-blocking CSP meta tag (`default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-src 'none'`) and `window.SNAP_IMAGE` injected before the game script executes. Listens for `snap:ready`, `snap:score`, and `snap:error`. If `snap:error` fires or `snap:ready` does not arrive within **8 seconds**, Snap & Play runs **one automatic repair pass** (`POST /api/repair-game`) and then falls back to one of **4 built-in parameterized arcade templates** (`lane_runner`, `one_tap_flyer`, `dodger`, `vertical_jumper`) so every capture produces a playable game.
6. **Play Controls** — Automatic iframe keyboard focus, **Regenerate** (same filters), **Remix** (tweak any of the 6 filters), **Download `.html`** (offline-playable self-contained file), and **Fullscreen**.

## Repository Layout

- **`docs/master-prompt.md`** — Full Stage 1 Director, Stage 2 Builder, host protocol, repair pass, and 6-filter specification.
- **`docs/game-knowledge-base.md`** — Curated 2D & arcade game knowledge base researched from js13kGames, PICO-8/itch.io, Poki/CrazyGames, Coolmath/Newgrounds, and classic pseudo-3D/arcade blueprints.
- **`server/`** — Shared Express + TypeScript backend consumed by both `web/` and the mobile/Expo app (`app/`).
  - **`server/prompts/gamePrompts.ts`** & **`server/prompts/gameKnowledgeBase.ts`** — Stage 1, Stage 2, and Repair prompts, filter-to-directive composition, `emit_game_concept` tool schema, and targeted genre/camera/style/WebAudio playbooks.
  - **`server/templates/`** — 4 built-in fallback HTML5 Canvas arcade templates (`laneRunner.ts`, `oneTapFlyer.ts`, `dodger.ts`, `verticalJumper.ts`) parameterized by any `GameConcept`.
  - **`server/API.md`** — Complete HTTP and SSE streaming API contract.
- **`web/`** — Vite + React + TypeScript + Tailwind CSS desktop/browser frontend (`http://localhost:5173`, proxying `/api` to `http://localhost:8787`).
- **`shared/`** — Shared TypeScript types & filter enums (`shared/types.ts`), concept/filter validation & sandboxed HTML CSP/`SNAP_IMAGE` guardrails (`shared/guardrails.ts`), and Classic Level geometry (`shared/geometry.ts`).
- **`app/`** — Expo mobile app (unchanged and compatible with `/api/analyze-scene` and `/api/mutate-rules`).
- **`scripts/e2e.mjs`** — Node E2E verification script exercising `/api/health`, `/api/generate-game` (SSE), `/api/repair-game`, `/api/analyze-scene`, and `/api/mutate-rules`.

## 6 Director Filters

| Filter | Options (default: `Auto`) |
|---|---|
| **Genre** | Auto · Endless Runner (Subway Surfers lanes) · Lane Racer · One-Tap Flyer (Flappy) · Vertical Jumper (Doodle Jump) · Shoot-'em-up · Dodge & Survive · Catch & Collect · Rhythm Dash (Geometry Dash) |
| **Camera / View** | Auto · Side-scroller · Top-down · Pseudo-3D lanes (behind player) · Vertical scroller |
| **Graphics Style** | Auto · Pixel Art 8-bit · Neon Vector · Your Doodle · Flat Minimal · Retro CRT Arcade · Paper Cut-out |
| **Color Grading** | Auto · Synthwave · Game Boy Green · Pastel Dream · Noir Mono · Vaporwave Acid · High-Contrast Comic |
| **Vibe / Brainrot Level** | Auto · Chill & Coherent · Silly · Unhinged · Full Brainrot |
| **Difficulty & Pace** | Auto · Zen · Normal · Sweaty · Speedrun Ramp |

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and add your server-side Anthropic API key:

```bash
cp .env.example .env
```

```env
ANTHROPIC_API_KEY=your_anthropic_api_key
CLAUDE_VISION_MODEL=claude-sonnet-5-5
CLAUDE_BUILDER_MODEL=claude-sonnet-5-5
CLAUDE_MUTATION_MODEL=claude-haiku-5-5
PORT=8787
MOCK_APIS=0
```

> **Running without an API key?** Set `MOCK_APIS=1` (e.g. `MOCK_APIS=1 npm run dev`). Mock mode returns a deterministic `GameConcept` honoring all 6 filters plus a working built-in template game so the UI, tests, and E2E run cleanly offline.

### 3. Run Development Server (Shared API + Web Frontend)

```bash
npm run dev
```

This starts both:
- Shared Express API on **`http://0.0.0.0:8787`** (`http://localhost:8787`)
- Vite Web App on **`http://localhost:5173`** (proxying `/api` → `http://localhost:8787`)

Open **`http://localhost:5173`** in Chrome, Edge, or Arc (use `localhost` or `https://` for webcam & Classic Level voice permissions).

### 4. Run Tests & End-to-End Verification

```bash
npm run typecheck
npm test
npm run build
npm run e2e
```

## Scripts

- `npm run dev` — Run shared Express API (`0.0.0.0:8787`) + Vite web app (`localhost:5173`) concurrently.
- `npm run dev:server` — Run only the shared Express API (`0.0.0.0:8787`).
- `npm run dev:web` — Run only the Vite web app (`localhost:5173`).
- `npm run typecheck` — Type-check both `web/` (`tsconfig.json`) and `server/` (`tsconfig.server.json`).
- `npm run build` — Run TypeScript checks and build production Vite bundle (`web/dist/`).
- `npm start` — Serve the production web bundle and shared API routes from Express.
- `npm test` — Run all unit, guardrail, prompt, template JSDOM boot, API, and UI flow tests with Vitest.
- `npm run e2e` — Run `scripts/e2e.mjs` (auto-starts a temporary mock server if none is running and `ANTHROPIC_API_KEY` is unset).
