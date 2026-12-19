#!/usr/bin/env node
/**
 * End-to-end API verification script for Snap & Play shared backend.
 *
 * Usage:
 *   npm run e2e
 *   node scripts/e2e.mjs [API_BASE_URL]
 *   API_BASE_URL=http://localhost:8787 node scripts/e2e.mjs
 *
 * Behavior:
 *   - Reads PORT, API_SHARED_SECRET, ANTHROPIC_API_KEY, and MOCK_APIS from .env.
 *   - If a server is already running at BASE_URL, tests against it directly.
 *   - If no local server is running (and no explicit URL argument was passed),
 *     automatically starts a temporary backend for the duration of the E2E run
 *     (using MOCK_APIS=1 only when ANTHROPIC_API_KEY is unset) and shuts it down cleanly.
 */

import 'dotenv/config';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const TEST_ASSETS_DIR = path.join(ROOT_DIR, 'test-assets');
const ENV_PORT = Number(process.env.PORT) || 8787;
const EXPLICIT_URL = process.argv[2] || process.env.API_BASE_URL || '';
const BASE_URL = (EXPLICIT_URL || `http://localhost:${ENV_PORT}`).replace(/\/$/, '');
const SHARED_SECRET = (process.env.API_SHARED_SECRET || '').trim();

const EXT_TO_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

// Render a real 480x270 illustrated desk scene PNG via sharp so live Claude Vision gets visible objects
const SAMPLE_DESK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">
  <rect width="480" height="270" fill="#1e293b"/>
  <rect x="0" y="230" width="480" height="40" fill="#6d4628"/>
  <rect x="20" y="210" width="135" height="20" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="2"/>
  <rect x="175" y="182" width="45" height="48" rx="6" fill="#f1f5f9"/>
  <rect x="175" y="196" width="45" height="14" fill="#0ea5e9"/>
  <rect x="240" y="140" width="96" height="22" rx="3" fill="#2563eb"/>
  <rect x="265" y="196" width="38" height="34" rx="8" fill="#16a34a"/>
  <rect x="355" y="96" width="95" height="18" rx="5" fill="#cbd5e1"/>
  <circle cx="402" cy="64" r="14" fill="#facc15"/>
</svg>`;

async function buildSampleDeskPngBase64() {
  const buf = await sharp(Buffer.from(SAMPLE_DESK_SVG)).png().toBuffer();
  return buf.toString('base64');
}

const DEFAULT_RULES = {
  gravity: 1650,
  jumpForce: 640,
  moveSpeed: 340,
  friction: 0.82,
  bounciness: 1.55,
  maxJumps: 2,
  playerScale: 1.0,
  timeScale: 1.0,
  floorIsLava: false,
  lowGravityFloat: false,
};

function authHeaders() {
  return SHARED_SECRET ? { 'X-API-Secret': SHARED_SECRET } : {};
}

async function isServerHealthy(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function startTempServer() {
  const hasKey = Boolean((process.env.ANTHROPIC_API_KEY || '').trim());
  const useMock = process.env.MOCK_APIS || (hasKey ? '0' : '1');
  const tsxBin = path.join(ROOT_DIR, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');

  console.log(
    `ℹ️  No server detected on ${BASE_URL} — starting temporary local server (PORT=${ENV_PORT}, MOCK_APIS=${useMock})…`,
  );

  const child = spawn(tsxBin, ['server/index.ts'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(ENV_PORT),
      MOCK_APIS: useMock,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Temporary server exited early (code ${child.exitCode}). Run "npm install" and try "npm run dev:server" to inspect.`,
      );
    }
    if (await isServerHealthy(BASE_URL)) {
      return child;
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  child.kill('SIGTERM');
  throw new Error(`Timed out waiting for temporary server at ${BASE_URL}.`);
}

async function postJson(endpoint, body) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (${res.status}) from ${endpoint}: ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${endpoint}: ${JSON.stringify(json)}`);
  }
  return json;
}

async function postSse(endpoint, body) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...authHeaders() },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${endpoint}: ${text.slice(0, 240)}`);
  }
  const events = text
    .split(/\n\n+/)
    .map((block) =>
      block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
        .trim(),
    )
    .filter(Boolean)
    .map((raw) => JSON.parse(raw));
  return events;
}

