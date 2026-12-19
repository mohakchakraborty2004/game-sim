# Snap & Play — Mobile App (Expo / React Native + Web)

Expo (React Native + TypeScript) frontend for **Snap & Play**, talking to the shared backend server (`server/`, documented in `server/API.md`, default port `8787`).

Turn a camera snapshot, photo from your library, quick finger doodle, or built-in sample scene into a playable 60fps 2D platformer overlaid directly on the image—with always-on hands-free voice rule mutations.

## Features

- **Inputs (`src/components/CaptureScreen.tsx`, `src/components/DoodlePad.tsx`):**
  - Camera snapshot (`expo-camera`)
  - Photo library picker (`expo-image-picker`)
  - Simple touch Doodle Pad (pure-TS PNG rasterizer — works identically on iOS, Android, and Web)
  - 2 built-in sample scenes (*Desk Jungle*, *Kitchen Canyon*) so you can test immediately without a camera
- **60fps Platformer Engine (`src/core/engine.ts`, `src/components/GameOverlay.tsx`):**
  - Platform-independent TypeScript physics engine (`src/core/`) unit-tested in Node
  - Coyote time, jump buffering, variable jump height, multi-jump, squash-and-stretch player, particles, labels, Web Audio SFX with mute toggle
  - Touch controls (◀ / ▶ / ▲ JUMP) plus Arrow/WASD/Space keyboard controls when running on Web
- **Always-On Hands-Free Voice (`src/hooks/useVoiceController.ts`, `src/components/MicPill.tsx`):**
  - Powered by `expo-speech-recognition` (`continuous: true`, `interimResults: true`)
  - Immediate dispatch on `isFinal`, ~550ms debounce on stable `>= 2`-word interim phrases, rolling transcript deduplication, `AbortController` for in-flight requests, auto-restart while listening
  - Modes: **Live** (default) / **Push-to-Talk (PTT)** / **Mute**
  - Floating bottom-center mic pill with live audio level meter & interim transcript, plus fallback typed text box and preset chips

## Quick Start

### 1. Start the shared backend (`server/`)

From the repo root (once `server/` is present on `main` or `ao/4cc6b9a9`):

```bash
# Mock mode (no API key needed):
MOCK_APIS=1 npm run dev:server

# Or with real Anthropic API key in .env:
npm run dev:server
```

The shared server binds to `0.0.0.0:8787` with LAN CORS enabled.

### 2. Configure `EXPO_PUBLIC_API_URL`

```bash
cd app
cp .env.example .env
npm install
```

Set `EXPO_PUBLIC_API_URL` in `app/.env` based on where you run the app:

| Target | `EXPO_PUBLIC_API_URL` |
| --- | --- |
| **Web (`expo start --web`)** | `http://localhost:8787` |
| **iOS Simulator** | `http://localhost:8787` |
| **Android Emulator** | `http://10.0.2.2:8787` |
| **Physical iOS / Android device** | `http://<YOUR_COMPUTER_LAN_IP>:8787` (e.g. `http://192.168.1.42:8787`) |

> **Physical device tip:** Both your phone and the computer running `server/` must be on the same Wi-Fi network. Find your LAN IP with `ipconfig getifaddr en0` (macOS) or `hostname -I` (Linux) and set `EXPO_PUBLIC_API_URL=http://<LAN_IP>:8787`. In release Android builds where cleartext HTTP is blocked by default, point `EXPO_PUBLIC_API_URL` at an HTTPS URL (or enable cleartext LAN traffic in your Android dev/network security config).

### 3. Run the app

```bash
# Browser testing (recommended for fast verification; use Chrome/Edge/Arc on localhost for live mic):
npx expo start --web

# Native dev build (required for native expo-speech-recognition on iOS/Android):
npx expo run:ios
npx expo run:android
```

> **Note on Expo Go vs Dev Build:** `expo-speech-recognition` includes native code and requires an Expo development build (`npx expo prebuild` / `npx expo run:ios` / `npx expo run:android`) on physical phones. In Expo Go or unsupported browsers, the app detects unavailability gracefully and automatically shows the fallback typed command bar + preset chips.

## Scripts & Tests

```bash
npm run typecheck   # TypeScript check (tsc --noEmit)
npm test            # Node unit tests (platform-independent engine, rules, voice logic, PNG export, API contract)
npm run build:web   # Verify Expo web bundle builds cleanly (expo export --platform web)
npm run web         # Launch expo start --web
```
