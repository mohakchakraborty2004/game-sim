import {
  DEFAULT_GAME_RULES,
  ENEMY_TYPES,
  FILTER_MODES,
  GAME_ROLES,
  GEOMETRY_MODES,
  ROLE_DEFAULT_COLORS,
  WEATHER_TYPES,
  type CaptureMode,
  type DoodleStroke,
  type EnemySpawn,
  type EnemyType,
  type FilterMode,
  type GameRole,
  type GameRules,
  type GeometryMode,
  type LevelBlueprint,
  type LevelObject,
  type MutationResponse,
  type ObjectMutation,
  type Point2D,
  type SurfaceSegment,
  type VisualFX,
  type WeatherType,
} from './types.js';
import {
  ensureReachableSurfaces,
  findNearestWalkableSurfacePoint,
  findSupportingSurfaceBelow,
  isWalkableSlope,
  sanitizeStrokes,
  sanitizeSurfaces,
  strokesToSurfaces,
} from './geometry.js';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Defensively strips markdown fences and extracts the outermost JSON object from LLM text.
 */
export function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Empty JSON response');
  }

  // Strip ```json ... ``` or ``` ... ``` fences if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    // Fallback: extract substring between first '{' and last '}'
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Unable to parse JSON object from model response');
  }
}

function isValidHexOrCssColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed;
  }
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(trimmed)) {
    return trimmed;
  }
  if (trimmed === 'none') return 'none';
  return fallback;
}

