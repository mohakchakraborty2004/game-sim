import { describe, expect, it, vi } from 'vitest';
import { PlatformerEngine } from '../src/core/engine';
import {
  applyObjectMutations,
  applyRulesPatch,
  formatActiveRuleBadges,
} from '../src/core/rules';
import {
  DEFAULT_GAME_RULES,
  RULE_BOUNDS,
  type EngineInput,
  type EngineSoundEvent,
  type LevelBlueprint,
} from '../src/core/types';
import { VoiceTranscriptCoordinator } from '../src/core/voiceLogic';
import { SAMPLE_SCENES } from '../src/data/sampleScenes';
import { analyzeScene, fetchHealth, mutateRules } from '../src/services/api';
import { rasterizeDoodleToPngDataUrl } from '../src/utils/pngCanvas';

const IDLE: EngineInput = {
  left: false,
  right: false,
  jumpPressed: false,
  jumpHeld: false,
};

function makeTestBlueprint(): LevelBlueprint {
  return {
    themeName: 'Midnight Studio Desk',
    palette: {
      accent: '#22d3ee',
      glow: '#c084fc',
      backgroundTint: 'rgba(8, 12, 28, 0.42)',
    },
    spawn: { x: 0.14, y: 0.65 },
    goal: { x: 0.85, y: 0.25, label: 'Golden Trophy' },
    latencyMs: 120,
    objects: [
      {
        id: 'obj_books',
        realLabel: 'Book Stack',
        gameRole: 'platform',
        gameTagline: 'Launch Pad',
        x: 0.05,
        y: 0.72,
        w: 0.2,
        h: 0.06,
        color: '#22d3ee',
      },
      {
        id: 'obj_mug',
        realLabel: 'Coffee Mug',
        gameRole: 'trampoline',
        gameTagline: 'Espresso Spring',
        x: 0.32,
        y: 0.72,
        w: 0.12,
        h: 0.08,
        color: '#a855f7',
        bouncyMultiplier: 1.75,
      },
      {
        id: 'obj_gem',
        realLabel: 'Sticky Note',
        gameRole: 'collectible',
        gameTagline: 'Bonus Gem',
        x: 0.18,
        y: 0.64,
        w: 0.05,
        h: 0.06,
        color: '#fbbf24',
      },
      {
        id: 'obj_portal_a',
        realLabel: 'Lamp Base',
        gameRole: 'portal',
        gameTagline: 'Warp In',
        x: 0.52,
        y: 0.65,
        w: 0.06,
        h: 0.08,
        color: '#38bdf8',
      },
      {
        id: 'obj_portal_b',
        realLabel: 'Top Shelf',
        gameRole: 'portal',
        gameTagline: 'Warp Out',
        x: 0.78,
        y: 0.26,
        w: 0.06,
        h: 0.08,
        color: '#38bdf8',
      },
    ],
  };
}

describe('Platform-independent Rules & Mutation Applier', () => {
  it('applies and clamps absolute pixel-space rules patches without silent rescaling', () => {
    const lowGrav = applyRulesPatch(DEFAULT_GAME_RULES, {
      gravity: 240,
      floorIsLava: true,
      maxJumps: 4,
    });
    expect(lowGrav.gravity).toBe(240);
    expect(lowGrav.floorIsLava).toBe(true);
    expect(lowGrav.maxJumps).toBe(4);

    // Out-of-range low and high values clamp strictly to RULE_BOUNDS (no silent multiplier rescaling)
    const clamped = applyRulesPatch(DEFAULT_GAME_RULES, {
      gravity: 3,
      jumpForce: 99999,
      maxJumps: 99,
      timeScale: 0.01,
    });
    expect(clamped.gravity).toBe(RULE_BOUNDS.gravity.min);
    expect(clamped.jumpForce).toBe(RULE_BOUNDS.jumpForce.max);
    expect(clamped.maxJumps).toBe(RULE_BOUNDS.maxJumps.max);
    expect(clamped.timeScale).toBe(RULE_BOUNDS.timeScale.min);

    const badges = formatActiveRuleBadges(lowGrav);
    expect(badges).toContain('Floor is Lava');
    expect(badges).toContain('4 Jumps');
  });

  it('mutates objects by id, realLabel, target, or "all"', () => {
    const engine = new PlatformerEngine(makeTestBlueprint(), { rng: () => 0.5 });
    const objs = engine.getSnapshot().objects;

    const mutatedMug = applyObjectMutations(objs, [
      { realLabel: 'Coffee Mug', gameRole: 'hazard', shootsLasers: true },
    ]);
    expect(mutatedMug).toHaveLength(1);
    expect(mutatedMug[0].id).toBe('obj_mug');
    expect(mutatedMug[0].gameRole).toBe('hazard');
    expect(mutatedMug[0].shootsLasers).toBe(true);

    const mutatedAll = applyObjectMutations(objs, [
      { target: 'all', bouncyMultiplier: 2.5 },
    ]);
    expect(mutatedAll.length).toBe(objs.length);
    expect(objs.every((o) => o.bouncyMultiplier === 2.5)).toBe(true);
  });
});

