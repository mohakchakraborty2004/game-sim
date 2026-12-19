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
| `CLAUDE_VISION_MODEL` | `claude-sonnet-5-5` | Claude model for `POST /api/analyze-scene` |
| `CLAUDE_MUTATION_MODEL` | `claude-haiku-5-5` | Claude model for `POST /api/mutate-rules` |
| `PORT` | `8787` | Port to listen on |
| `HOST` | `0.0.0.0` | Bind address (`0.0.0.0` for LAN/mobile, or `127.0.0.1` for local-only) |
| `API_SHARED_SECRET` | *(optional)* | When set, `/api/analyze-scene` and `/api/mutate-rules` require `X-API-Secret: <secret>` or `Authorization: Bearer <secret>` |
| `RATE_LIMIT_ANALYZE_PER_MIN` | `20` | Per-IP rate limit per minute for `/api/analyze-scene` |
| `RATE_LIMIT_MUTATE_PER_MIN` | `90` | Per-IP rate limit per minute for `/api/mutate-rules` |
| `MOCK_APIS` | `0` | Set to `1` to return realistic canned responses (and ignore filler like `"whoa nice"`) with no API key |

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
  "mutationModel": "claude-haiku-5-5",
  "models": {
    "vision": {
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

### 2. `POST /api/analyze-scene`

Sends a captured photo or doodle to Claude Vision (`CLAUDE_VISION_MODEL`, structured tool use with `tool_choice: "auto"` + JSON-only retry fallback + defensive markdown fence stripping + playability guardrails) and returns a playable 2D platformer level blueprint with normalized `[0.0, 1.0]` coordinates.

**Request JSON Body (Form A — Data URL):**
```json
{
  "image": "data:image/jpeg;base64,/9j/4AAQSkZJRg...",
  "sceneHint": "Optional short context about the scene"
}
```

**Request JSON Body (Form B — Structured Base64 Object, convenient for React Native / Expo):**
```json
{
  "image": {
    "mediaType": "image/jpeg",
    "base64": "/9j/4AAQSkZJRg..."
  },
  "sceneHint": "Desk photo from phone camera"
}
```

> Supported `mediaType` values: `image/jpeg` (or `image/jpg`), `image/png`, `image/webp`, `image/gif`.

**Response `200 OK` (`LevelBlueprint`):**
```json
{
  "themeName": "Midnight Studio Desk",
  "palette": {
    "accent": "#22d3ee",
    "glow": "#c084fc",
    "backgroundTint": "rgba(8, 12, 28, 0.42)"
  },
  "spawn": { "x": 0.14, "y": 0.68 },
  "goal": { "x": 0.84, "y": 0.25, "label": "Golden Trophy" },
  "objects": [
    {
      "id": "obj_mug",
      "realLabel": "Coffee Mug",
      "gameRole": "trampoline",
      "gameTagline": "Coffee Mug → Espresso Trampoline",
      "x": 0.37,
      "y": 0.67,
      "w": 0.1,
      "h": 0.13,
      "color": "#34d399",
      "moving": false,
      "shootsLasers": false,
      "bouncyMultiplier": 1.75,
      "dissolveOnTouch": false
    }
  ],
  "latencyMs": 1420,
  "model": "claude-sonnet-5-5",
  "source": "claude"
}
```

**Server-Enforced Playability Guardrails:**
- All object coordinates `(x, y, w, h)` are normalized to `[0.0, 1.0]`.
- Hitboxes are guaranteed non-overlapping.
- Always returns at least **5 interactive objects** (including climbable solid platforms).
- `spawn` is placed in safe space away from hazards; `goal` is distinct from `spawn` and reachable.
- `gameRole` is strictly one of: `"platform" | "trampoline" | "hazard" | "portal" | "collectible" | "moving_platform"`.

---

### 3. `POST /api/mutate-rules`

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