function normalizeGameRole(role: unknown): GameRole {
  if (typeof role === 'string') {
    const normalized = role.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if ((GAME_ROLES as readonly string[]).includes(normalized)) {
      return normalized as GameRole;
    }
    if (normalized.includes('bounce') || normalized.includes('spring')) return 'trampoline';
    if (normalized.includes('spike') || normalized.includes('lava') || normalized.includes('danger')) return 'hazard';
    if (normalized.includes('coin') || normalized.includes('star') || normalized.includes('gem')) return 'collectible';
    if (normalized.includes('move') || normalized.includes('slider')) return 'moving_platform';
    if (normalized.includes('warp') || normalized.includes('tele')) return 'portal';
  }
  return 'platform';
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boxesOverlap(a: Box, b: Box, padding = 0.008): boolean {
  return (
    a.x < b.x + b.w + padding &&
    a.x + a.w + padding > b.x &&
    a.y < b.y + b.h + padding &&
    a.y + a.h + padding > b.y
  );
}

/**
 * Resolves overlapping hitboxes by gently nudging or trimming the colliding rectangle
 * while preserving normalized [0.02, 0.98] bounds.
 */
function resolveOverlaps(objects: LevelObject[]): LevelObject[] {
  const resolved: LevelObject[] = [];

  for (const obj of objects) {
    const current: LevelObject = { ...obj };

    for (let attempt = 0; attempt < 18; attempt++) {
      const collider = resolved.find((existing) => boxesOverlap(current, existing, 0.006));
      if (!collider) break;

      const dxLeft = collider.x - (current.x + current.w + 0.01);
      const dxRight = collider.x + collider.w + 0.01 - current.x;
      const dyUp = collider.y - (current.y + current.h + 0.01);
      const dyDown = collider.y + collider.h + 0.01 - current.y;

      const candidates: Array<{ x: number; y: number; dist: number }> = [
        { x: current.x, y: current.y + dyUp, dist: Math.abs(dyUp) },
        { x: current.x, y: current.y + dyDown, dist: Math.abs(dyDown) },
        { x: current.x + dxLeft, y: current.y, dist: Math.abs(dxLeft) },
        { x: current.x + dxRight, y: current.y, dist: Math.abs(dxRight) },
      ]
        .filter((c) => c.x >= 0.02 && c.x + current.w <= 0.98 && c.y >= 0.06 && c.y + current.h <= 0.94)
        .sort((a, b) => a.dist - b.dist);

      if (candidates.length > 0) {
        current.x = candidates[0].x;
        current.y = candidates[0].y;
      } else {
        // Shrink gently if tightly packed, then shift into open space
        current.w = Math.max(0.045, current.w * 0.88);
        current.h = Math.max(0.035, current.h * 0.88);
        current.x = clamp(0.06 + ((attempt * 0.13) % 0.78), 0.02, 0.98 - current.w);
        current.y = clamp(0.14 + ((attempt * 0.11) % 0.68), 0.06, 0.94 - current.h);
      }
    }

    // Final guarantee: if still overlapping after all attempts, find a clean grid slot
    if (resolved.some((existing) => boxesOverlap(current, existing, 0.004))) {
      let placed = false;
      for (let gy = 0.14; gy <= 0.84 && !placed; gy += 0.1) {
        for (let gx = 0.05; gx <= 0.84 && !placed; gx += 0.12) {
          const probe = {
            x: gx,
            y: gy,
            w: Math.min(current.w, 0.12),
            h: Math.min(current.h, 0.06),
          };
          if (!resolved.some((existing) => boxesOverlap(probe, existing, 0.006))) {
            current.x = probe.x;
            current.y = probe.y;
            current.w = probe.w;
            current.h = probe.h;
            placed = true;
          }
        }
      }
    }

    resolved.push(current);
  }

  return resolved;
}

function defaultRoleTagline(label: string, role: GameRole): string {
  const pretty: Record<GameRole, string> = {
    platform: 'Solid Platform',
    trampoline: 'Spring Trampoline',
    hazard: 'Danger Hazard',
    portal: 'Warp Portal',
    collectible: 'Bonus Orb',
    moving_platform: 'Gliding Platform',
  };
  return `${label} → ${pretty[role]}`;
}

export interface GuardrailOptions {
  strokes?: DoodleStroke[];
  surfaces?: SurfaceSegment[];
  captureMode?: CaptureMode;
}

function collectWalkableSurfaceAnchors(surfaces: SurfaceSegment[]): Point2D[] {
  const anchors: Point2D[] = [];
  for (const seg of surfaces) {
    if (seg.kind === 'hazard') continue;
    const halfT = seg.thickness * 0.5;
    if (isWalkableSlope(seg)) {
      anchors.push({ x: seg.x1, y: clamp(seg.y1 - halfT, 0.06, 0.94) });
      anchors.push({
        x: (seg.x1 + seg.x2) * 0.5,
        y: clamp((seg.y1 + seg.y2) * 0.5 - halfT, 0.06, 0.94),
      });
      anchors.push({ x: seg.x2, y: clamp(seg.y2 - halfT, 0.06, 0.94) });
    } else {
      const topX = seg.y1 <= seg.y2 ? seg.x1 : seg.x2;
      const topY = clamp(Math.min(seg.y1, seg.y2) - halfT, 0.06, 0.94);
      anchors.push({ x: topX, y: topY });
    }
  }
  return anchors;
}

function snapObjectToSurfaces(obj: LevelObject, surfaces: SurfaceSegment[]): LevelObject {
  if (surfaces.length === 0) return obj;
  // Moving platforms are allowed to glide in open space near the drawing
  if (obj.gameRole === 'moving_platform' || obj.moving) return obj;

  const cx = obj.x + obj.w * 0.5;
  const cy = obj.y + obj.h * 0.5;
  const nearest = findNearestWalkableSurfacePoint({ x: cx, y: cy }, surfaces);
  if (!nearest) return obj;

  // Already anchored on or closely above a real drawn shape
  if (nearest.dist <= 0.14) return obj;

  const targetY =
    obj.gameRole === 'collectible'
      ? nearest.point.y - obj.h - 0.025
      : nearest.point.y - obj.h * 0.65;

  return {
    ...obj,
    x: clamp(nearest.point.x - obj.w * 0.5, 0.02, 0.98 - obj.w),
    y: clamp(targetY, 0.06, 0.92 - obj.h),
  };
}

/**
 * Enforces all playability guardrails on any Claude Vision or custom level blueprint:
 * - Normalized coordinates in [0.0, 1.0]
 * - Non-overlapping hitboxes
 * - When doodle strokes or photo contour surfaces are present: preserves the real drawn/extracted
 *   geometry, snaps drifting objects to real shapes (no generic floating ledges), validates
 *   spawn/goal against real surfaces, and verifies jump-arc reachability (adding minimal helper
 *   stepping ledges only as a fallback when unreachable).
 * - When no strokes/surfaces are present (legacy box-only / sample mode): guarantees at least 5
 *   interactive objects, safe spawn, and reachable goal.
 */
export function enforceLevelGuardrails(
  raw: unknown,
  latencyMs: number,
  source: LevelBlueprint['source'] = 'claude',
  model?: string,
  options: GuardrailOptions = {},
): LevelBlueprint {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawPalette = (input.palette && typeof input.palette === 'object'
    ? input.palette
    : {}) as Record<string, unknown>;

  const themeName =
    typeof input.themeName === 'string' && input.themeName.trim().length > 0
      ? input.themeName.trim().slice(0, 60)
      : 'Neon Arcade Stage';

  const subject =
    typeof input.subject === 'string' && input.subject.trim().length > 0
      ? input.subject.trim().slice(0, 64)
      : undefined;

  const palette = {
    accent: isValidHexOrCssColor(rawPalette.accent, '#22d3ee'),
    glow: isValidHexOrCssColor(rawPalette.glow, '#a855f7'),
    backgroundTint: isValidHexOrCssColor(rawPalette.backgroundTint, 'rgba(10, 14, 30, 0.45)'),
  };

  // Sanitize strokes and derive/merge surface geometry
  const strokes = sanitizeStrokes(options.strokes ?? input.strokes);
  const explicitSurfaces = sanitizeSurfaces(options.surfaces ?? input.surfaces);
  const derivedStrokeSurfaces = strokes.length > 0 ? strokesToSurfaces(strokes) : [];

  // Deduplicate if input already contained stroke surfaces
  const nonStrokeSurfaces =
    derivedStrokeSurfaces.length > 0
      ? explicitSurfaces.filter((s) => s.source !== 'stroke')
      : explicitSurfaces;
  let surfaces: SurfaceSegment[] = [...derivedStrokeSurfaces, ...nonStrokeSurfaces];

  const rawGeometryMode =
    typeof input.geometryMode === 'string' && (GEOMETRY_MODES as readonly string[]).includes(input.geometryMode)
      ? (input.geometryMode as GeometryMode)
      : undefined;

  const geometryMode: GeometryMode | undefined =
    strokes.length > 0 || options.captureMode === 'doodle'
      ? 'doodle'
      : surfaces.some((s) => s.source === 'contour') ||
          options.captureMode === 'webcam' ||
          options.captureMode === 'upload'
        ? 'photo'
        : rawGeometryMode;

  const hasGeometry = surfaces.length > 0;

  const rawObjects = Array.isArray(input.objects) ? input.objects : [];
  const usedIds = new Set<string>();

  let objects: LevelObject[] = rawObjects
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 16)
    .map((item, idx) => {
      const gameRole = normalizeGameRole(item.gameRole);
      const rawId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `obj_${idx + 1}`;
      let id = rawId.replace(/[^a-zA-Z0-9_-]/g, '_');
      while (usedIds.has(id)) {
        id = `${id}_${idx + 1}`;
      }
      usedIds.add(id);

      const realLabel =
        typeof item.realLabel === 'string' && item.realLabel.trim()
          ? item.realLabel.trim().slice(0, 36)
          : `Object ${idx + 1}`;

      const gameTagline =
        typeof item.gameTagline === 'string' && item.gameTagline.trim()
          ? item.gameTagline.trim().slice(0, 56)
          : defaultRoleTagline(realLabel, gameRole);

      const anchoredPart =
        typeof item.anchoredPart === 'string' && item.anchoredPart.trim()
          ? item.anchoredPart.trim().slice(0, 48)
          : undefined;

      const isSmallRole = gameRole === 'collectible' || gameRole === 'portal';
      const minW = isSmallRole ? 0.045 : 0.07;
      const maxW = isSmallRole ? 0.11 : 0.42;
      const minH = isSmallRole ? 0.05 : 0.035;
      const maxH = isSmallRole ? 0.13 : 0.24;

      const w = clamp(Number(item.w) || (isSmallRole ? 0.06 : 0.16), minW, maxW);
      const h = clamp(Number(item.h) || (isSmallRole ? 0.075 : 0.06), minH, maxH);
      const x = clamp(Number(item.x) || 0.1 + idx * 0.12, 0.02, 0.98 - w);
      const y = clamp(Number(item.y) || 0.35 + (idx % 3) * 0.18, 0.08, 0.92 - h);

      return {
        id,
        realLabel,
        gameRole,
        gameTagline,
        ...(anchoredPart ? { anchoredPart } : {}),
        ...(item.isHelper === true ? { isHelper: true } : {}),
        x,
        y,
        w,
        h,
        color: isValidHexOrCssColor(item.color, ROLE_DEFAULT_COLORS[gameRole]),
        moving: gameRole === 'moving_platform' ? true : Boolean(item.moving),
        shootsLasers: Boolean(item.shootsLasers),
        bouncyMultiplier:
          typeof item.bouncyMultiplier === 'number'
            ? clamp(item.bouncyMultiplier, 1.0, 3.0)
            : gameRole === 'trampoline'
              ? 1.65
              : undefined,
        dissolveOnTouch: Boolean(item.dissolveOnTouch),
      };
    });

  if (hasGeometry) {
    // In doodle mode, keep interactive objects snapped to real drawn strokes instead of floating in empty air
    if (geometryMode === 'doodle') {
      objects = objects.map((obj) => snapObjectToSurfaces(obj, surfaces));
    }

    // If a doodle has very few collectibles, place up to 2 collectibles neatly along the real strokes
    const collectibleCount = objects.filter((o) => o.gameRole === 'collectible').length;
    const walkableAnchors = collectWalkableSurfaceAnchors(surfaces).sort((a, b) => a.x - b.x);
    if (geometryMode === 'doodle' && collectibleCount < 2 && walkableAnchors.length >= 2) {
      const needed = 2 - collectibleCount;
      const fractions = needed === 2 ? [0.35, 0.68] : [0.52];
      for (let i = 0; i < fractions.length; i++) {
        const anchor = walkableAnchors[Math.min(walkableAnchors.length - 1, Math.floor(walkableAnchors.length * fractions[i]))];
        const orb: LevelObject = {
          id: `stroke_orb_${i + 1}`,
          realLabel: subject ? `${subject} Spark` : 'Ink Spark',
          gameRole: 'collectible',
          gameTagline: `${subject ? subject : 'Drawn Path'} → Bonus Orb`,
          anchoredPart: 'drawn contour',
          x: clamp(anchor.x - 0.028, 0.03, 0.92),
          y: clamp(anchor.y - 0.095, 0.07, 0.84),
          w: 0.055,
          h: 0.07,
          color: ROLE_DEFAULT_COLORS.collectible,
        };
        if (!objects.some((o) => boxesOverlap(orb, o, 0.01))) {
          objects.push(orb);
        }
      }
    }
  } else {
    // Legacy box-only fallback: ensure at least 5 interactive objects with playable variety
    const fallbackTemplates: Array<Omit<LevelObject, 'id'>> = [
      {
        realLabel: 'Launch Ledge',
        gameRole: 'platform',
        gameTagline: 'Launch Ledge → Solid Platform',
        x: 0.05,
        y: 0.78,
        w: 0.22,
        h: 0.06,
        color: ROLE_DEFAULT_COLORS.platform,
      },
      {
        realLabel: 'Bounce Pad',
        gameRole: 'trampoline',
        gameTagline: 'Bounce Pad → Spring Trampoline',
        x: 0.33,
        y: 0.72,
        w: 0.12,
        h: 0.06,
        color: ROLE_DEFAULT_COLORS.trampoline,
        bouncyMultiplier: 1.65,
      },
      {
        realLabel: 'Mid Bridge',
        gameRole: 'moving_platform',
        gameTagline: 'Mid Bridge → Gliding Platform',
        x: 0.48,
        y: 0.52,
        w: 0.18,
        h: 0.05,
        color: ROLE_DEFAULT_COLORS.moving_platform,
        moving: true,
      },
      {
        realLabel: 'Energy Spark',
        gameRole: 'collectible',
        gameTagline: 'Energy Spark → Bonus Orb',
        x: 0.54,
        y: 0.38,
        w: 0.055,
        h: 0.07,
        color: ROLE_DEFAULT_COLORS.collectible,
      },
      {
        realLabel: 'Summit Shelf',
        gameRole: 'platform',
        gameTagline: 'Summit Shelf → Solid Platform',
        x: 0.72,
        y: 0.34,
        w: 0.22,
        h: 0.06,
        color: ROLE_DEFAULT_COLORS.platform,
      },
    ];

    const solidCount = objects.filter(
      (o) => o.gameRole === 'platform' || o.gameRole === 'moving_platform' || o.gameRole === 'trampoline',
    ).length;

    let templateIdx = 0;
    if (solidCount < 2) {
      for (const tpl of fallbackTemplates.filter((t) => t.gameRole === 'platform' || t.gameRole === 'trampoline')) {
        if (
          objects.filter(
            (o) => o.gameRole === 'platform' || o.gameRole === 'moving_platform' || o.gameRole === 'trampoline',
          ).length >= 2
        ) {
          break;
        }
        const id = `guardrail_solid_${objects.length + 1}`;
        objects.push({ ...tpl, id });
      }
    }

    while (objects.length < 5 && templateIdx < fallbackTemplates.length) {
      const tpl = fallbackTemplates[templateIdx++];
      const id = `guardrail_obj_${objects.length + 1}`;
      objects.push({ ...tpl, id });
    }
  }

  // Resolve overlapping hitboxes so no two objects overlap
  objects = resolveOverlaps(objects);

  const walkableAnchors = hasGeometry ? collectWalkableSurfaceAnchors(surfaces) : [];
  const leftmostAnchor =
    walkableAnchors.length > 0
      ? [...walkableAnchors].sort((a, b) => a.x - b.x || b.y - a.y)[0]
      : null;

  // Pick / validate spawn point (prefer left of the drawn structure / left-most safe platform)
  const rawSpawn = (input.spawn && typeof input.spawn === 'object' ? input.spawn : {}) as Record<string, unknown>;
  const safePlatforms = objects
    .filter((o) => o.gameRole === 'platform' || o.gameRole === 'moving_platform')
    .sort((a, b) => a.x - b.x);

  const spawnAnchor = safePlatforms[0];
  let spawnX = Number.isFinite(Number(rawSpawn.x))
    ? clamp(Number(rawSpawn.x), 0.05, 0.93)
    : leftmostAnchor
      ? clamp(leftmostAnchor.x + 0.02, 0.05, 0.92)
      : spawnAnchor
        ? clamp(spawnAnchor.x + spawnAnchor.w * 0.5, 0.06, 0.92)
        : 0.12;
  let spawnY = Number.isFinite(Number(rawSpawn.y))
    ? clamp(Number(rawSpawn.y), 0.1, 0.86)
    : leftmostAnchor
      ? clamp(leftmostAnchor.y - 0.08, 0.08, 0.84)
      : spawnAnchor
        ? clamp(spawnAnchor.y - 0.09, 0.1, 0.84)
        : 0.68;

  // In geometry mode, ensure spawn is supported by or near a real surface (never stranded in empty void)
  if (hasGeometry && leftmostAnchor) {
    const support = findSupportingSurfaceBelow(spawnX, spawnY, surfaces, objects, 0.35);
    const nearest = findNearestWalkableSurfacePoint({ x: spawnX, y: spawnY }, surfaces);
    if (!support && (!nearest || nearest.dist > 0.18)) {
      spawnX = clamp(leftmostAnchor.x + 0.02, 0.05, 0.92);
      spawnY = clamp(leftmostAnchor.y - 0.08, 0.08, 0.84);
    }
  }

  // Ensure spawn does not collide with any hazard or solid box
  const spawnBox = () => ({ x: spawnX - 0.025, y: spawnY - 0.035, w: 0.05, h: 0.07 });
  if (objects.some((o) => boxesOverlap(spawnBox(), o, 0.004))) {
    if (leftmostAnchor && hasGeometry) {
      spawnX = clamp(leftmostAnchor.x + 0.02, 0.05, 0.92);
      spawnY = clamp(leftmostAnchor.y - 0.085, 0.08, 0.84);
    } else if (spawnAnchor) {
      spawnX = clamp(spawnAnchor.x + spawnAnchor.w * 0.5, 0.06, 0.92);
      spawnY = clamp(spawnAnchor.y - 0.085, 0.08, 0.84);
    } else {
      spawnX = 0.12;
      spawnY = 0.2;
    }
  }

  // Pick highest drawn anchor distinct from spawn (e.g. truck cab roof, peak)
  const highestAnchor =
    walkableAnchors.length > 0
      ? ([...walkableAnchors]
          .filter((pt) => Math.hypot(pt.x - spawnX, pt.y - spawnY) >= 0.25)
          .sort((a, b) => a.y - b.y || b.x - a.x)[0] ??
        [...walkableAnchors].sort(
          (a, b) =>
            Math.hypot(b.x - spawnX, b.y - spawnY) - Math.hypot(a.x - spawnX, a.y - spawnY),
        )[0])
      : null;

  // Pick / validate reachable goal distinct from spawn
  const rawGoal = (input.goal && typeof input.goal === 'object' ? input.goal : {}) as Record<string, unknown>;
  const goalAnchor = safePlatforms[safePlatforms.length - 1];
  let goalX = Number.isFinite(Number(rawGoal.x))
    ? clamp(Number(rawGoal.x), 0.06, 0.94)
    : highestAnchor
      ? clamp(highestAnchor.x, 0.08, 0.93)
      : goalAnchor
        ? clamp(goalAnchor.x + goalAnchor.w * 0.5, 0.08, 0.93)
        : 0.86;
  let goalY = Number.isFinite(Number(rawGoal.y))
    ? clamp(Number(rawGoal.y), 0.08, 0.84)
    : highestAnchor
      ? clamp(highestAnchor.y - 0.08, 0.09, 0.8)
      : goalAnchor
        ? clamp(goalAnchor.y - 0.09, 0.1, 0.82)
        : 0.24;

  // In doodle mode, keep goal anchored near the drawn structure (e.g. cab roof / summit)
  if (geometryMode === 'doodle' && highestAnchor) {
    const nearestToGoal = findNearestWalkableSurfacePoint({ x: goalX, y: goalY }, surfaces);
    if (!nearestToGoal || nearestToGoal.dist > 0.2) {
      goalX = clamp(highestAnchor.x, 0.08, 0.93);
      goalY = clamp(highestAnchor.y - 0.08, 0.09, 0.8);
    }
  }

  const distToSpawn = Math.hypot(goalX - spawnX, goalY - spawnY);
  if (distToSpawn < 0.25) {
    if (highestAnchor && Math.hypot(highestAnchor.x - spawnX, highestAnchor.y - 0.08 - spawnY) >= 0.25) {
      goalX = clamp(highestAnchor.x, 0.08, 0.93);
      goalY = clamp(highestAnchor.y - 0.08, 0.09, 0.8);
    } else {
      goalX = spawnX < 0.5 ? 0.84 : 0.16;
      goalY = clamp(spawnY - 0.26, 0.14, 0.72);
    }
  }

  // Avoid putting goal directly inside a hazard
  const goalBox = () => ({ x: goalX - 0.03, y: goalY - 0.04, w: 0.06, h: 0.08 });
  const hazardAtGoal = objects.find((o) => o.gameRole === 'hazard' && boxesOverlap(goalBox(), o, 0.01));
  if (hazardAtGoal) {
    goalY = clamp(hazardAtGoal.y - 0.11, 0.1, 0.78);
  }

  // Reachability verification:
  // - When real geometry exists (doodle strokes or photo contours): run jump-arc reachability check
  //   and ONLY insert minimal stepping-stone helper surfaces if spawn -> goal is not traversable!
  // - When box-only legacy mode: keep supporting goal ledge check when high goal lacks nearby platform.
  if (hasGeometry) {
    const reach = ensureReachableSurfaces(
      { x: spawnX, y: spawnY },
      { x: goalX, y: goalY },
      surfaces,
      objects,
      { accentColor: palette.accent },
    );
    surfaces = reach.surfaces;
  } else {
    const hasPlatformNearGoal = objects.some(
      (o) =>
        (o.gameRole === 'platform' || o.gameRole === 'moving_platform' || o.gameRole === 'trampoline') &&
        Math.abs(o.x + o.w * 0.5 - goalX) < 0.24 &&
        o.y >= goalY &&
        o.y - goalY < 0.26,
    );
    if (!hasPlatformNearGoal && goalY < 0.65) {
      const helper: LevelObject = {
        id: `guardrail_goal_ledge`,
        realLabel: 'Goal Ledge',
        gameRole: 'platform',
        gameTagline: 'Goal Ledge → Victory Platform',
        isHelper: true,
        x: clamp(goalX - 0.09, 0.04, 0.78),
        y: clamp(goalY + 0.09, 0.2, 0.86),
        w: 0.18,
        h: 0.045,
        color: ROLE_DEFAULT_COLORS.platform,
      };
      if (!objects.some((o) => boxesOverlap(helper, o, 0.004))) {
        objects.push(helper);
      }
    }
  }

  const goalLabel =
    typeof rawGoal.label === 'string' && rawGoal.label.trim()
      ? rawGoal.label.trim().slice(0, 32)
      : 'Victory Beacon';

  return {
    themeName,
    ...(subject ? { subject } : {}),
    palette,
    spawn: { x: round3(spawnX), y: round3(spawnY) },
    goal: { x: round3(goalX), y: round3(goalY), label: goalLabel },
    objects: objects.map((o) => ({
      ...o,
      x: round3(o.x),
      y: round3(o.y),
      w: round3(o.w),
      h: round3(o.h),
    })),
    ...(strokes.length > 0 ? { strokes } : {}),
    ...(surfaces.length > 0 ? { surfaces } : {}),
    ...(geometryMode ? { geometryMode } : {}),
    latencyMs: Math.max(0, Math.round(latencyMs)),
    ...(model ? { model } : {}),
    source,
  };
}

