# Snap & Play

**Turn any webcam photo, uploaded image, or 5-second doodle into a playable 2D platformer overlaid directly onto the real image** — powered by the **Claude API** (`@anthropic-ai/sdk`) with **Claude Vision** (`claude-sonnet-5-5`) for multimodal scene-to-level mapping and **Claude Haiku** (`claude-haiku-5-5`) for fast, hands-free live voice rule mutations while you play.

## Features

- **3 Capture Modes + Built-In Sample Scenes**
  - **Webcam Snapshot** with live preview, mirror toggle, and instant capture.
  - **Upload / Drag-and-Drop Photo** supporting PNG, JPEG, and WebP.
  - **Quick Doodle Pad** with color-coded role pens (Platform, Spring, Hazard, Portal, Star, Eraser) and undo.
  - **3 Built-In Sample Scenes** (*Messy Desk*, *Hand-Drawn Level*, *Neon Arcade Shelf*) so the demo works immediately even without a camera or API key.
- **Claude Vision → Aligned Level Blueprint (`POST /api/analyze-scene`)**
  - Uses Anthropic's official `@anthropic-ai/sdk` with `CLAUDE_VISION_MODEL` (default `claude-sonnet-5-5`) and forced tool use (`emit_level_blueprint`) for structured JSON output (plus defensive markdown fence stripping).
  - Maps real visible objects into normalized `[0.0, 1.0]` bounding boxes directly over the photo (`platform`, `trampoline`, `hazard`, `portal`, `collectible`, `moving_platform`).
  - Enforces playability guardrails: valid spawn, reachable goal, ≥ 5 interactive objects, and non-overlapping hitboxes, plus server-measured `latencyMs` (`Claude Vision · 1.6s · 8 objects mapped`).
- **60fps Photo-Overlay 2D Canvas Engine**
  - Renders the original photo/doodle with toggleable stylization filters (**Original**, **Neon Blueprint**, **Arcade Dim**).
  - Tight platformer feel: WASD / Arrow keys + Space, coyote time, jump buffering, double/multi-jump, squash-and-stretch character with expressive eyes, particle bursts, mutation shockwaves, weather FX, screen shake, and procedural Web Audio API sound effects (with mute toggle).
- **Hands-Free Always-On Live Voice Mutations (`POST /api/mutate-rules`)**
  - Continuous browser `SpeechRecognition` activates automatically in Play Mode so both hands stay on WASD / Arrow keys.
  - Floating **Live Mic Pill** with `AnalyserNode` voice-level waveform, real-time interim transcript, neon mutation flash, and a 3-mode selector (**Live**, **Hold V** Push-to-Talk, **Mute**), plus a fallback text box & one-click preset chips that never steal keyboard focus.
  - Fires immediately on `isFinal` or after a `550ms` silence debounce on stable interim phrases (≥ 2 words) with `AbortController` cancellation and deduplication.
  - Uses `@anthropic-ai/sdk` with `CLAUDE_MUTATION_MODEL` (default `claude-haiku-5-5`), forced tool use (`emit_rule_mutation`), and **smart filler filtering** (casual remarks like *"whoa nice"* or *"oh no"* return `{ "ignored": true }`).
  - Hot-applies physics patches (clamped to safe playable ranges), weather/visual FX, targeted object mutations (e.g. *"turn the mug into a laser turret!"*), and enemy spawns with zero restart and displays exact round-trip latency (`⚡ Claude mutated in 135ms`).

## Browser & Secure Context Requirements

- **Recommended Browsers:** Use a Chromium-based browser (**Google Chrome, Microsoft Edge, or Arc**) for full built-in `SpeechRecognition` (`webkitSpeechRecognition`) hands-free voice support.
- **Secure Context Required:** Always open the dev server on **`http://localhost:5173`** (or deploy behind **`https://`**). Never access via a bare LAN IP over HTTP (e.g. `http://192.168.x.x:5173`), because browsers block microphone (`SpeechRecognition` / `getUserMedia`) and webcam access on insecure origins.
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
PORT=3001
```

> **Trying locally without an API key?** You can launch immediately with built-in sample scenes, or run with `MOCK_AI=true npm run dev` to exercise the full `/api/analyze-scene` and `/api/mutate-rules` flow with deterministic mock responses.

### 3. Run Development Server (Frontend + Backend)

```bash
npm run dev
```

This starts both the Express API (`http://localhost:3001`) and Vite dev server (`http://localhost:5173`) with `/api` proxied automatically. Open **`http://localhost:5173`** in Chrome, Edge, or Arc.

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

- `npm run dev` — Run Express API + Vite frontend concurrently on `localhost`.
- `npm run typecheck` — Type-check both frontend (`tsconfig.json`) and server (`tsconfig.server.json`).
- `npm run build` — Run TypeScript checks and build production Vite bundle (`dist/`).
- `npm start` — Serve the production bundle and API routes from Express.
- `npm test` — Run unit, API validation, and end-to-end UI/cleanup tests with Vitest.
