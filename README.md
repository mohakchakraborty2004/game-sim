# Snap & Play

**Turn any webcam photo, uploaded image, or 5-second doodle into a playable 2D platformer overlaid directly onto the real image** — powered by the **Claude API** (`@anthropic-ai/sdk`) with **Claude Vision** (`claude-sonnet-5-5`) for multimodal scene-to-level mapping and **Claude Haiku** (`claude-haiku-5-5`) for fast, hands-free live voice rule mutations while you play.

## Repository Layout

- **`server/`** — Shared Express + TypeScript backend consumed by both `web/` and the mobile/Expo app (`app/`). Binds `0.0.0.0` on port `8787` (default) with CORS enabled for localhost, LAN IPv4/mDNS, and Expo origins. See **[`server/API.md`](server/API.md)** for the full HTTP contract.
- **`web/`** — Vite + React + TypeScript + Tailwind CSS desktop/browser frontend (`http://localhost:5173`, proxying `/api` to `http://localhost:8787`).
- **`shared/`** — Shared TypeScript types (`shared/types.ts`), stroke-to-collider & jump-arc reachability geometry (`shared/geometry.ts`), and defensive JSON / playability / physics guardrails (`shared/guardrails.ts`).
- **`scripts/e2e.mjs`** — Node E2E verification script that posts built-in sample images plus any images in `test-assets/` to `/api/analyze-scene` and runs a sequence of filler + mutation phrases against `/api/mutate-rules`.
- **`test-assets/`** — Drop real test photos or doodles here (e.g., coke can photo, hand-drawn doodle) to exercise them automatically with `npm run e2e`.

## Features

- **3 Capture Modes + Built-In Sample Scenes**
  - **Webcam Snapshot** with live preview, mirror toggle, instant capture, and client-side edge/contour extraction so real objects in the photo become walkable surfaces.
  - **Upload / Drag-and-Drop Photo** supporting PNG, JPEG, and WebP with client-side contour extraction combined with Claude's mapped object boxes.
  - **Quick Doodle Pad** with color-coded role pens (Platform, Spring, Hazard, Portal, Star, stroke-aware Eraser) and undo. Captures both the PNG and normalized vector polylines so every stroke you draw becomes a glowing, sloped, walkable surface in the engine.
  - **3 Built-In Sample Scenes** (*Messy Desk*, *Hand-Drawn Level*, *Neon Arcade Shelf*) so the demo works immediately even without a camera or API key.
- **Claude Vision → Geometry-Anchored Level Blueprint (`POST /api/analyze-scene`)**
  - Accepts `{ image: dataURL }` or `{ image: { mediaType, base64 } }` plus optional `sceneHint`, `captureMode`, and normalized doodle `strokes`.
  - Uses Anthropic's official `@anthropic-ai/sdk` with `CLAUDE_VISION_MODEL` (default `claude-sonnet-5-5`) and structured tool use (`emit_level_blueprint`) to identify what the drawing/photo depicts (`subject`) and anchor spawn, goal, collectibles, trampolines, hazards, portals, and moving platforms directly onto the drawn shapes or visible objects (`anchoredPart`).
  - Converts doodle strokes and extracted photo contours into thick-line `SurfaceSegment` colliders, verifies spawn-to-goal reachability via a parabolic jump-arc BFS (adding minimal helper stepping surfaces only when unreachable), and never injects generic floating platforms over drawn geometry.
- **60fps Geometry & Photo-Overlay 2D Canvas Engine**
  - Renders drawn doodles as glowing neon level geometry (with sloped/curved stroke physics for running over roofs, ramps, and wheel arches) and renders real photos with glowing contour ledges and toggleable stylization filters (**Original**, **Neon Blueprint**, **Arcade Dim**).
  - Tight platformer feel: WASD / Arrow keys + Space, coyote time, jump buffering, double/multi-jump, squash-and-stretch character with expressive eyes, particle bursts, mutation shockwaves, weather FX, screen shake, and procedural Web Audio API sound effects (with mute toggle).