/**
 * Combines client-extracted photo contour surfaces with a Claude Vision LevelBlueprint,
 * removes unnecessary fallback helper boxes, and guarantees a reachable path from spawn to goal
 * (inserting minimal helper surfaces only if the combined geometry is not traversable).
 */
export function applyPhotoContoursAndReachability(
  blueprint: LevelBlueprint,
  contourSurfaces: SurfaceSegment[],
): LevelBlueprint {
  const cleanContours = sanitizeSurfaces(contourSurfaces);
  const existingNonHelper = (blueprint.surfaces ?? []).filter((s) => s.source !== 'helper');
  const mergedSurfaces = [...existingNonHelper, ...cleanContours];

  // Drop generic fallback helper ledges if we have real photo contours or objects
  const filteredObjects =
    cleanContours.length > 0
      ? blueprint.objects.filter((o) => !o.isHelper && o.id !== 'guardrail_goal_ledge')
      : blueprint.objects;

  const reach = ensureReachableSurfaces(
    blueprint.spawn,
    blueprint.goal,
    mergedSurfaces,
    filteredObjects,
    { accentColor: blueprint.palette.accent },
  );

  return {
    ...blueprint,
    objects: filteredObjects,
    surfaces: reach.surfaces,
    geometryMode: 'photo',
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Sanitizes a full GameRules object from untrusted clients:
 * rejects NaN/Infinity by falling back to defaults and clamps every numeric field to safe playable ranges.
 */
export function sanitizeGameRules(raw: unknown): GameRules {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw
    : {}) as Record<string, unknown>;

  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

  return {
    gravity: finite(r.gravity)
      ? Math.round(clamp(r.gravity, 80, 3400))
      : DEFAULT_GAME_RULES.gravity,
    jumpForce: finite(r.jumpForce)
      ? Math.round(clamp(r.jumpForce, 280, 1250))
      : DEFAULT_GAME_RULES.jumpForce,
    moveSpeed: finite(r.moveSpeed)
      ? Math.round(clamp(r.moveSpeed, 120, 820))
      : DEFAULT_GAME_RULES.moveSpeed,
    friction: finite(r.friction)
      ? round3(clamp(r.friction, 0.45, 0.99))
      : DEFAULT_GAME_RULES.friction,
    bounciness: finite(r.bounciness)
      ? round3(clamp(r.bounciness, 1.0, 3.2))
      : DEFAULT_GAME_RULES.bounciness,
    maxJumps: finite(r.maxJumps)
      ? Math.round(clamp(r.maxJumps, 1, 8))
      : DEFAULT_GAME_RULES.maxJumps,
    playerScale: finite(r.playerScale)
      ? round3(clamp(r.playerScale, 0.45, 2.2))
      : DEFAULT_GAME_RULES.playerScale,
    timeScale: finite(r.timeScale)
      ? round3(clamp(r.timeScale, 0.25, 2.2))
      : DEFAULT_GAME_RULES.timeScale,
    floorIsLava:
      typeof r.floorIsLava === 'boolean' ? r.floorIsLava : DEFAULT_GAME_RULES.floorIsLava,
    lowGravityFloat:
      typeof r.lowGravityFloat === 'boolean'
        ? r.lowGravityFloat
        : DEFAULT_GAME_RULES.lowGravityFloat,
  };
}

/**
 * Clamps and validates a Claude rulesPatch so physics stay fun and stable.
 */
export function sanitizeRulesPatch(raw: unknown): Partial<GameRules> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const patch: Partial<GameRules> = {};

  if (typeof src.gravity === 'number' && Number.isFinite(src.gravity)) {
    // Support both absolute px/s² values (e.g. 200-3000) and normalized multipliers (0..5)
    let g = src.gravity;
    if (g === 0) {
      g = 110;
      patch.lowGravityFloat = true;
    } else if (g > 0 && g <= 5) {
      g = g * DEFAULT_GAME_RULES.gravity;
    }
    patch.gravity = Math.round(clamp(g, 80, 3400));
  }

  if (typeof src.jumpForce === 'number' && Number.isFinite(src.jumpForce)) {
    let jf = src.jumpForce;
    if (jf > 0 && jf <= 5) {
      jf = jf * DEFAULT_GAME_RULES.jumpForce;
    }
    patch.jumpForce = Math.round(clamp(jf, 280, 1250));
  }

  if (typeof src.moveSpeed === 'number' && Number.isFinite(src.moveSpeed)) {
    let ms = src.moveSpeed;
    if (ms > 0 && ms <= 5) {
      ms = ms * DEFAULT_GAME_RULES.moveSpeed;
    }
    patch.moveSpeed = Math.round(clamp(ms, 120, 820));
  }

  if (typeof src.friction === 'number' && Number.isFinite(src.friction)) {
    patch.friction = round3(clamp(src.friction, 0.45, 0.99));
  }

  if (typeof src.bounciness === 'number' && Number.isFinite(src.bounciness)) {
    patch.bounciness = round3(clamp(src.bounciness, 1.0, 3.2));
  }

  if (typeof src.maxJumps === 'number' && Number.isFinite(src.maxJumps)) {
    patch.maxJumps = Math.round(clamp(src.maxJumps, 1, 8));
  }

  if (typeof src.playerScale === 'number' && Number.isFinite(src.playerScale)) {
    patch.playerScale = round3(clamp(src.playerScale, 0.45, 2.2));
  }

  if (typeof src.timeScale === 'number' && Number.isFinite(src.timeScale)) {
    patch.timeScale = round3(clamp(src.timeScale, 0.25, 2.2));
  }

  if (typeof src.floorIsLava === 'boolean') {
    patch.floorIsLava = src.floorIsLava;
  }

  if (typeof src.lowGravityFloat === 'boolean') {
    patch.lowGravityFloat = src.lowGravityFloat;
  }

  return Object.keys(patch).length > 0 ? patch : undefined;
}

