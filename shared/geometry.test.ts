import { describe, expect, it } from 'vitest';
import type { DoodleStroke, LevelObject, SurfaceSegment } from './types';
import {
  canJumpBetween,
  describeStrokesForVisionPrompt,
  ensureReachableSurfaces,
  isGoalReachable,
  simplifyPolyline,
  strokesToSurfaces,
} from './geometry';
import { applyPhotoContoursAndReachability, enforceLevelGuardrails } from './guardrails';

function makeTruckStrokes(): DoodleStroke[] {
  return [
    // Ground road line
    {
      id: 'road',
      color: '#22d3ee',
      width: 0.026,
      role: 'platform',
      points: [
        { x: 0.08, y: 0.84 },
        { x: 0.45, y: 0.84 },
        { x: 0.9, y: 0.84 },
      ],
    },
    // Truck bed + sloped hood + windshield + cab roof
    {
      id: 'truck_body',
      color: '#22d3ee',
      width: 0.026,
      role: 'platform',
      points: [
        { x: 0.16, y: 0.68 },
        { x: 0.44, y: 0.68 },
        { x: 0.56, y: 0.44 }, // sloped windshield
        { x: 0.78, y: 0.44 }, // cab roof (highest point)
        { x: 0.82, y: 0.68 },
      ],
    },
    // Front wheel arch (green trampoline brush)
    {
      id: 'front_wheel',
      color: '#34d399',
      width: 0.022,
      role: 'trampoline',
      points: [
        { x: 0.24, y: 0.8 },
        { x: 0.28, y: 0.74 },
        { x: 0.34, y: 0.74 },
        { x: 0.38, y: 0.8 },
        { x: 0.34, y: 0.84 },
        { x: 0.28, y: 0.84 },
        { x: 0.24, y: 0.8 },
      ],
    },
    // Rear exhaust hazard stroke
    {
      id: 'rear_exhaust',
      color: '#fb7185',
      width: 0.02,
      role: 'hazard',
      points: [
        { x: 0.84, y: 0.78 },
        { x: 0.9, y: 0.78 },
      ],
    },
  ];
}

describe('stroke-to-collider conversion (shared/geometry)', () => {
  it('simplifies noisy polylines while preserving endpoints and bends', () => {
    const line = [
      { x: 0.1, y: 0.5 },
      { x: 0.2, y: 0.501 },
      { x: 0.3, y: 0.5 },
      { x: 0.5, y: 0.3 }, // sharp bend
      { x: 0.7, y: 0.301 },
      { x: 0.9, y: 0.3 },
    ];
    const simplified = simplifyPolyline(line, 0.008);
    expect(simplified.length).toBe(4);
    expect(simplified[0]).toEqual({ x: 0.1, y: 0.5 });
    expect(simplified[1]).toEqual({ x: 0.3, y: 0.5 });
    expect(simplified[2]).toEqual({ x: 0.5, y: 0.3 });
    expect(simplified[3]).toEqual({ x: 0.9, y: 0.3 });
  });

  it('converts truck doodle strokes into solid, trampoline, and hazard SurfaceSegments', () => {
    const strokes = makeTruckStrokes();
    const surfaces = strokesToSurfaces(strokes);

    expect(surfaces.length).toBeGreaterThanOrEqual(6);
    expect(surfaces.some((s) => s.strokeId === 'road' && s.kind === 'solid')).toBe(true);
    expect(surfaces.some((s) => s.strokeId === 'truck_body' && s.kind === 'solid')).toBe(true);
    expect(surfaces.some((s) => s.strokeId === 'front_wheel' && s.kind === 'trampoline')).toBe(true);
    expect(surfaces.some((s) => s.strokeId === 'rear_exhaust' && s.kind === 'hazard')).toBe(true);

    // Confirm sloped windshield segment preserved
    const windshield = surfaces.find(
      (s) => s.strokeId === 'truck_body' && Math.abs(s.y2 - s.y1) > 0.1 && Math.abs(s.x2 - s.x1) > 0.05,
    );
    expect(windshield).toBeDefined();
  });

  it('converts a single-point tap stroke into a small standable horizontal pad', () => {
    const dotStroke: DoodleStroke = {
      id: 'dot_1',
      color: '#22d3ee',
      width: 0.026,
      role: 'platform',
      points: [{ x: 0.4, y: 0.6 }],
    };
    const surfaces = strokesToSurfaces([dotStroke]);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].x2 - surfaces[0].x1).toBeGreaterThan(0.02);
    expect(surfaces[0].y1).toBeCloseTo(0.6, 3);
    expect(surfaces[0].kind).toBe('solid');
  });

  it('summarizes stroke bounds, leftmost/highest points, and closed loops for Claude Vision', () => {
    const summary = describeStrokesForVisionPrompt(makeTruckStrokes());
    expect(summary).toContain('4 strokes');
    expect(summary).toContain('closed-loop');
    expect(summary).toContain('leftmost walkable point');
    expect(summary).toContain('highest point');
  });
});

