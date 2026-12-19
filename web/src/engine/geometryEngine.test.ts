import { describe, expect, it } from 'vitest';
import type { LevelBlueprint } from '../../../shared/types';
import { enforceLevelGuardrails } from '../../../shared/guardrails';
import { SnapPlayEngine, type InputState } from './gameEngine';
import { ArcadeSoundEngine } from './sound';
import { extractContoursFromRgba } from './imageContours';

const IDLE_INPUT: InputState = {
  left: false,
  right: false,
  jumpHeld: false,
  jumpPressed: false,
};

function createSilentSound(): ArcadeSoundEngine {
  const s = new ArcadeSoundEngine();
  s.setMuted(true);
  return s;
}

describe('SnapPlayEngine stroke & slope collision physics', () => {
  it('lets the player stand on a drawn stroke, run up a sloped windshield, and stand on a truck roof', () => {
    const bp: LevelBlueprint = enforceLevelGuardrails(
      {
        subject: 'a truck',
        themeName: 'Truck Climb',
        spawn: { x: 0.16, y: 0.64 },
        goal: { x: 0.78, y: 0.38, label: 'Cab Roof' },
        objects: [],
      },
      10,
      'mock',
      undefined,
      {
        captureMode: 'doodle',
        strokes: [
          {
            id: 'truck_profile',
            color: '#22d3ee',
            width: 0.026,
            role: 'platform',
            points: [
              { x: 0.1, y: 0.72 }, // flat hood
              { x: 0.35, y: 0.72 },
              { x: 0.58, y: 0.48 }, // sloped windshield going up-right
              { x: 0.85, y: 0.48 }, // flat cab roof
            ],
          },
        ],
      },
    );

    const engine = new SnapPlayEngine(bp, createSilentSound(), 960, 540);

    // 1. Drop onto the flat hood stroke
    for (let i = 0; i < 45; i++) {
      engine.step(1 / 60, IDLE_INPUT);
    }
    expect(engine.player.grounded).toBe(true);
    const hoodY = engine.player.y;
    expect(hoodY).toBeLessThan(0.72 * 540);

    // 2. Run right continuously up the sloped windshield until reaching the middle of the cab roof
    const runRight: InputState = { left: false, right: true, jumpHeld: false, jumpPressed: false };
    let climbedHigher = false;
    for (let i = 0; i < 150 && engine.player.x < 0.72 * 960; i++) {
      engine.step(1 / 60, runRight);
      if (engine.player.grounded && engine.player.y < hoodY - 80) {
        climbedHigher = true;
      }
    }
    // Settle on the cab roof
    for (let i = 0; i < 10; i++) engine.step(1 / 60, IDLE_INPUT);

    expect(climbedHigher).toBe(true);
    expect(engine.player.x).toBeGreaterThan(0.58 * 960);
    expect(engine.player.y).toBeLessThan(0.49 * 540);
    expect(engine.player.grounded).toBe(true);
  });

  it('allows jumping UP through a drawn overhead stroke and landing cleanly on top of it', () => {
    const bp: LevelBlueprint = enforceLevelGuardrails(
      {
        subject: 'two-tier drawing',
        themeName: 'Upper Roof Test',
        spawn: { x: 0.4, y: 0.74 },
        goal: { x: 0.4, y: 0.52, label: 'Roof' },
        objects: [],
      },
      10,
      'mock',
      undefined,
      {
        captureMode: 'doodle',
        strokes: [
          {
            id: 'floor_stroke',
            color: '#22d3ee',
            width: 0.024,
            role: 'platform',
            points: [
              { x: 0.15, y: 0.82 },
              { x: 0.75, y: 0.82 },
            ],
          },
          {
            id: 'upper_stroke',
            color: '#22d3ee',
            width: 0.024,
            role: 'platform',
            points: [
              { x: 0.2, y: 0.65 },
              { x: 0.7, y: 0.65 },
            ],
          },
        ],
      },
    );

    const engine = new SnapPlayEngine(bp, createSilentSound(), 960, 540);
    // Land on bottom stroke first
    for (let i = 0; i < 40; i++) engine.step(1 / 60, IDLE_INPUT);
    expect(engine.player.grounded).toBe(true);
    const lowerY = engine.player.y;

    // Jump straight up through upper_stroke and settle on top of it
    engine.step(1 / 60, { left: false, right: false, jumpHeld: true, jumpPressed: true });
    for (let i = 0; i < 60; i++) {
      engine.step(1 / 60, { left: false, right: false, jumpHeld: i < 20, jumpPressed: false });
    }

    expect(engine.player.grounded).toBe(true);
    expect(engine.player.y).toBeLessThan(lowerY - 60);
    expect(engine.player.y).toBeLessThan(0.65 * 540);
  });

  it('bounces player on trampoline strokes and respawns on hazard strokes', () => {
    const bp: LevelBlueprint = enforceLevelGuardrails(
      {
        subject: 'spring and spike doodle',
        themeName: 'Bounce & Spike',
        spawn: { x: 0.25, y: 0.65 },
        goal: { x: 0.85, y: 0.3, label: 'Flag' },
        objects: [],
      },
      10,
      'mock',
      undefined,
      {
        captureMode: 'doodle',
        strokes: [
          {
            id: 'spring_stroke',
            color: '#34d399',
            width: 0.024,
            role: 'trampoline',
            points: [
              { x: 0.15, y: 0.78 },
              { x: 0.35, y: 0.78 },
            ],
          },
          {
            id: 'hazard_stroke',
            color: '#fb7185',
            width: 0.024,
            role: 'hazard',
            points: [
              { x: 0.55, y: 0.78 },
              { x: 0.75, y: 0.78 },
            ],
          },
        ],
      },
    );

    const engine = new SnapPlayEngine(bp, createSilentSound(), 960, 540);
    let bouncedUpward = false;
    for (let i = 0; i < 50; i++) {
      engine.step(1 / 60, IDLE_INPUT);
      if (engine.player.vy < -750) {
        bouncedUpward = true;
      }
    }
    expect(bouncedUpward).toBe(true);

    // Move player directly onto hazard stroke after invulnerability expires
    engine.player.invulnTimer = 0;
    engine.player.x = 0.65 * 960;
    engine.player.y = 0.78 * 540;
    engine.step(1 / 60, IDLE_INPUT);
    expect(engine.deaths).toBe(1);
  });
});

