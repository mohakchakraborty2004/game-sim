#!/usr/bin/env node
/**
 * End-to-end API verification script for Snap & Play shared backend.
 *
 * Usage:
 *   node scripts/e2e.mjs [API_BASE_URL]
 *   API_BASE_URL=http://localhost:8787 node scripts/e2e.mjs
 *
 * Tests:
 *   1. GET /api/health
 *   2. POST /api/analyze-scene with built-in sample scene PNG + any images found in test-assets/
 *      (testing both data URL and { mediaType, base64 } request formats)
 *   3. POST /api/mutate-rules with filler ("whoa nice") and a sequence of chained mutations
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const TEST_ASSETS_DIR = path.join(ROOT_DIR, 'test-assets');
const BASE_URL = (process.argv[2] || process.env.API_BASE_URL || 'http://localhost:8787').replace(
  /\/$/,
  '',
);

const EXT_TO_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

// Built-in tiny valid 1x1 PNG sample payload so the script works even if test-assets/ is empty
const BUILTIN_SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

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

async function postJson(endpoint, body) {
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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

function collectTestImages() {
  const items = [
    {
      name: 'built-in sample scene (dataURL)',
      sceneHint: 'Messy desk sample scene with keyboard, coffee mug, books, cactus, and desk lamp',
      image: `data:image/png;base64,${BUILTIN_SAMPLE_PNG_BASE64}`,
    },
    {
      name: 'built-in sample doodle ({ mediaType, base64 })',
      sceneHint: 'Hand-drawn doodle platformer level',
      image: {
        mediaType: 'image/png',
        base64: BUILTIN_SAMPLE_PNG_BASE64,
      },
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

  // 1. GET /api/health
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  if (!healthRes.ok) {
    throw new Error(`GET /api/health failed with status ${healthRes.status}`);
  }
  const health = await healthRes.json();
  console.log('1) GET /api/health ->', JSON.stringify(health));

  // 2. POST /api/analyze-scene for built-in samples + any files in test-assets/
  const testImages = collectTestImages();
  console.log(`\n2) POST /api/analyze-scene (${testImages.length} image(s)):`);

  let lastBlueprint = null;
  for (const item of testImages) {
    const bp = await postJson('/api/analyze-scene', {
      image: item.image,
      sceneHint: item.sceneHint,
    });
    lastBlueprint = bp;
    const labels = bp.objects.map((o) => `${o.realLabel} (${o.gameRole})`).join(', ');
    console.log(
      `   ✓ ${item.name}: "${bp.themeName}" · ${bp.objects.length} objects · ${bp.latencyMs}ms · model=${bp.model}`,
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

  console.log('\n✅ All E2E checks passed!\n');
}

main().catch((err) => {
  console.error('\n❌ E2E failed:', err.message || err);
  process.exit(1);
});