describe('Platform-independent PlatformerEngine', () => {
  it('supports landing, squash-and-stretch, coyote time, and jump buffering', () => {
    const sounds: EngineSoundEvent[] = [];
    const engine = new PlatformerEngine(makeTestBlueprint(), {
      onSound: (s) => sounds.push(s),
      rng: () => 0.5,
    });

    // Fall onto Book Stack platform
    for (let i = 0; i < 30; i++) {
      engine.step(1 / 60, IDLE);
    }
    expect(engine.getSnapshot().player.grounded).toBe(true);

    // Walk right off the ledge until no longer grounded, then jump within coyote window
    let walkedOff = false;
    for (let i = 0; i < 80; i++) {
      engine.step(1 / 60, { left: false, right: true, jumpPressed: false, jumpHeld: false });
      if (!engine.getSnapshot().player.grounded) {
        walkedOff = true;
        break;
      }
    }
    expect(walkedOff).toBe(true);

    // Coyote jump right after leaving ledge
    engine.step(1 / 60, { left: false, right: true, jumpPressed: true, jumpHeld: true });
    const afterJump = engine.getSnapshot().player;
    expect(afterJump.vy).toBeLessThan(-400);
    expect(afterJump.scaleY).toBeGreaterThan(1.1);
    expect(sounds).toContain('jump');
  });

  it('hot-applies chained mutations, ignores filler, spawns enemies, and supports resetAll', () => {
    const sounds: EngineSoundEvent[] = [];
    const engine = new PlatformerEngine(makeTestBlueprint(), {
      onSound: (s) => sounds.push(s),
      rng: () => 0.4,
    });

    // Filler ignored
    const appliedFiller = engine.applyMutation({ ignored: true, latencyMs: 42 });
    expect(appliedFiller).toBe(false);

    // Chained mutation 1: Moon gravity + floor is lava
    const applied1 = engine.applyMutation({
      ignored: false,
      rulesPatch: { gravity: 320, floorIsLava: true, maxJumps: 4 },
      announcerLine: 'Lunar lava!',
      latencyMs: 95,
    });
    expect(applied1).toBe(true);
    expect(engine.getRules().gravity).toBe(320);
    expect(engine.getRules().floorIsLava).toBe(true);
    expect(engine.getRules().maxJumps).toBe(4);

    // Chained mutation 2: Object mutation + spawn chasers
    const applied2 = engine.applyMutation({
      ignored: false,
      objectMutations: [{ id: 'obj_books', gameRole: 'trampoline', bouncyMultiplier: 2.2 }],
      spawnEnemies: [{ type: 'chaser', speed: 180, count: 2 }],
      announcerLine: 'Books bouncy + 2 chasers!',
      latencyMs: 110,
    });
    expect(applied2).toBe(true);
    expect(engine.getSnapshot().enemies).toHaveLength(2);
    expect(
      engine.getSnapshot().objects.find((o) => o.id === 'obj_books')?.gameRole
    ).toBe('trampoline');

    // Step simulation with enemies active
    for (let i = 0; i < 15; i++) {
      engine.step(1 / 60, IDLE);
    }
    expect(sounds).toContain('mutate');

    // Reset all restores defaults and clears enemies
    engine.applyMutation({ ignored: false, resetAll: true, latencyMs: 60 });
    expect(engine.getRules()).toEqual(DEFAULT_GAME_RULES);
    expect(engine.getSnapshot().enemies).toHaveLength(0);
    expect(
      engine.getSnapshot().objects.find((o) => o.id === 'obj_books')?.gameRole
    ).toBe('platform');
  });

  it('collects collectibles and triggers floorIsLava respawn', () => {
    const engine = new PlatformerEngine(makeTestBlueprint(), { rng: () => 0.5 });

    // Move right across the collectible on the Book Stack
    for (let i = 0; i < 40; i++) {
      engine.step(1 / 60, { left: false, right: true, jumpPressed: false, jumpHeld: false });
    }
    expect(engine.getStats().collected).toBe(1);

    // Enable floor is lava and walk off to floor
    engine.applyMutation({
      ignored: false,
      rulesPatch: { floorIsLava: true },
      latencyMs: 30,
    });
    for (let i = 0; i < 90; i++) {
      engine.step(1 / 60, { left: false, right: true, jumpPressed: false, jumpHeld: false });
      if (engine.getStats().deaths > 0) break;
    }
    expect(engine.getStats().deaths).toBeGreaterThanOrEqual(1);
  });
});