export function sanitizeVisualFX(raw: unknown): Partial<VisualFX> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const fx: Partial<VisualFX> = {};

  if (typeof src.weather === 'string') {
    const w = src.weather.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if ((WEATHER_TYPES as readonly string[]).includes(w)) {
      fx.weather = w as WeatherType;
    } else if (w.includes('rain')) {
      fx.weather = 'neon_rain';
    } else if (w.includes('snow')) {
      fx.weather = 'snow';
    } else if (w.includes('fire') || w.includes('ember') || w.includes('lava')) {
      fx.weather = 'embers';
    } else if (w.includes('matrix') || w.includes('code')) {
      fx.weather = 'matrix';
    }
  }

  if (typeof src.filterMode === 'string') {
    const fm = src.filterMode.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if ((FILTER_MODES as readonly string[]).includes(fm)) {
      fx.filterMode = fm as FilterMode;
    }
  }

  if (typeof src.glowIntensity === 'number' && Number.isFinite(src.glowIntensity)) {
    fx.glowIntensity = round3(clamp(src.glowIntensity, 0.3, 2.5));
  }

  if (typeof src.screenTint === 'string' && src.screenTint.trim()) {
    fx.screenTint = isValidHexOrCssColor(src.screenTint, 'none');
  }

  return Object.keys(fx).length > 0 ? fx : undefined;
}