- **Hands-Free Always-On Live Voice Mutations (`POST /api/mutate-rules`)**
  - Continuous browser `SpeechRecognition` activates automatically in Play Mode so both hands stay on WASD / Arrow keys.
  - Floating **Live Mic Pill** with `AnalyserNode` voice-level waveform, real-time interim transcript, neon mutation flash, and a 3-mode selector (**Live**, **Hold V** Push-to-Talk, **Mute**), plus a fallback text box & one-click preset chips that never steal keyboard focus.
  - Fires immediately on `isFinal` or after a `550ms` silence debounce on stable interim phrases (≥ 2 words) with `AbortController` cancellation and deduplication.
  - Uses `@anthropic-ai/sdk` with `CLAUDE_MUTATION_MODEL` (default `claude-haiku-5-5`), forced tool use (`emit_rule_mutation`), and **smart filler filtering** (casual remarks like *"whoa nice"* or *"oh no"* return `{ "ignored": true }`).
  - Hot-applies physics patches (clamped to safe playable ranges), weather/visual FX, targeted object mutations (e.g. *"turn the mug into a laser turret!"*), and enemy spawns with zero restart and displays exact round-trip latency (`⚡ Claude mutated in 135ms`).

## Browser & Secure Context Requirements

- **Recommended Browsers:** Use a Chromium-based browser (**Google Chrome, Microsoft Edge, or Arc**) for full built-in `SpeechRecognition` (`webkitSpeechRecognition`) hands-free voice support.
- **Secure Context Required:** Always open the web app on **`http://localhost:5173`** (or deploy behind **`https://`**). Never access the web app via a bare LAN IP over HTTP (e.g. `http://192.168.x.x:5173`), because browsers block microphone (`SpeechRecognition` / `getUserMedia`) and webcam access on insecure origins. (Native mobile / Expo apps connect directly to the shared API on `http://<LAN-IP>:8787`.)
- **Graceful Fallback:** On unsupported browsers or insecure origins, Snap & Play displays a concise non-blocking banner while keeping Photo Upload, Quick Doodle Pad, Sample Scenes, and text/chip rule mutations fully usable.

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
CLAUDE_MUTATION_MODEL=claude-haiku-5-5
PORT=8787
MOCK_APIS=0
```

> **Running without an API key?** Set `MOCK_APIS=1` (e.g. `MOCK_APIS=1 npm run dev`) to serve realistic canned responses (including filler filtering for `"whoa nice"`) on both `/api/analyze-scene` and `/api/mutate-rules`.

### 3. Run Development Server (Shared API + Web Frontend)

```bash
npm run dev
```

This starts both:
- Shared Express API on **`http://0.0.0.0:8787`** (`http://localhost:8787`)
- Vite Web App on **`http://localhost:5173`** (proxying `/api` → `http://localhost:8787`)

Open **`http://localhost:5173`** in Chrome, Edge, or Arc.

### 4. Run End-to-End API Script

With the server running (either live with `ANTHROPIC_API_KEY` or `MOCK_APIS=1`):

```bash
npm run e2e
# or against a custom URL:
node scripts/e2e.mjs http://localhost:8787
```

It tests `GET /api/health`, posts built-in samples plus any images in `test-assets/` to `POST /api/analyze-scene`, and runs a sequence of filler + live mutation phrases against `POST /api/mutate-rules`.

## Voice Commands to Try Mid-Jump

- *"Zero gravity!"*
- *"Floor is lava!"*
- *"Turn the coffee mug into a laser turret!"*
- *"Spawn a chaser!"*
- *"Neon rain and super speed!"*
- *"Matrix mode slow motion!"*
- *"Reset rules"*
- Casual exclamations like *"whoa nice"* or *"oh no"* are automatically ignored!

## Scripts

- `npm run dev` — Run shared Express API (`0.0.0.0:8787`) + Vite web app (`localhost:5173`) concurrently.
- `npm run dev:server` — Run only the shared Express API (`0.0.0.0:8787`).
- `npm run dev:web` — Run only the Vite web app (`localhost:5173`).
- `npm run typecheck` — Type-check both `web/` (`tsconfig.json`) and `server/` (`tsconfig.server.json`).
- `npm run build` — Run TypeScript checks and build production Vite bundle (`web/dist/`).
- `npm start` — Serve the production web bundle and shared API routes from Express.
- `npm test` — Run all unit, API, CORS, guardrail, and UI/cleanup tests with Vitest.
- `npm run e2e` — Run `scripts/e2e.mjs` against `http://localhost:8787`.