describe('VoiceTranscriptCoordinator (debounce + isFinal + dedupe)', () => {
  it('fires on >=2-word stable interim after 550ms and deduplicates following isFinal', () => {
    vi.useFakeTimers();
    let nowMs = 1000;
    const dispatched: string[] = [];

    const coord = new VoiceTranscriptCoordinator({
      debounceMs: 550,
      dedupeWindowMs: 4500,
      now: () => nowMs,
      onDispatch: (p) => dispatched.push(p),
    });

    // Single-word interim should NOT fire on debounce
    coord.handleResult('moon', false);
    vi.advanceTimersByTime(600);
    expect(dispatched).toEqual([]);

    // >=2-word stable interim fires after 550ms
    coord.handleResult('moon gravity', false);
    vi.advanceTimersByTime(549);
    expect(dispatched).toEqual([]);
    nowMs += 550;
    vi.advanceTimersByTime(1);
    expect(dispatched).toEqual(['moon gravity']);

    // Duplicate isFinal right after should be suppressed
    nowMs += 200;
    coord.handleResult('Moon gravity!', true);
    expect(dispatched).toEqual(['moon gravity']);

    // Longer superset final phrase extending an interim fire should NOT be dropped
    nowMs += 250;
    coord.handleResult('moon gravity and floor is lava', true);
    expect(dispatched).toEqual(['moon gravity', 'moon gravity and floor is lava']);

    // Distinct new phrase fires immediately on isFinal
    nowMs += 300;
    coord.handleResult('spawn chasers', true);
    expect(dispatched).toEqual([
      'moon gravity',
      'moon gravity and floor is lava',
      'spawn chasers',
    ]);

    vi.useRealTimers();
  });
});

function base64FirstBytesHex(dataUrl: string, count: number): string {
  const b64 = dataUrl.slice('data:image/png;base64,'.length);
  const bin = atob(b64);
  let hex = '';
  for (let i = 0; i < Math.min(count, bin.length); i++) {
    hex += bin.charCodeAt(i).toString(16).padStart(2, '0');
  }
  return hex;
}

describe('Pure-TS PNG Sample Scenes & Doodle Rasterizer', () => {
  it('generates valid PNG data URLs for both built-in samples and doodle strokes', () => {
    expect(SAMPLE_SCENES).toHaveLength(2);

    for (const scene of SAMPLE_SCENES) {
      const url = scene.getDataUrl();
      expect(url.startsWith('data:image/png;base64,')).toBe(true);
      // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
      expect(base64FirstBytesHex(url, 8)).toBe('89504e470d0a1a0a');
    }

    const doodleUrl = rasterizeDoodleToPngDataUrl(
      [
        {
          color: '#22d3ee',
          width: 10,
          points: [
            { x: 20, y: 150 },
            { x: 180, y: 150 },
          ],
        },
      ],
      320,
      200
    );
    expect(doodleUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(base64FirstBytesHex(doodleUrl, 8)).toBe('89504e470d0a1a0a');
  });
});

describe('Shared API Client Contract', () => {
  it('sends expected request shapes to /api/health, /api/analyze-scene, and /api/mutate-rules', async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });

      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ status: 'ok', mockApis: true }), { status: 200 });
      }
      if (url.endsWith('/api/analyze-scene')) {
        return new Response(JSON.stringify(makeTestBlueprint()), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          ignored: false,
          rulesPatch: { gravity: 320 },
          announcerLine: 'Moon gravity!',
          latencyMs: 88,
        }),
        { status: 200 }
      );
    });

    vi.stubGlobal('fetch', mockFetch);
    try {
      const health = await fetchHealth('http://localhost:8787');
      expect(health.mockApis).toBe(true);

      const sampleUrl = SAMPLE_SCENES[0].getDataUrl();
      const bp = await analyzeScene(sampleUrl, {
        baseUrl: 'http://localhost:8787',
        sceneHint: 'desk',
      });
      expect(bp.themeName).toBe('Midnight Studio Desk');
      expect(calls[1].body).toEqual({ image: sampleUrl, sceneHint: 'desk' });

      const mut = await mutateRules(
        {
          phrase: 'moon gravity',
          gameRules: DEFAULT_GAME_RULES,
          objects: [{ id: 'obj_mug', realLabel: 'Coffee Mug', gameRole: 'trampoline' }],
        },
        { baseUrl: 'http://localhost:8787' }
      );
      expect(mut.ignored).toBe(false);
      expect(mut.latencyMs).toBe(88);
      expect(calls[2].url).toBe('http://localhost:8787/api/mutate-rules');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
