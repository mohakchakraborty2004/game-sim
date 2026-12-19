# Snap & Play — Shared Backend API Contract

This Express TypeScript server (`server/`) is the **shared backend** consumed by both:
- `web/` — Vite + React + TypeScript desktop/browser frontend
- `app/` — Mobile / Expo frontend

## Base URL, Binding & CORS

- **Bind address:** `0.0.0.0` (so phones / Expo Go on your local Wi-Fi LAN can connect directly)
- **Default port:** `8787` (configurable via `PORT`)
- **Local URL:** `http://localhost:8787`
- **LAN URL (mobile/Expo):** `http://<your-machine-lan-ip>:8787`
- **CORS:** Explicitly enabled for:
  - Any `localhost`, `127.0.0.1`, `[::1]` origin (any port)
  - Any RFC 1918 LAN IPv4 origin (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`, `169.254.x.x`) and `.local`/`.lan` hostnames
  - Mobile schemes (`exp://`, `capacitor://`, `ionic://`)
  - Native HTTP clients without an `Origin` header
- **JSON payload limit:** `24mb` raw upload (server automatically downscales/re-encodes images with `sharp` to **≤ 1568px long edge** and **< 5MB** JPEG before sending to Claude Vision)

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | *(required unless `MOCK_APIS=1`)* | Server-side Anthropic API key |
| `CLAUDE_VISION_MODEL` | `claude-sonnet-5-5` | Claude model for Stage 1 Game Director (`POST /api/generate-game`) and `POST /api/analyze-scene` |
| `CLAUDE_BUILDER_MODEL` | *(defaults to `CLAUDE_VISION_MODEL`)* | Claude model for Stage 2 Game Builder (`POST /api/generate-game`) and `POST /api/repair-game` |
| `CLAUDE_BUILDER_MAX_TOKENS` | `32000` | Max output tokens for Stage 2 HTML game generation & repair (clamped `4000..64000`, auto-clamped if a model reports a lower cap) |
| `CLAUDE_BUILDER_TIMEOUT_MS` | `180000` | Request timeout in ms for Stage 2 builder & repair calls (minimum `30000`) |
| `CLAUDE_MUTATION_MODEL` | `claude-haiku-5-5` | Claude model for Classic Level `POST /api/mutate-rules` |
| `PORT` | `8787` | Port to listen on |
| `HOST` | `0.0.0.0` | Bind address (`0.0.0.0` for LAN/mobile, or `127.0.0.1` for local-only) |
| `API_SHARED_SECRET` | *(optional)* | When set, all `POST /api/*` routes require `X-API-Secret: <secret>` or `Authorization: Bearer <secret>` |
| `RATE_LIMIT_ANALYZE_PER_MIN` | `20` | Per-IP rate limit per minute for `/api/generate-game`, `/api/repair-game`, and `/api/analyze-scene` |
| `RATE_LIMIT_MUTATE_PER_MIN` | `90` | Per-IP rate limit per minute for `/api/mutate-rules` |
| `MOCK_APIS` | `0` | Set to `1` to return deterministic mock concepts, built-in template games, and canned Classic Level responses with no API key |

---

## Endpoints

### 1. `GET /api/health`

Returns server readiness, active model IDs, and whether mock mode is enabled.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "anthropicKeySet": true,
  "claudeConfigured": true,
  "mockApis": false,
  "visionModel": "claude-sonnet-5-5",
  "builderModel": "claude-sonnet-5-5",
  "mutationModel": "claude-haiku-5-5",
  "models": {
    "vision": {
      "id": "claude-sonnet-5-5",
      "configured": true
    },
    "builder": {
      "id": "claude-sonnet-5-5",
      "configured": true
    },
    "mutation": {
      "id": "claude-haiku-5-5",
      "configured": true
    }
  }
}
```

---

### 2. `POST /api/generate-game` (SSE Streaming — Endless Arcade Pipeline)

Runs the two-stage **Image → Endless Arcade Game** pipeline (see [`docs/master-prompt.md`](../docs/master-prompt.md)):
1. **Stage 1 Game Director (`CLAUDE_VISION_MODEL`)** analyzes the image with the `emit_game_concept` tool and honors all 6 `filters`.
2. **Stage 2 Game Builder (`CLAUDE_BUILDER_MODEL`)** generates one self-contained HTML5 Canvas + WebAudio arcade game.

Validation errors (missing/invalid/oversized image, missing API key) return typed JSON (`400`, `413`, `503`) **before** streaming begins. Once validated, the endpoint streams **Server-Sent Events** (`Content-Type: text/event-stream; charset=utf-8`), with each event encoded as `data: <json>\n\n`.

**Request JSON Body (`GenerateGameRequest`):**
```json
{
  "image": "data:image/jpeg;base64,/9j/4AAQSkZJRg...",
  "sceneHint": "Optional short hint",
  "filters": {
    "genre": "auto",
    "cameraView": "auto",
    "graphicsStyle": "auto",
    "colorGrading": "auto",
    "vibe": "auto",
    "difficulty": "auto"
  }
}
```

> `image` accepts either a base64 data URL or `{ mediaType, base64 }`. Every filter defaults to `"auto"`.

**Streamed SSE Events (`GenerateGameStreamEvent`):**

1. `status` — Stage lifecycle updates:
   ```json
   { "type": "status", "stage": "director", "message": "Claude Game Director is studying your image…", "progress": 12 }
   ```
2. `concept` — Emitted immediately after Stage 1 finishes so the UI renders the Game Concept Card right away:
   ```json
   {
     "type": "concept",
     "concept": { "title": "Turbo Sketch Drift", "tagline": "...", "detectedSubjects": ["..."], "genre": "lane_racer", "..." : "..." },
     "model": "claude-sonnet-5-5",
     "source": "claude",
     "latencyMs": 1420
   }
   ```
3. `progress` — Incremental Stage 2 build progress while HTML streams:
   ```json
   { "type": "progress", "stage": "builder", "chars": 6400, "estimatedLines": 190, "message": "Coding game engine… ~190 lines (6 KB)", "progress": 54 }
   ```
4. `complete` — Final validated self-contained HTML (automatically falls back to a built-in genre template with `fallbackUsed: true, source: "template"` if Stage 2 fails or produces unsafe external URLs):
   ```json
   {
     "type": "complete",
     "concept": { "..." : "..." },
     "html": "<!DOCTYPE html>...",
     "source": "claude",
     "fallbackUsed": false,
     "directorModel": "claude-sonnet-5-5",
     "builderModel": "claude-sonnet-5-5",
     "totalLatencyMs": 12400
   }
   ```
5. `error` — Emitted if Stage 1 Game Director fails mid-stream:
   ```json
   { "type": "error", "code": "CLAUDE_DIRECTOR_FAILED", "error": "...", "model": "claude-sonnet-5-5" }
   ```

> **Host Safety & Injection:** Before loading into `<iframe sandbox="allow-scripts">` (NO `allow-same-origin`), the client runs `prepareSandboxedGameHtml(html, downscaledImage)` from `shared/guardrails.ts` to verify zero external script/src/network URLs, inject the strict CSP meta tag (`default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-src 'none'`), and inject `window.SNAP_IMAGE` before the game script executes.

---

### 3. `POST /api/repair-game`

Runs one repair call against `CLAUDE_BUILDER_MODEL` when the sandboxed game iframe reports `snap:error` or fails to send `snap:ready` within 8 seconds. If the repair call fails, returns unsafe HTML, or `forceTemplate: true` is passed, the server returns a built-in fallback template game (`lane_runner`, `one_tap_flyer`, `dodger`, or `vertical_jumper`) parameterized by `concept`.

**Request JSON Body (`RepairGameRequest`):**
```json
{
  "html": "<!DOCTYPE html>...",
  "error": "ReferenceError: player is not defined",
  "concept": { "title": "Turbo Sketch Drift", "genre": "lane_racer", "..." : "..." },
  "filters": { "genre": "lane_racer" },
  "forceTemplate": false
}
```

**Response `200 OK` (`RepairGameResponse`):**
```json
{
  "html": "<!DOCTYPE html>...",
  "model": "claude-sonnet-5-5",
  "source": "claude",
  "latencyMs": 4200,
  "fallbackUsed": false
}
```

---

### 4. `POST /api/analyze-scene` (Classic Level & Expo)

Sends a captured photo or doodle to Claude Vision (`CLAUDE_VISION_MODEL`, structured tool use with `tool_choice: "auto"` + JSON-only retry fallback + defensive markdown fence stripping + playability guardrails) and returns a playable 2D platformer level blueprint with normalized `[0.0, 1.0]` coordinates.

**Request JSON Body (Form A — Data URL + Optional Doodle Strokes):**
```json
{
  "image": "data:image/png;base64,iVBORw0KGgo...",
  "sceneHint": "Optional short context about the scene",
  "captureMode": "doodle",
  "strokes": [
    {
      "id": "stroke_1",
      "color": "#22d3ee",
      "width": 0.026,
      "role": "platform",
      "points": [
        { "x": 0.12, "y": 0.78 },
        { "x": 0.45, "y": 0.78 },
        { "x": 0.62, "y": 0.45 }
      ]
    }
  ]
}
```

**Request JSON Body (Form B — Structured Base64 Object, convenient for React Native / Expo):**
```json
{
  "image": {
    "mediaType": "image/jpeg",
    "base64": "/9j/4AAQSkZJRg..."
  },
  "sceneHint": "Desk photo from phone camera",
  "captureMode": "webcam"
}
```

> Supported `mediaType` values: `image/jpeg` (or `image/jpg`), `image/png`, `image/webp`, `image/gif`.
> Optional fields: `captureMode` (`"doodle" | "webcam" | "upload" | "sample"`) and `strokes` (array of normalized `0.0..1.0` polylines captured from the doodle canvas). When `strokes` are supplied, the server summarizes the drawn geometry for Claude Vision, converts the strokes into thick-line `SurfaceSegment[]` colliders, snaps drifting objects onto the real strokes, and skips injecting generic floating fallback ledges.

**Response `200 OK` (`LevelBlueprint`):**
```json
{
  "themeName": "Turbo Truck Climb",
  "subject": "a pickup truck",
  "geometryMode": "doodle",
  "palette": {
    "accent": "#22d3ee",
    "glow": "#c084fc",
    "backgroundTint": "rgba(8, 12, 28, 0.42)"
  },
  "spawn": { "x": 0.14, "y": 0.68 },
  "goal": { "x": 0.72, "y": 0.34, "label": "Cab Roof Beacon" },
  "objects": [
    {
      "id": "obj_front_wheel",
      "realLabel": "Front Wheel",
      "gameRole": "trampoline",
      "gameTagline": "Front Wheel → Turbo Bounce Tire",
      "anchoredPart": "front wheel",
      "x": 0.25,
      "y": 0.72,
      "w": 0.11,
      "h": 0.09,
      "color": "#34d399",
      "moving": false,
      "shootsLasers": false,
      "bouncyMultiplier": 1.75,
      "dissolveOnTouch": false
    }
  ],
  "strokes": [
    {
      "id": "stroke_1",
      "color": "#22d3ee",
      "width": 0.026,
      "role": "platform",
      "points": [{ "x": 0.12, "y": 0.78 }, { "x": 0.62, "y": 0.45 }]
    }
  ],
  "surfaces": [
    {
      "id": "stroke_1_seg_0",
      "x1": 0.12,
      "y1": 0.78,
      "x2": 0.62,
      "y2": 0.45,
      "thickness": 0.026,
      "color": "#22d3ee",
      "source": "stroke",
      "kind": "solid",
      "strokeId": "stroke_1"
    }
  ],
  "latencyMs": 1420,
  "model": "claude-sonnet-5-5",
  "source": "claude"
}
```

**Server-Enforced Playability Guardrails:**
- All object coordinates `(x, y, w, h)` and surface segments `(x1, y1, x2, y2)` are normalized to `[0.0, 1.0]`.
- Hitboxes are guaranteed non-overlapping.
- **Doodle / Geometry Mode** (when `strokes` or `surfaces` are present): converts polylines into sloped thick-line `SurfaceSegment` colliders, snaps objects onto drawn shapes (never injecting generic floating ledges), validates spawn/goal against real surfaces, and runs a parabolic jump-arc reachability BFS (adding minimal `source: "helper"` stepping segments only when spawn → goal is otherwise unreachable).
- **Box-Only / Sample Mode** (when no `strokes`/`surfaces` are provided): guarantees at least **5 interactive objects** (including climbable solid platforms), safe `spawn`, and a distinct reachable `goal`.
- `gameRole` is strictly one of: `"platform" | "trampoline" | "hazard" | "portal" | "collectible" | "moving_platform"`.

---

### 5. `POST /api/mutate-rules` (Classic Level & Expo)

Evaluates a spoken or typed phrase against the current `gameRules` and `objects` via Claude (`CLAUDE_MUTATION_MODEL`, structured tool use with `tool_choice: "auto"` + JSON-only retry fallback + physics range clamping) and returns either `{ "ignored": true }` for casual filler or a hot-applicable mutation patch.

**Request JSON Body (`MutateRulesRequest`):**
```json
{
  "phrase": "turn the coffee mug into a laser turret!",
  "gameRules": {
    "gravity": 1650,
    "jumpForce": 640,
    "moveSpeed": 340,
    "friction": 0.82,
    "bounciness": 1.55,
    "maxJumps": 2,
    "playerScale": 1.0,
    "timeScale": 1.0,
    "floorIsLava": false,
    "lowGravityFloat": false
  },
  "objects": [
    { "id": "obj_mug", "realLabel": "Coffee Mug", "gameRole": "trampoline" },
    { "id": "obj_keyboard", "realLabel": "Mechanical Keyboard", "gameRole": "platform" }
  ]
}
```

**Response `200 OK` — Casual Filler Ignored (e.g. `"whoa nice"`, `"oh no"`, `"haha"`):**
```json
{
  "ignored": true,
  "latencyMs": 112,
  "model": "claude-haiku-5-5",
  "source": "claude"
}
```

**Response `200 OK` — Rule Mutation Patch:**
```json
{
  "ignored": false,
  "resetAll": false,
  "rulesPatch": {
    "gravity": 240,
    "lowGravityFloat": true,
    "maxJumps": 4
  },
  "visualFX": {
    "weather": "neon_rain",
    "filterMode": "neon_blueprint",
    "glowIntensity": 1.6,
    "screenTint": "none"
  },
  "objectMutations": [
    {
      "id": "obj_mug",
      "realLabel": "Coffee Mug",
      "shootsLasers": true
    }
  ],
  "spawnEnemies": [
    { "type": "chaser", "speed": 175, "count": 1 }
  ],
  "announcerLine": "COFFEE MUG ARMED WITH LASERS!",
  "latencyMs": 135,
  "model": "claude-haiku-5-5",
  "source": "claude"
}
```

> All optional patch sections (`resetAll`, `rulesPatch`, `visualFX`, `objectMutations`, `spawnEnemies`) are omitted when unchanged. Numeric physics/enemy fields are clamped server-side to safe playable bounds.

---

## Error Format

All `4xx` / `5xx` responses return typed JSON:

```json
{
  "error": "Claude model \"claude-sonnet-5-5\" was not found (upstream 404). Update CLAUDE_VISION_MODEL in .env.",
  "code": "CLAUDE_VISION_FAILED",
  "upstreamStatus": 404,
  "model": "claude-sonnet-5-5"
}
```

Upstream Anthropic errors are mapped to `502` or `503` (never leaking raw API keys) with a safe, specific diagnostic message plus `upstreamStatus` and `model`, while the full redacted upstream error is logged to the server console.

Common error codes:
- `400`: `INVALID_BODY`, `INVALID_JSON`, `MISSING_IMAGE`, `INVALID_IMAGE_FORMAT`, `INVALID_IMAGE_OBJECT`, `UNSUPPORTED_MEDIA_TYPE`, `INVALID_BASE64`, `EMPTY_IMAGE`, `MISSING_PHRASE`, `PHRASE_TOO_LONG`, `INVALID_GAME_RULES`, `INVALID_OBJECTS`
- `401`: `UNAUTHORIZED` (when `API_SHARED_SECRET` is configured and header is missing or invalid)
- `413`: `IMAGE_TOO_LARGE`, `PAYLOAD_TOO_LARGE`
- `429`: `RATE_LIMITED` (per-IP rate limit exceeded)
- `503`: `MISSING_ANTHROPIC_KEY` (when `ANTHROPIC_API_KEY` is unset and `MOCK_APIS` is not `1`)
- `502`: `CLAUDE_VISION_FAILED`, `CLAUDE_MUTATION_FAILED`

---

## Quick Verification

```bash
# Start shared API in mock mode (no key needed)
MOCK_APIS=1 npm run dev:server

# Run end-to-end API script against http://localhost:8787
node scripts/e2e.mjs
```