describe('jump-arc reachability & helper fallback', () => {
  it('distinguishes comfortably jumpable arcs from impossible gaps', () => {
    // Easy jump slightly up and right
    expect(canJumpBetween({ x: 0.2, y: 0.7 }, { x: 0.38, y: 0.52 })).toBe(true);
    // Impossible vertical climb straight to ceiling
    expect(canJumpBetween({ x: 0.2, y: 0.9 }, { x: 0.2, y: 0.12 })).toBe(false);
    // Impossible horizontal chasm across entire screen
    expect(canJumpBetween({ x: 0.05, y: 0.5 }, { x: 0.92, y: 0.5 })).toBe(false);
    // Trampoline gives bigger vertical reach
    expect(canJumpBetween({ x: 0.2, y: 0.85 }, { x: 0.3, y: 0.4 }, { fromTrampoline: true })).toBe(true);
  });

  it('confirms a continuous truck doodle is reachable with ZERO helper ledges added', () => {
    const surfaces = strokesToSurfaces(makeTruckStrokes());
    const spawn = { x: 0.12, y: 0.75 };
    const goal = { x: 0.68, y: 0.36 };

    const check = isGoalReachable(spawn, goal, surfaces, []);
    expect(check.reachable).toBe(true);

    const ensured = ensureReachableSurfaces(spawn, goal, surfaces, []);
    expect(ensured.reachable).toBe(true);
    expect(ensured.addedHelpers).toHaveLength(0);
    expect(ensured.surfaces).toHaveLength(surfaces.length);
  });

  it('adds minimal fallback helper ledges ONLY when goal is unreachable from spawn', () => {
    const lowLeftLedge: SurfaceSegment = {
      id: 'only_low',
      x1: 0.05,
      y1: 0.88,
      x2: 0.18,
      y2: 0.88,
      thickness: 0.02,
      color: '#22d3ee',
      source: 'stroke',
      kind: 'solid',
    };
    const spawn = { x: 0.1, y: 0.8 };
    const highGoal = { x: 0.85, y: 0.16 };

    const before = isGoalReachable(spawn, highGoal, [lowLeftLedge], [], { allowFloor: false });
    expect(before.reachable).toBe(false);

    const ensured = ensureReachableSurfaces(spawn, highGoal, [lowLeftLedge], [], { allowFloor: false });
    expect(ensured.reachable).toBe(true);
    expect(ensured.addedHelpers.length).toBeGreaterThan(0);
    expect(ensured.addedHelpers.every((h) => h.source === 'helper')).toBe(true);
  });
});

