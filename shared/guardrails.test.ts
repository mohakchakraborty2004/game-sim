import { describe, expect, it } from 'vitest';
import {
  boxesOverlap,
  enforceLevelGuardrails,
  extractJsonFromText,
  sanitizeGameRules,
  sanitizeMutationResponse,
} from './guardrails';
import { DEFAULT_GAME_RULES } from './types';

describe('extractJsonFromText', () => {
  it('strips markdown fences and parses valid JSON', () => {
    const parsed = extractJsonFromText('```json\n{"ignored": true}\n```');
    expect(parsed).toEqual({ ignored: true });
  });

  it('extracts outermost JSON object from noisy output', () => {
    const parsed = extractJsonFromText('Here is the blueprint:\n{"themeName":"Desk"}\nEnjoy!');
    expect(parsed).toEqual({ themeName: 'Desk' });
  });

  it('throws on invalid text', () => {
    expect(() => extractJsonFromText('no json here')).toThrow();
  });
});

describe('enforceLevelGuardrails', () => {
  it('guarantees at least 5 interactive objects, non-overlapping hitboxes, valid spawn and reachable goal', () => {
    // Deliberately sparse and overlapping raw Claude Vision output
    const raw = {
      themeName: 'Broken Test',
      objects: [
        { id: 'a', realLabel: 'Mug', gameRole: 'trampoline', x: 0.4, y: 0.5, w: 0.2, h: 0.2 },
        { id: 'b', realLabel: 'Book', gameRole: 'platform', x: 0.41, y: 0.51, w: 0.2, h: 0.2 },
      ],
      spawn: { x: 0.5, y: 0.5 },
      goal: { x: 0.51, y: 0.51, label: 'Star' },
    };

    const blueprint = enforceLevelGuardrails(raw, 420, 'claude', 'claude-sonnet-5-5');
    expect(blueprint.objects.length).toBeGreaterThanOrEqual(5);
    expect(blueprint.latencyMs).toBe(420);

    // Verify all coordinates are normalized [0, 1]
    for (const obj of blueprint.objects) {
      expect(obj.x).toBeGreaterThanOrEqual(0);
      expect(obj.y).toBeGreaterThanOrEqual(0);
      expect(obj.x + obj.w).toBeLessThanOrEqual(1);
      expect(obj.y + obj.h).toBeLessThanOrEqual(1);
    }

    // Verify no two objects overlap
    for (let i = 0; i < blueprint.objects.length; i++) {
      for (let j = i + 1; j < blueprint.objects.length; j++) {
        expect(boxesOverlap(blueprint.objects[i], blueprint.objects[j], 0)).toBe(false);
      }
    }

    // Verify spawn and goal are sufficiently separated
    const dist = Math.hypot(
      blueprint.goal.x - blueprint.spawn.x,
      blueprint.goal.y - blueprint.spawn.y,
    );
    expect(dist).toBeGreaterThanOrEqual(0.25);
  });
});

describe('sanitizeMutationResponse', () => {
  it('respects ignored filler responses', () => {
    const res = sanitizeMutationResponse({ ignored: true }, 95, 'claude-haiku-5-5');
    expect(res).toEqual({
      ignored: true,
      latencyMs: 95,
      model: 'claude-haiku-5-5',
      source: 'claude',
    });
  });

  it('clamps extreme physics numbers to safe playable ranges', () => {
    const res = sanitizeMutationResponse(
      {
        ignored: false,
        rulesPatch: {
          gravity: 999999,
          jumpForce: -500,
          moveSpeed: 99999,
          maxJumps: 99,
          playerScale: 20,
          timeScale: 0.001,
        },
        spawnEnemies: [{ type: 'chaser', speed: 9999, count: 500 }],
        announcerLine: 'CHAOS!',
      },
      128,
      'claude-haiku-5-5',
    );

    expect(res.ignored).toBe(false);
    expect(res.rulesPatch?.gravity).toBe(3400);
    expect(res.rulesPatch?.jumpForce).toBe(280);
    expect(res.rulesPatch?.moveSpeed).toBe(820);
    expect(res.rulesPatch?.maxJumps).toBe(8);
    expect(res.rulesPatch?.playerScale).toBe(2.2);
    expect(res.rulesPatch?.timeScale).toBe(0.25);
    expect(res.spawnEnemies?.[0]).toEqual({ type: 'chaser', speed: 420, count: 5 });
  });

  it('maps gravity: 0 to low-gravity float mode safely', () => {
    const res = sanitizeMutationResponse(
      {
        ignored: false,
        rulesPatch: { gravity: 0 },
        announcerLine: 'ZERO GRAVITY!',
      },
      110,
    );
    expect(res.rulesPatch?.gravity).toBe(110);
    expect(res.rulesPatch?.lowGravityFloat).toBe(true);
  });

  it('safely degrades malformed or non-object LLM payloads into ignored: true', () => {
    for (const malformed of [null, undefined, 'string', 42, [], { unexpected: 'shape' }, { rulesPatch: { gravity: NaN } }]) {
      const res = sanitizeMutationResponse(malformed, 80, 'claude-haiku-5-5');
      expect(res.ignored).toBe(true);
    }
  });
});

describe('sanitizeGameRules', () => {
  it('replaces NaN and Infinity with defaults and clamps out-of-range numbers', () => {
    const cleaned = sanitizeGameRules({
      gravity: Number.NaN,
      jumpForce: Number.POSITIVE_INFINITY,
      moveSpeed: Number.NEGATIVE_INFINITY,
      friction: 50,
      bounciness: -10,
      maxJumps: 999,
      playerScale: 0.01,
      timeScale: 99,
      floorIsLava: 'yes',
      lowGravityFloat: true,
    });

    expect(cleaned).toEqual({
      gravity: DEFAULT_GAME_RULES.gravity,
      jumpForce: DEFAULT_GAME_RULES.jumpForce,
      moveSpeed: DEFAULT_GAME_RULES.moveSpeed,
      friction: 0.99,
      bounciness: 1.0,
      maxJumps: 8,
      playerScale: 0.45,
      timeScale: 2.2,
      floorIsLava: DEFAULT_GAME_RULES.floorIsLava,
      lowGravityFloat: true,
    });
  });
});