export function sanitizeObjectMutations(raw: unknown): ObjectMutation[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list: ObjectMutation[] = [];

  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const src = item as Record<string, unknown>;
    const mut: ObjectMutation = {};

    if (typeof src.id === 'string' && src.id.trim()) {
      mut.id = src.id.trim();
    }
    if (typeof src.realLabel === 'string' && src.realLabel.trim()) {
      mut.realLabel = src.realLabel.trim();
    }
    if (!mut.id && !mut.realLabel) continue;

    if (typeof src.gameRole === 'string' && src.gameRole.trim()) {
      mut.gameRole = normalizeGameRole(src.gameRole);
    }
    if (typeof src.shootsLasers === 'boolean') {
      mut.shootsLasers = src.shootsLasers;
    }
    if (typeof src.moving === 'boolean') {
      mut.moving = src.moving;
    }
    if (typeof src.bouncyMultiplier === 'number' && Number.isFinite(src.bouncyMultiplier)) {
      mut.bouncyMultiplier = round3(clamp(src.bouncyMultiplier, 1.0, 3.2));
    }
    if (typeof src.dissolveOnTouch === 'boolean') {
      mut.dissolveOnTouch = src.dissolveOnTouch;
    }

    list.push(mut);
  }

  return list.length > 0 ? list : undefined;
}