async function collectTestImages() {
  const sampleBase64 = await buildSampleDeskPngBase64();
  const items = [
    {
      name: 'built-in sample desk scene (dataURL)',
      sceneHint: 'Desk scene with keyboard, coffee mug, stacked books, cactus, lamp shelf, and golden trophy',
      image: `data:image/png;base64,${sampleBase64}`,
    },
    {
      name: 'built-in sample desk scene ({ mediaType, base64 })',
      sceneHint: 'Desk scene in structured base64 object format',
      image: {
        mediaType: 'image/png',
        base64: sampleBase64,
      },
    },
    {
      name: 'built-in truck doodle with vector strokes',
      sceneHint: 'Hand-drawn truck doodle',
      captureMode: 'doodle',
      strokes: [
        {
          id: 'road',
          color: '#22d3ee',
          width: 0.026,
          role: 'platform',
          points: [
            { x: 0.08, y: 0.84 },
            { x: 0.88, y: 0.84 },
          ],
        },
        {
          id: 'truck_body',
          color: '#22d3ee',
          width: 0.026,
          role: 'platform',
          points: [
            { x: 0.16, y: 0.68 },
            { x: 0.46, y: 0.68 },
            { x: 0.58, y: 0.42 },
            { x: 0.78, y: 0.42 },
          ],
        },
      ],
      image: `data:image/png;base64,${sampleBase64}`,
    },
  ];

  if (fs.existsSync(TEST_ASSETS_DIR)) {
    const entries = fs.readdirSync(TEST_ASSETS_DIR).sort();
    for (const file of entries) {
      const ext = path.extname(file).toLowerCase();
      const mediaType = EXT_TO_MIME[ext];
      if (!mediaType) continue;
      const fullPath = path.join(TEST_ASSETS_DIR, file);
      const base64 = fs.readFileSync(fullPath).toString('base64');
      items.push({
        name: `test-assets/${file}`,
        sceneHint: `Test asset image: ${file}`,
        image: { mediaType, base64 },
      });
    }
  }

  return items;
}