describe('guardrails with drawn strokes & photo contours', () => {
  it('never injects generic Launch Ledge / Mid Bridge platforms when doodle strokes exist', () => {
    const strokes = makeTruckStrokes();
    const bp = enforceLevelGuardrails(
      {
        subject: 'a pickup truck',
        themeName: 'Turbo Truck Climb',
        spawn: { x: 0.12, y: 0.74 },
        goal: { x: 0.68, y: 0.35, label: 'Cab Roof Beacon' },
        objects: [
          {
            id: 'truck_wheel',
            realLabel: 'Front Wheel',
            gameRole: 'trampoline',
            gameTagline: 'Front Wheel → Turbo Bounce',
            anchoredPart: 'front wheel',
            x: 0.25,
            y: 0.74,
            w: 0.12,
            h: 0.09,
          },
          {
            id: 'floating_orb',
            realLabel: 'Stray Orb',
            gameRole: 'collectible',
            gameTagline: 'Stray Orb → Bonus',
            // Deliberately far in empty sky to test snapping back to truck strokes
            x: 0.04,
            y: 0.1,
            w: 0.055,
            h: 0.07,
          },
        ],
      },
      180,
      'claude',
      'claude-sonnet-5-5',
      { strokes, captureMode: 'doodle' },
    );

    expect(bp.geometryMode).toBe('doodle');
    expect(bp.subject).toBe('a pickup truck');
    expect(bp.strokes).toHaveLength(strokes.length);
    expect((bp.surfaces ?? []).length).toBeGreaterThanOrEqual(6);

    // Must NOT contain generic floating template platforms
    const labels = bp.objects.map((o) => o.realLabel);
    expect(labels).not.toContain('Launch Ledge');
    expect(labels).not.toContain('Bounce Pad');
    expect(labels).not.toContain('Mid Bridge');
    expect(labels).not.toContain('Goal Ledge');

    // Drifting collectible should have been snapped closer to the drawn truck
    const snappedOrb = bp.objects.find((o) => o.id === 'floating_orb')!;
    expect(snappedOrb.y).toBeGreaterThan(0.25);

    // Must be reachable with zero helper surfaces added
    expect((bp.surfaces ?? []).filter((s) => s.source === 'helper')).toHaveLength(0);
    expect(isGoalReachable(bp.spawn, bp.goal, bp.surfaces ?? [], bp.objects).reachable).toBe(true);
  });

  it('merges photo contours with Claude boxes and guarantees reachability', () => {
    const rawBp = enforceLevelGuardrails(
      {
        subject: 'a coke can on a desk',
        themeName: 'Soda Can Sprint',
        spawn: { x: 0.12, y: 0.76 },
        goal: { x: 0.78, y: 0.22, label: 'Can Top Crown' },
        objects: [
          {
            id: 'coke_can',
            realLabel: 'Coke Can',
            gameRole: 'trampoline',
            gameTagline: 'Coke Can → Fizz Launch',
            x: 0.44,
            y: 0.52,
            w: 0.12,
            h: 0.18,
          } as Partial<LevelObject>,
        ],
      },
      250,
      'claude',
      'claude-sonnet-5-5',
    );

    const photoContours: SurfaceSegment[] = [
      {
        id: 'desk_edge',
        x1: 0.05,
        y1: 0.84,
        x2: 0.92,
        y2: 0.84,
        thickness: 0.018,
        color: '#22d3ee',
        source: 'contour',
        kind: 'solid',
      },
      {
        id: 'can_top',
        x1: 0.44,
        y1: 0.52,
        x2: 0.56,
        y2: 0.52,
        thickness: 0.018,
        color: '#22d3ee',
        source: 'contour',
        kind: 'solid',
      },
      {
        id: 'shelf_top',
        x1: 0.68,
        y1: 0.32,
        x2: 0.9,
        y2: 0.32,
        thickness: 0.018,
        color: '#22d3ee',
        source: 'contour',
        kind: 'solid',
      },
    ];

    const merged = applyPhotoContoursAndReachability(rawBp, photoContours);
    expect(merged.geometryMode).toBe('photo');
    expect(merged.surfaces?.some((s) => s.id === 'desk_edge')).toBe(true);
    expect(merged.surfaces?.some((s) => s.id === 'can_top')).toBe(true);
    expect(merged.objects.some((o) => o.id === 'guardrail_goal_ledge')).toBe(false);
    expect(isGoalReachable(merged.spawn, merged.goal, merged.surfaces ?? [], merged.objects).reachable).toBe(
      true,
    );
  });
});