export function sanitizeEnemySpawns(raw: unknown): EnemySpawn[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list: EnemySpawn[] = [];

  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const src = item as Record<string, unknown>;
    const rawType = typeof src.type === 'string' ? src.type.trim().toLowerCase() : 'chaser';
    const type: EnemyType = (ENEMY_TYPES as readonly string[]).includes(rawType)
      ? (rawType as EnemyType)
      : rawType.includes('turret') || rawType.includes('laser')
        ? 'turret'
        : rawType.includes('patrol') || rawType.includes('walk')
          ? 'patrol'
          : 'chaser';

    const speed =
      typeof src.speed === 'number' && Number.isFinite(src.speed)
        ? Math.round(clamp(src.speed > 0 && src.speed <= 5 ? src.speed * 150 : src.speed, 60, 420))
        : 165;

    const count =
      typeof src.count === 'number' && Number.isFinite(src.count)
        ? Math.round(clamp(src.count, 1, 5))
        : 1;

    list.push({ type, speed, count });
  }

  return list.length > 0 ? list : undefined;
}

export function sanitizeMutationResponse(
  raw: unknown,
  latencyMs: number,
  model?: string,
  source: MutationResponse['source'] = 'claude',
): MutationResponse {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const roundedLatency = Math.max(0, Math.round(latencyMs));

  if (input.ignored === true) {
    return {
      ignored: true,
      latencyMs: roundedLatency,
      model,
      source,
    };
  }

  const resetAll = input.resetAll === true ? true : undefined;
  const rulesPatch = sanitizeRulesPatch(input.rulesPatch);
  const visualFX = sanitizeVisualFX(input.visualFX);
  const objectMutations = sanitizeObjectMutations(input.objectMutations);
  const spawnEnemies = sanitizeEnemySpawns(input.spawnEnemies);

  const hasEffect = Boolean(resetAll || rulesPatch || visualFX || objectMutations || spawnEnemies);
  if (!hasEffect) {
    return {
      ignored: true,
      latencyMs: roundedLatency,
      model,
      source,
    };
  }

  const announcerLine =
    typeof input.announcerLine === 'string' && input.announcerLine.trim()
      ? input.announcerLine.trim().slice(0, 110)
      : resetAll
        ? 'RULES RESET! Back to classic arcade physics.'
        : 'WORLD MUTATED! Reality just glitched.';

  return {
    ignored: false,
    resetAll,
    rulesPatch,
    visualFX,
    objectMutations,
    spawnEnemies,
    announcerLine,
    latencyMs: roundedLatency,
    model,
    source,
  };
}