describe('client-side photo edge/contour extraction (imageContours)', () => {
  it('extracts walkable surfaces from a synthetic photo of a coke can on a desk', () => {
    const W = 160;
    const H = 90;
    const rgba = new Uint8ClampedArray(W * H * 4);

    // Paint dark room background (RGB 20, 24, 34)
    for (let i = 0; i < W * H; i++) {
      rgba[i * 4] = 20;
      rgba[i * 4 + 1] = 24;
      rgba[i * 4 + 2] = 34;
      rgba[i * 4 + 3] = 255;
    }

    const fillRect = (x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) => {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * W + x) * 4;
          rgba[idx] = r;
          rgba[idx + 1] = g;
          rgba[idx + 2] = b;
        }
      }
    };

    // Bright wooden desk across bottom (y = 70..89 => normalized y ≈ 0.78)
    fillRect(0, 70, W, H, 165, 118, 76);

    // Bright red/silver coke can sitting on the desk (x = 64..92, y = 38..70 => top at y ≈ 0.42)
    fillRect(64, 38, 92, 70, 225, 45, 45);
    fillRect(64, 38, 92, 42, 235, 240, 245); // silver top rim

    const contours = extractContoursFromRgba(rgba, W, H);
    expect(contours.length).toBeGreaterThanOrEqual(2);
    expect(contours.every((c) => c.source === 'contour' && c.kind === 'solid')).toBe(true);

    // Should detect the top edge of the coke can around y ≈ 0.42, x ∈ [0.38..0.60]
    const canTopEdge = contours.find(
      (c) =>
        Math.min(c.y1, c.y2) > 0.35 &&
        Math.max(c.y1, c.y2) < 0.5 &&
        Math.min(c.x1, c.x2) < 0.5 &&
        Math.max(c.x1, c.x2) > 0.5,
    );
    expect(canTopEdge).toBeDefined();

    // Should detect the desk edge around y ≈ 0.78
    const deskEdge = contours.find(
      (c) => Math.min(c.y1, c.y2) > 0.72 && Math.max(c.y1, c.y2) < 0.84,
    );
    expect(deskEdge).toBeDefined();

    // Verify player can actually stand on the extracted coke can top surface in the engine!
    const photoBp: LevelBlueprint = {
      themeName: 'Coke Can Desk',
      subject: 'a coke can on a desk',
      palette: { accent: '#22d3ee', glow: '#a855f7', backgroundTint: 'rgba(10,14,30,0.4)' },
      spawn: { x: 0.49, y: 0.34 },
      goal: { x: 0.82, y: 0.65, label: 'Desk Goal' },
      objects: [],
      surfaces: contours,
      geometryMode: 'photo',
      latencyMs: 12,
      source: 'mock',
    };
    const engine = new SnapPlayEngine(photoBp, createSilentSound(), 960, 540);
    for (let i = 0; i < 45; i++) engine.step(1 / 60, IDLE_INPUT);
    expect(engine.player.grounded).toBe(true);
    // Player should be standing on the coke can top (around y ≈ 0.42 * 540 = 227), NOT fallen to the floor!
    expect(engine.player.y).toBeLessThan(0.45 * 540);
  });
});