async function main() {
  console.log(`\n🚀 Snap & Play E2E API Check against ${BASE_URL}\n`);

  let tempServer = null;
  if (!(await isServerHealthy(BASE_URL))) {
    if (EXPLICIT_URL) {
      throw new Error(
        `Could not connect to ${BASE_URL}/api/health. Make sure the backend is running ("npm run dev:server") or omit the URL to auto-start a local server.`,
      );
    }
    tempServer = await startTempServer();
  }

  try {
    // 1. GET /api/health
    const healthRes = await fetch(`${BASE_URL}/api/health`);
    if (!healthRes.ok) {
      throw new Error(`GET /api/health failed with status ${healthRes.status}`);
    }
    const health = await healthRes.json();
    console.log('1) GET /api/health ->', JSON.stringify(health));

    // 2. POST /api/analyze-scene for built-in samples + any files in test-assets/
    const testImages = await collectTestImages();
    console.log(`\n2) POST /api/analyze-scene (${testImages.length} image(s)):`);

    let lastBlueprint = null;
    for (const item of testImages) {
      const bp = await postJson('/api/analyze-scene', {
        image: item.image,
        sceneHint: item.sceneHint,
        ...(item.strokes ? { strokes: item.strokes } : {}),
        ...(item.captureMode ? { captureMode: item.captureMode } : {}),
      });
      lastBlueprint = bp;
      const labels = bp.objects.map((o) => `${o.realLabel} (${o.gameRole})`).join(', ');
      const surfaceInfo = bp.surfaces?.length ? ` · ${bp.surfaces.length} surfaces` : '';
      const subjectInfo = bp.subject ? ` [${bp.subject}]` : '';
      console.log(
        `   ✓ ${item.name}: "${bp.themeName}"${subjectInfo} · ${bp.objects.length} objects${surfaceInfo} · ${bp.latencyMs}ms · model=${bp.model}`,
      );
      console.log(`     objects: ${labels}`);
    }

    // 3. POST /api/mutate-rules with filler + chained mutations
    const objects = (lastBlueprint?.objects || []).map((o) => ({
      id: o.id,
      realLabel: o.realLabel,
      gameRole: o.gameRole,
    }));
    const firstObjectLabel = objects[0]?.realLabel || 'Coffee Mug';

    const phrases = [
      { phrase: 'whoa nice', expectIgnored: true },
      { phrase: 'oh no haha', expectIgnored: true },
      { phrase: 'zero gravity!', expectIgnored: false },
      { phrase: 'floor is lava!', expectIgnored: false },
      { phrase: `turn the ${firstObjectLabel} into a laser turret!`, expectIgnored: false },
      { phrase: 'spawn a chaser!', expectIgnored: false },
      { phrase: 'neon rain and super speed!', expectIgnored: false },
      { phrase: 'reset rules', expectIgnored: false },
    ];

    console.log(`\n3) POST /api/mutate-rules (${phrases.length} phrases):`);
    let currentRules = { ...DEFAULT_RULES };

    for (const step of phrases) {
      const res = await postJson('/api/mutate-rules', {
        phrase: step.phrase,
        gameRules: currentRules,
        objects,
      });

      if (res.ignored !== step.expectIgnored) {
        throw new Error(
          `Unexpected ignored=${res.ignored} for "${step.phrase}" (expected ${step.expectIgnored})`,
        );
      }

      if (res.resetAll) {
        currentRules = { ...DEFAULT_RULES };
      } else if (res.rulesPatch) {
        currentRules = { ...currentRules, ...res.rulesPatch };
      }

      if (res.ignored) {
        console.log(`   ✓ "${step.phrase}" -> ignored=true (${res.latencyMs}ms)`);
      } else {
        console.log(
          `   ✓ "${step.phrase}" -> "${res.announcerLine}" (${res.latencyMs}ms) ${JSON.stringify({
            resetAll: res.resetAll,
            rulesPatch: res.rulesPatch,
            visualFX: res.visualFX,
            objectMutations: res.objectMutations,
            spawnEnemies: res.spawnEnemies,
          })}`,
        );
      }
    }

    // 4. POST /api/generate-game (SSE streaming — default Auto + custom 6-filter override)
    const sampleImage = testImages[0].image;
    const generateCases = [
      {
        label: 'Auto filters (car doodle hint)',
        sceneHint: 'A doodle of a car on a highway road',
        filters: {},
        expectedGenre: null,
      },
      {
        label: 'Custom 6 filters (Lane Racer + Synthwave + Full Brainrot)',
        sceneHint: 'Desk photo with soda can',
        filters: {
          genre: 'lane_racer',
          cameraView: 'pseudo_3d_lanes',
          graphicsStyle: 'your_doodle',
          colorGrading: 'synthwave',
          vibe: 'full_brainrot',
          difficulty: 'speedrun_ramp',
        },
        expectedGenre: 'lane_racer',
      },
    ];

    console.log(`\n4) POST /api/generate-game (${generateCases.length} SSE stream run(s)):`);
    let lastComplete = null;
    for (const tc of generateCases) {
      const events = await postSse('/api/generate-game', {
        image: sampleImage,
        sceneHint: tc.sceneHint,
        filters: tc.filters,
      });
      const conceptEvt = events.find((e) => e.type === 'concept');
      const completeEvt = events.find((e) => e.type === 'complete');
      const errorEvt = events.find((e) => e.type === 'error');
      if (errorEvt) {
        throw new Error(`POST /api/generate-game error event: ${JSON.stringify(errorEvt)}`);
      }
      if (!conceptEvt || !completeEvt) {
        throw new Error(`POST /api/generate-game missing concept or complete event (${events.map((e) => e.type).join(',')})`);
      }
      if (tc.expectedGenre && conceptEvt.concept.genre !== tc.expectedGenre) {
        throw new Error(
          `Expected genre=${tc.expectedGenre}, received ${conceptEvt.concept.genre}`,
        );
      }
      if (!completeEvt.html || !completeEvt.html.includes('snap:ready')) {
        throw new Error('Generated game HTML is missing snap:ready host protocol call');
      }
      lastComplete = completeEvt;
      console.log(
        `   ✓ ${tc.label}: "${conceptEvt.concept.title}" (${conceptEvt.concept.genre}, ${completeEvt.source}, ${completeEvt.html.length} chars, ${completeEvt.totalLatencyMs}ms)`,
      );
    }

    // 5. POST /api/repair-game (repair pass + forceTemplate fallback)
    console.log('\n5) POST /api/repair-game:');
    const repaired = await postJson('/api/repair-game', {
      html: lastComplete.html,
      error: 'Simulated ReferenceError: missingHero is not defined',
      concept: lastComplete.concept,
    });
    if (!repaired.html || !repaired.html.includes('snap:ready')) {
      throw new Error('POST /api/repair-game returned invalid HTML');
    }
    console.log(
      `   ✓ repair pass -> source=${repaired.source}, fallbackUsed=${repaired.fallbackUsed}, ${repaired.html.length} chars (${repaired.latencyMs}ms)`,
    );

    const templateFallback = await postJson('/api/repair-game', {
      html: lastComplete.html,
      error: 'Simulated timeout',
      concept: lastComplete.concept,
      forceTemplate: true,
    });
    if (!templateFallback.fallbackUsed || templateFallback.source !== 'template') {
      throw new Error('POST /api/repair-game forceTemplate did not return template fallback');
    }
    console.log(
      `   ✓ forceTemplate fallback -> templateId=${templateFallback.templateId}, ${templateFallback.html.length} chars (${templateFallback.latencyMs}ms)`,
    );

    console.log('\n✅ All E2E checks passed!\n');
  } finally {
    if (tempServer && tempServer.exitCode === null) {
      tempServer.kill('SIGTERM');
    }
  }
}

main().catch((err) => {
  console.error('\n❌ E2E failed:', err.message || err);
  process.exit(1);
});
