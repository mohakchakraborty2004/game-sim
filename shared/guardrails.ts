import {
  CAMERA_VIEW_FILTERS,
  COLOR_GRADING_FILTERS,
  CONCRETE_CAMERA_VIEWS,
  CONCRETE_DIFFICULTY_LEVELS,
  CONCRETE_GENRES,
  CONCRETE_GRAPHICS_STYLES,
  CONCRETE_VIBE_LEVELS,
  DEFAULT_GAME_FILTERS,
  DEFAULT_GAME_RULES,
  DIFFICULTY_FILTERS,
  ENEMY_TYPES,
  FILTER_MODES,
  GAME_ROLES,
  GENRE_FILTERS,
  GEOMETRY_MODES,
  GRAPHICS_STYLE_FILTERS,
  ROLE_DEFAULT_COLORS,
  VIBE_LEVEL_FILTERS,
  WEATHER_TYPES,
  type ArtDirectionSpec,
  type CameraViewFilter,
  type CaptureMode,
  type ColorGradingFilter,
  type ConcreteCameraView,
  type ConcreteDifficultyLevel,
  type ConcreteGenre,
  type ConcreteGraphicsStyle,
  type ConcreteVibeLevel,
  type DifficultyFilter,
  type DoodleStroke,
  type EnemySpawn,
  type EnemyType,
  type FilterMode,
  type GameConcept,
  type GameEntitySpec,
  type GameFilters,
  type GameRole,
  type GameRules,
  type GenreFilter,
  type GeometryMode,
  type GraphicsStyleFilter,
  type ImageCropSpec,
  type LevelBlueprint,
  type LevelObject,
  type MutationResponse,
  type NormalizedCropBox,
  type ObjectMutation,
  type Point2D,
  type ScreenShakeIntensity,
  type SurfaceSegment,
  type VibeLevelFilter,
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

// ============================================================================
// Endless Arcade Game Concept, Filter & Sandboxed HTML Guardrails
// ============================================================================

export const SANDBOX_CSP_POLICY =
  "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-src 'none'";

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const VALID_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

function normalizeEnumKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function matchEnum<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fallback: T,
  aliases?: Record<string, T>,
): T {
  const key = normalizeEnumKey(raw);
  if (!key) return fallback;
  if ((allowed as readonly string[]).includes(key)) {
    return key as T;
  }
  if (aliases) {
    for (const [needle, mapped] of Object.entries(aliases)) {
      if (key.includes(needle)) return mapped;
    }
  }
  return fallback;
}

const GENRE_ALIASES: Record<string, ConcreteGenre> = {
  subway: 'endless_runner',
  runner: 'endless_runner',
  racer: 'lane_racer',
  racing: 'lane_racer',
  car: 'lane_racer',
  drive: 'lane_racer',
  flappy: 'one_tap_flyer',
  flyer: 'one_tap_flyer',
  flap: 'one_tap_flyer',
  doodle_jump: 'vertical_jumper',
  jumper: 'vertical_jumper',
  climb: 'vertical_jumper',
  shoot: 'shoot_em_up',
  shmup: 'shoot_em_up',
  asteroid: 'shoot_em_up',
  dodge: 'dodge_survive',
  survive: 'dodge_survive',
  catch: 'catch_collect',
  collect: 'catch_collect',
  rhythm: 'rhythm_dash',
  geometry: 'rhythm_dash',
  dash: 'rhythm_dash',
};

const CAMERA_ALIASES: Record<string, ConcreteCameraView> = {
  side: 'side_scroller',
  top: 'top_down',
  pseudo: 'pseudo_3d_lanes',
  lane: 'pseudo_3d_lanes',
  behind: 'pseudo_3d_lanes',
  vertical: 'vertical_scroller',
};

const GRAPHICS_ALIASES: Record<string, ConcreteGraphicsStyle> = {
  pixel: 'pixel_art_8bit',
  '8bit': 'pixel_art_8bit',
  neon: 'neon_vector',
  vector: 'neon_vector',
  doodle: 'your_doodle',
  hand_drawn: 'your_doodle',
  sketch: 'your_doodle',
  flat: 'flat_minimal',
  minimal: 'flat_minimal',
  crt: 'retro_crt_arcade',
  retro: 'retro_crt_arcade',
  arcade: 'retro_crt_arcade',
  paper: 'paper_cutout',
  cutout: 'paper_cutout',
};

const COLOR_ALIASES: Record<string, ColorGradingFilter> = {
  synth: 'synthwave',
  game_boy: 'game_boy_green',
  gameboy: 'game_boy_green',
  pastel: 'pastel_dream',
  noir: 'noir_mono',
  mono: 'noir_mono',
  vapor: 'vaporwave_acid',
  acid: 'vaporwave_acid',
  comic: 'high_contrast_comic',
  contrast: 'high_contrast_comic',
};

const VIBE_ALIASES: Record<string, ConcreteVibeLevel> = {
  chill: 'chill_coherent',
  coherent: 'chill_coherent',
  silly: 'silly',
  unhinged: 'unhinged',
  brainrot: 'full_brainrot',
  meme: 'full_brainrot',
};

const DIFFICULTY_ALIASES: Record<string, ConcreteDifficultyLevel> = {
  zen: 'zen',
  easy: 'zen',
  chill: 'zen',
  normal: 'normal',
  medium: 'normal',
  sweaty: 'sweaty',
  hard: 'sweaty',
  speedrun: 'speedrun_ramp',
  ramp: 'speedrun_ramp',
};

export function sanitizeGameFilters(raw: unknown): GameFilters {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_GAME_FILTERS };
  }
  const src = raw as Record<string, unknown>;
  return {
    genre: matchEnum<GenreFilter>(src.genre, GENRE_FILTERS, 'auto', GENRE_ALIASES),
    cameraView: matchEnum<CameraViewFilter>(src.cameraView, CAMERA_VIEW_FILTERS, 'auto', CAMERA_ALIASES),
    graphicsStyle: matchEnum<GraphicsStyleFilter>(
      src.graphicsStyle,
      GRAPHICS_STYLE_FILTERS,
      'auto',
      GRAPHICS_ALIASES,
    ),
    colorGrading: matchEnum<ColorGradingFilter>(
      src.colorGrading,
      COLOR_GRADING_FILTERS,
      'auto',
      COLOR_ALIASES,
    ),
    vibe: matchEnum<VibeLevelFilter>(src.vibe, VIBE_LEVEL_FILTERS, 'auto', VIBE_ALIASES),
    difficulty: matchEnum<DifficultyFilter>(
      src.difficulty,
      DIFFICULTY_FILTERS,
      'auto',
      DIFFICULTY_ALIASES,
    ),
  };
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  return fallback;
}

export function sanitizeCropBox(raw: unknown): NormalizedCropBox | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const xNum = Number(src.x);
  const yNum = Number(src.y);
  const wNum = Number(src.w ?? src.width);
  const hNum = Number(src.h ?? src.height);
  if (![xNum, yNum, wNum, hNum].every(Number.isFinite)) return undefined;

  const w = clamp(wNum, 0.04, 1);
  const h = clamp(hNum, 0.04, 1);
  const x = clamp(xNum, 0, Math.max(0, 1 - w));
  const y = clamp(yNum, 0, Math.max(0, 1 - h));
  return { x: round3(x), y: round3(y), w: round3(w), h: round3(h) };
}

function sanitizeString(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function sanitizeStringArray(raw: unknown, fallback: string[], maxItems: number, maxItemLen: number): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const cleaned = raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.replace(/\s+/g, ' ').trim().slice(0, maxItemLen))
    .filter((v) => v.length > 0)
    .slice(0, maxItems);
  return cleaned.length > 0 ? cleaned : [...fallback];
}

function sanitizeEntityList(
  raw: unknown,
  fallback: GameEntitySpec[],
  maxItems = 6,
): GameEntitySpec[] {
  if (!Array.isArray(raw)) return fallback;
  const list: GameEntitySpec[] = [];
  for (const item of raw.slice(0, maxItems)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const src = item as Record<string, unknown>;
    const name = sanitizeString(src.name, '', 40);
    if (!name) continue;
    const cropBox = sanitizeCropBox(src.cropBox);
    list.push({
      name,
      fromImage: sanitizeString(src.fromImage, name, 60),
      behavior: sanitizeString(src.behavior, 'Moves across the arena toward the player', 140),
      spawnRule: sanitizeString(src.spawnRule, 'Spawns procedurally on a ramping timer', 120),
      visual: sanitizeString(src.visual, `Bold arcade silhouette of ${name}`, 120),
      ...(cropBox ? { cropBox } : {}),
    });
  }
  return list.length > 0 ? list : fallback;
}

const DEFAULT_PALETTE_BY_GRADE: Record<ColorGradingFilter, [string, string, string, string, string]> = {
  auto: ['#0b1020', '#22d3ee', '#f472b6', '#facc15', '#f8fafc'],
  synthwave: ['#120826', '#ff2a85', '#00f0ff', '#ffb800', '#f5e6ff'],
  game_boy_green: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f', '#cadc9f'],
  pastel_dream: ['#231942', '#ffafcc', '#a2d2ff', '#cdb4db', '#fff8f0'],
  noir_mono: ['#0a0a0c', '#26262b', '#737380', '#d4d4dc', '#fafafa'],
  vaporwave_acid: ['#160c28', '#39ff14', '#ff00ff', '#00ffff', '#fff34d'],
  high_contrast_comic: ['#111111', '#ff2e2e', '#ffe600', '#009dff', '#ffffff'],
};

const DEFAULT_CAMERA_BY_GENRE: Record<ConcreteGenre, ConcreteCameraView> = {
  endless_runner: 'pseudo_3d_lanes',
  lane_racer: 'pseudo_3d_lanes',
  one_tap_flyer: 'side_scroller',
  vertical_jumper: 'vertical_scroller',
  shoot_em_up: 'vertical_scroller',
  dodge_survive: 'top_down',
  catch_collect: 'top_down',
  rhythm_dash: 'side_scroller',
};

const DEFAULT_CONTROLS_BY_GENRE: Record<ConcreteGenre, { keyboard: string; touch: string; summary: string }> = {
  endless_runner: {
    keyboard: 'A/D or Left/Right to switch lanes, Space/Up to jump',
    touch: 'Swipe or tap left/right side to steer, swipe up to jump',
    summary: 'Left/Right lanes + Jump',
  },
  lane_racer: {
    keyboard: 'A/D or Left/Right to steer lanes, Space/Up for nitro hop',
    touch: 'Tap left/right half of screen to steer, double-tap for boost',
    summary: 'Steer lanes + Boost',
  },
  one_tap_flyer: {
    keyboard: 'Space, W, or Up Arrow to flap',
    touch: 'Tap anywhere to flap',
    summary: 'One-tap flap',
  },
  vertical_jumper: {
    keyboard: 'A/D or Left/Right to steer mid-air',
    touch: 'Drag or tap left/right side to steer',
    summary: 'Steer onto platforms',
  },
  shoot_em_up: {
    keyboard: 'WASD / Arrows to move (auto-fire, Space for burst)',
    touch: 'Drag to move & auto-fire',
    summary: 'Move & blast waves',
  },
  dodge_survive: {
    keyboard: 'WASD or Arrow keys to dodge',
    touch: 'Drag anywhere to weave through hazards',
    summary: 'Move & survive',
  },
  catch_collect: {
    keyboard: 'WASD or Left/Right to catch pickups & dodge hazards',
    touch: 'Drag or tap left/right to catch',
    summary: 'Catch & dodge',
  },
  rhythm_dash: {
    keyboard: 'Space / Up / W to jump over beats & spikes',
    touch: 'Tap anywhere to jump',
    summary: 'One-tap rhythm jump',
  },
};

const DIFFICULTY_DEFAULTS: Record<
  ConcreteDifficultyLevel,
  { startSpeed: number; speedRampPer10s: number; startSpawnRate: number; maxSpawnRate: number; lives: number }
> = {
  zen: { startSpeed: 180, speedRampPer10s: 12, startSpawnRate: 0.75, maxSpawnRate: 1.8, lives: 3 },
  normal: { startSpeed: 240, speedRampPer10s: 26, startSpawnRate: 1.0, maxSpawnRate: 2.8, lives: 1 },
  sweaty: { startSpeed: 300, speedRampPer10s: 38, startSpawnRate: 1.35, maxSpawnRate: 3.8, lives: 1 },
  speedrun_ramp: { startSpeed: 280, speedRampPer10s: 58, startSpawnRate: 1.25, maxSpawnRate: 4.6, lives: 1 },
};

const DEFAULT_ANNOUNCER_LINES: Record<ConcreteVibeLevel, string[]> = {
  chill_coherent: [
    'Smooth run!',
    'Clean dodge!',
    'Keeping the rhythm!',
    'Nice pickup!',
    'In the zone!',
    'Steady pace!',
  ],
  silly: [
    'WHOA, slick move!',
    'Not today, obstacle!',
    'Bloop! Bonus secured!',
    'Wobbly perfection!',
    'Zoomies activated!',
    'Wait, that actually worked?!',
  ],
  unhinged: [
    'ABSOLUTE CHAOS ENERGY!',
    'PHYSICS LEFT THE CHAT!',
    'UNSTOPPABLE GREMLIN MODE!',
    'DODGED BY ONE PIXEL!',
    'THE SCOREBOARD IS SCREAMING!',
    'PURE ARCADE MADNESS!',
  ],
  full_brainrot: [
    'MAXIMUM OVERDRIVE +999 AURA!',
    'ZERO THOUGHTS JUST VIBES!',
    'LOCKED IN BEYOND REALITY!',
    'CERTIFIED GOBLIN RUN!',
    'TURBO COMBO GO BRRRR!',
    'NO BRAKES ONLY SPEED!',
    'LEGENDARY CLIP MOMENT!',
  ],
};

/**
 * Validates and normalizes Stage 1 Game Director output into a complete, safe GameConcept.
 * Explicitly selected non-'auto' player filters ALWAYS override model choices.
 */
export function validateAndSanitizeGameConcept(
  raw: unknown,
  filtersInput?: Partial<GameFilters>,
): GameConcept {
  const filters = sanitizeGameFilters(filtersInput);
  const input = (raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw
    : {}) as Record<string, unknown>;

  const genre: ConcreteGenre =
    filters.genre !== 'auto'
      ? filters.genre
      : matchEnum<ConcreteGenre>(input.genre, CONCRETE_GENRES, 'endless_runner', GENRE_ALIASES);

  const cameraView: ConcreteCameraView =
    filters.cameraView !== 'auto'
      ? filters.cameraView
      : matchEnum<ConcreteCameraView>(
          input.cameraView,
          CONCRETE_CAMERA_VIEWS,
          DEFAULT_CAMERA_BY_GENRE[genre],
          CAMERA_ALIASES,
        );

  const vibe: ConcreteVibeLevel =
    filters.vibe !== 'auto'
      ? filters.vibe
      : matchEnum<ConcreteVibeLevel>(input.vibe, CONCRETE_VIBE_LEVELS, 'silly', VIBE_ALIASES);

  const difficulty: ConcreteDifficultyLevel =
    filters.difficulty !== 'auto'
      ? filters.difficulty
      : matchEnum<ConcreteDifficultyLevel>(
          input.difficulty,
          CONCRETE_DIFFICULTY_LEVELS,
          'normal',
          DIFFICULTY_ALIASES,
        );

  const rawArt = (input.artDirection && typeof input.artDirection === 'object'
    ? input.artDirection
    : {}) as Record<string, unknown>;

  const graphicsStyle: ConcreteGraphicsStyle =
    filters.graphicsStyle !== 'auto'
      ? filters.graphicsStyle
      : matchEnum<ConcreteGraphicsStyle>(
          rawArt.graphicsStyle,
          CONCRETE_GRAPHICS_STYLES,
          'your_doodle',
          GRAPHICS_ALIASES,
        );

  const colorGrading: ColorGradingFilter =
    filters.colorGrading !== 'auto'
      ? filters.colorGrading
      : matchEnum<ColorGradingFilter>(
          rawArt.colorGrading,
          COLOR_GRADING_FILTERS,
          'auto',
          COLOR_ALIASES,
        );

  const defaultPalette = DEFAULT_PALETTE_BY_GRADE[colorGrading];
  const rawPalette = Array.isArray(rawArt.palette) ? rawArt.palette : [];
  const palette: [string, string, string, string, string] =
    filters.colorGrading !== 'auto'
      ? [...defaultPalette]
      : [
          sanitizeHexColor(rawPalette[0], defaultPalette[0]),
          sanitizeHexColor(rawPalette[1], defaultPalette[1]),
          sanitizeHexColor(rawPalette[2], defaultPalette[2]),
          sanitizeHexColor(rawPalette[3], defaultPalette[3]),
          sanitizeHexColor(rawPalette[4], defaultPalette[4]),
        ];

  const title = sanitizeString(input.title, 'Snap Arcade Rush', 32);
  const tagline = sanitizeString(
    input.tagline,
    'Dodge, collect, and survive as long as you can!',
    80,
  );
  const detectedSubjects = sanitizeStringArray(
    input.detectedSubjects,
    ['Captured Hero', 'Scene Obstacle', 'Arcade Arena'],
    10,
    48,
  );
  const whyThisGame = sanitizeString(
    input.whyThisGame,
    `Inspired directly by ${detectedSubjects[0]} from your image.`,
    180,
  );

  const rawPlayer = (input.player && typeof input.player === 'object'
    ? input.player
    : {}) as Record<string, unknown>;
  const playerCrop = sanitizeCropBox(rawPlayer.cropBox) ?? { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  const player = {
    name: sanitizeString(rawPlayer.name, detectedSubjects[0] || 'Snap Hero', 36),
    fromImage: sanitizeString(rawPlayer.fromImage, detectedSubjects[0] || 'Center subject', 60),
    look: sanitizeString(rawPlayer.look, 'Cutout hero sprite with glowing outline', 120),
    abilities: sanitizeStringArray(rawPlayer.abilities, ['Quick dodge', 'Turbo combo'], 4, 48),
    cropBox: playerCrop,
  };

  const defaultControls = DEFAULT_CONTROLS_BY_GENRE[genre];
  const rawControls = (input.controls && typeof input.controls === 'object'
    ? input.controls
    : {}) as Record<string, unknown>;
  const controls = {
    keyboard: sanitizeString(rawControls.keyboard, defaultControls.keyboard, 100),
    touch: sanitizeString(rawControls.touch, defaultControls.touch, 100),
    summary: sanitizeString(rawControls.summary, defaultControls.summary, 60),
  };

  const obstacles = sanitizeEntityList(input.obstacles, [
    {
      name: detectedSubjects[1] ? `Rogue ${detectedSubjects[1]}` : 'Hazard Block',
      fromImage: detectedSubjects[1] || 'Scene background element',
      behavior: 'Approaches steadily and ends the run on direct impact',
      spawnRule: 'Spawns in escalating patterns as speed increases',
      visual: 'High-contrast warning silhouette cut from scene',
      cropBox: { x: 0.62, y: 0.52, w: 0.28, h: 0.3 },
    },
  ]);

  const collectibles = sanitizeEntityList(input.collectibles, [
    {
      name: 'Spark Token',
      fromImage: 'Bright accent from image',
      behavior: 'Bobs invitingly and awards bonus points + combo charge',
      spawnRule: 'Spawns in risk/reward arcs along the safe path',
      visual: 'Glowing spinning arcade star',
    },
  ]);

  const powerUps = sanitizeEntityList(input.powerUps, [
    {
      name: 'Hyper Shield',
      fromImage: 'Energy aura',
      behavior: 'Absorbs one collision and boosts score multiplier briefly',
      spawnRule: 'Spawns every 12-18 seconds',
      visual: 'Pulsing neon ring pickup',
    },
  ]);

  const enemies = sanitizeEntityList(input.enemies, [], 4);

  const diffPreset = DIFFICULTY_DEFAULTS[difficulty];
  const rawDiff = (input.difficultyCurve && typeof input.difficultyCurve === 'object'
    ? input.difficultyCurve
    : {}) as Record<string, unknown>;
  const rawMilestones = Array.isArray(rawDiff.milestones) ? rawDiff.milestones : [];
  const milestones = rawMilestones
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .slice(0, 6)
    .map((m, idx) => ({
      atSeconds: Math.round(clamp(Number(m.atSeconds) || idx * 25, 0, 300)),
      description: sanitizeString(m.description, 'Speed and density increase', 100),
    }));

  const difficultyCurve = {
    startSpeed:
      filters.difficulty !== 'auto'
        ? diffPreset.startSpeed
        : Math.round(clamp(Number(rawDiff.startSpeed) || diffPreset.startSpeed, 120, 480)),
    speedRampPer10s:
      filters.difficulty !== 'auto'
        ? diffPreset.speedRampPer10s
        : Math.round(clamp(Number(rawDiff.speedRampPer10s) || diffPreset.speedRampPer10s, 5, 85)),
    startSpawnRate:
      filters.difficulty !== 'auto'
        ? diffPreset.startSpawnRate
        : round3(clamp(Number(rawDiff.startSpawnRate) || diffPreset.startSpawnRate, 0.4, 3.0)),
    maxSpawnRate:
      filters.difficulty !== 'auto'
        ? diffPreset.maxSpawnRate
        : round3(clamp(Number(rawDiff.maxSpawnRate) || diffPreset.maxSpawnRate, 1.0, 6.0)),
    lives:
      filters.difficulty !== 'auto'
        ? diffPreset.lives
        : Math.round(clamp(Number(rawDiff.lives) || diffPreset.lives, 1, 5)),
    milestones:
      milestones.length > 0
        ? milestones
        : [
            { atSeconds: 0, description: 'Warm-up pace with single hazards' },
            { atSeconds: 20, description: 'Faster spawns and tighter patterns' },
            { atSeconds: 45, description: 'Double-threat waves and bonus combos' },
            { atSeconds: 90, description: 'Overdrive survival chaos' },
          ],
  };

  const rawScoring = (input.scoring && typeof input.scoring === 'object'
    ? input.scoring
    : {}) as Record<string, unknown>;
  const rawScoreMilestones = Array.isArray(rawScoring.milestones) ? rawScoring.milestones : [];
  const scoreMilestones = rawScoreMilestones
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .slice(0, 6)
    .map((m, idx) => ({
      score: Math.round(clamp(Number(m.score) || (idx + 1) * 500, 50, 100_000)),
      callout: sanitizeString(m.callout, 'MILESTONE REACHED!', 48),
    }));

  const scoring = {
    pointsPerSecond: Math.round(clamp(Number(rawScoring.pointsPerSecond) || 15, 5, 100)),
    pickupPoints: Math.round(clamp(Number(rawScoring.pickupPoints) || 50, 10, 500)),
    comboRule: sanitizeString(
      rawScoring.comboRule,
      'Consecutive pickups build up to a 4x score multiplier',
      100,
    ),
    milestones:
      scoreMilestones.length > 0
        ? scoreMilestones
        : [
            { score: 250, callout: 'WARMING UP!' },
            { score: 1000, callout: 'ARCADE ACE!' },
            { score: 2500, callout: 'UNSTOPPABLE!' },
          ],
  };

  const shakeDefault: ScreenShakeIntensity =
    vibe === 'full_brainrot'
      ? 'max'
      : vibe === 'unhinged'
        ? 'high'
        : vibe === 'chill_coherent'
          ? 'low'
          : 'medium';
  const screenShake: ScreenShakeIntensity =
    filters.vibe !== 'auto'
      ? shakeDefault
      : matchEnum<ScreenShakeIntensity>(
          rawArt.screenShake,
          ['low', 'medium', 'high', 'max'] as const,
          shakeDefault,
        );

  const rawCrops = Array.isArray(rawArt.imageCrops) ? rawArt.imageCrops : [];
  const imageCrops: ImageCropSpec[] = [];
  for (let i = 0; i < Math.min(rawCrops.length, 8); i++) {
    const item = rawCrops[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const src = item as Record<string, unknown>;
    const box = sanitizeCropBox(src.box ?? src);
    if (!box) continue;
    const role = matchEnum<ImageCropSpec['role']>(
      src.role,
      ['player', 'obstacle', 'collectible', 'powerUp', 'enemy', 'background'] as const,
      i === 0 ? 'player' : 'obstacle',
    );
    imageCrops.push({
      id: sanitizeString(src.id, `crop_${i + 1}`, 32).replace(/[^a-zA-Z0-9_-]/g, '_'),
      role,
      label: sanitizeString(src.label, role, 40),
      box,
    });
  }
  if (!imageCrops.some((c) => c.role === 'player')) {
    imageCrops.unshift({
      id: 'player_crop',
      role: 'player',
      label: player.name,
      box: playerCrop,
    });
  }
  if (!imageCrops.some((c) => c.role === 'obstacle')) {
    imageCrops.push({
      id: 'obstacle_crop',
      role: 'obstacle',
      label: obstacles[0].name,
      box: obstacles[0].cropBox ?? { x: 0.62, y: 0.52, w: 0.28, h: 0.3 },
    });
  }

  const artDirection: ArtDirectionSpec = {
    graphicsStyle,
    colorGrading,
    palette,
    backgroundLayers: sanitizeStringArray(
      rawArt.backgroundLayers,
      ['Blurred photo horizon', 'Parallax speed stripes', 'Foreground sparkles'],
      4,
      64,
    ),
    particles: sanitizeString(rawArt.particles, 'Neon sparks and dust trails', 80),
    screenShake,
    imageCrops,
  };

  const rawAudio = (input.audioVibe && typeof input.audioVibe === 'object'
    ? input.audioVibe
    : {}) as Record<string, unknown>;
  const audioVibe = {
    music: sanitizeString(rawAudio.music, 'Upbeat chiptune pulse bassline', 90),
    sfx: sanitizeString(rawAudio.sfx, 'Crisp retro synth jumps, chimes, and crash thumps', 90),
  };

  let announcerLines = sanitizeStringArray(
    input.announcerLines,
    DEFAULT_ANNOUNCER_LINES[vibe],
    10,
    72,
  );
  if (announcerLines.length < 6) {
    const extras = DEFAULT_ANNOUNCER_LINES[vibe];
    for (const line of extras) {
      if (announcerLines.length >= 6) break;
      if (!announcerLines.includes(line)) announcerLines.push(line);
    }
  }

  const gameOverText = sanitizeString(input.gameOverText, 'WIPEOUT! TAP TO GO AGAIN!', 64);

  const deathLines: Record<string, string> = {};
  if (input.deathLines && typeof input.deathLines === 'object' && !Array.isArray(input.deathLines)) {
    for (const [k, v] of Object.entries(input.deathLines as Record<string, unknown>).slice(0, 12)) {
      if (typeof v === 'string' && v.trim()) {
        deathLines[k.trim().slice(0, 40)] = v.trim().slice(0, 90);
      }
    }
  }
  for (const obs of obstacles) {
    if (!deathLines[obs.name]) {
      deathLines[obs.name] = `Flattened by ${obs.name}!`;
    }
  }

  return {
    title,
    tagline,
    detectedSubjects,
    genre,
    cameraView,
    whyThisGame,
    player,
    controls,
    obstacles,
    collectibles,
    powerUps,
    enemies,
    difficultyCurve,
    scoring,
    artDirection,
    audioVibe,
    announcerLines,
    gameOverText,
    deathLines,
    vibe,
    difficulty,
  };
}

export class UnsafeGameHtmlError extends Error {
  public readonly code = 'UNSAFE_GAME_HTML';
  public readonly reason: string;

  constructor(reason: string) {
    super(`Unsafe or invalid game HTML: ${reason}`);
    this.name = 'UnsafeGameHtmlError';
    this.reason = reason;
  }
}

/**
 * Strips markdown code fences and stray leading/trailing prose around an HTML document.
 */
export function stripHtmlFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const fenceMatch = trimmed.match(/```(?:html|htm)?\s*([\s\S]*?)```/i);
  let candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  const docIdx = candidate.search(/<!doctype\s+html/i);
  const htmlIdx = candidate.search(/<html\b/i);
  const startIdx = docIdx !== -1 ? docIdx : htmlIdx;
  if (startIdx > 0) {
    candidate = candidate.slice(startIdx);
  }
  const endMatch = candidate.match(/<\/html\s*>/i);
  if (endMatch && endMatch.index !== undefined) {
    candidate = candidate.slice(0, endMatch.index + endMatch[0].length);
  }
  return candidate.trim();
}

const DISALLOWED_HTML_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  {
    re: /<script\b[^>]*\bsrc\s*=/i,
    reason: 'external <script src="..."> tags are forbidden',
  },
  {
    re: /<(?:img|audio|video|source|iframe|embed|object|track|input)\b[^>]*\bsrc\s*=\s*['"]?\s*(?:https?:|\/\/)/i,
    reason: 'external network src URLs are forbidden',
  },
  {
    re: /<(?:link|a|area)\b[^>]*\bhref\s*=\s*['"]?\s*(?:https?:|\/\/)/i,
    reason: 'external network href URLs are forbidden',
  },
  {
    re: /<form\b/i,
    reason: '<form> tags are forbidden',
  },
  {
    re: /<link\b/i,
    reason: '<link> tags are forbidden',
  },
  {
    re: /<iframe\b/i,
    reason: 'nested <iframe> tags are forbidden',
  },
  {
    re: /<base\b/i,
    reason: '<base> tags are forbidden',
  },
  {
    re: /<meta\b[^>]*http-equiv\s*=\s*['"]?refresh['"]?/i,
    reason: 'meta refresh redirects are forbidden',
  },
  {
    re: /@import\s+(?:url\s*\()?['"]?\s*(?:https?:|\/\/)/i,
    reason: 'external CSS @import rules are forbidden',
  },
  {
    re: /url\s*\(\s*['"]?\s*(?:https?:|\/\/)/i,
    reason: 'external CSS url() resources are forbidden',
  },
  {
    re: /\bfetch\s*\(/,
    reason: 'network fetch() calls are forbidden',
  },
  {
    re: /\bXMLHttpRequest\b/,
    reason: 'XMLHttpRequest network calls are forbidden',
  },
  {
    re: /\bnew\s+WebSocket\s*\(/,
    reason: 'WebSocket connections are forbidden',
  },
  {
    re: /\bnew\s+EventSource\s*\(/,
    reason: 'EventSource connections are forbidden',
  },
  {
    re: /\bnavigator\s*\.\s*sendBeacon\s*\(/,
    reason: 'navigator.sendBeacon calls are forbidden',
  },
  {
    re: /\bimportScripts\s*\(/,
    reason: 'importScripts calls are forbidden',
  },
];

/**
 * Strips fences and verifies that generated game HTML is self-contained and has no
 * external script/src/network URLs. Throws UnsafeGameHtmlError if rejected.
 */
export function assertSafeGameHtml(rawHtml: string): string {
  const html = stripHtmlFences(rawHtml);
  if (!html || html.length < 80) {
    throw new UnsafeGameHtmlError('HTML output is empty or too short');
  }
  if (!/<script\b/i.test(html)) {
    throw new UnsafeGameHtmlError('HTML output does not contain an inline <script>');
  }
  if (!/<canvas\b/i.test(html) && !/createElement\s*\(\s*['"]canvas['"]\s*\)/i.test(html)) {
    throw new UnsafeGameHtmlError('HTML output does not contain a <canvas> element');
  }

  for (const rule of DISALLOWED_HTML_PATTERNS) {
    if (rule.re.test(html)) {
      throw new UnsafeGameHtmlError(rule.reason);
    }
  }

  return html;
}

function serializeForInlineScript(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\//g, '\\u002f')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Validates game HTML, enforces the strict network-blocking CSP meta tag, and injects
 * `window.SNAP_IMAGE` plus a host error-forwarding bootstrap BEFORE any game script executes.
 */
export function prepareSandboxedGameHtml(rawHtml: string, snapImageDataUrl = ''): string {
  let html = assertSafeGameHtml(rawHtml);

  const safeImage =
    typeof snapImageDataUrl === 'string' && VALID_DATA_IMAGE_RE.test(snapImageDataUrl.trim())
      ? snapImageDataUrl.trim()
      : '';

  // Remove any model-provided CSP meta tags so only our strict host CSP applies
  html = html.replace(
    /<meta\b[^>]*http-equiv\s*=\s*['"]?content-security-policy['"]?[^>]*>/gi,
    '',
  );

  const cspMetaTag = `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP_POLICY}">`;
  const bootstrapScript = `<script>(function(){window.SNAP_IMAGE=${serializeForInlineScript(safeImage)};window.addEventListener('error',function(e){try{parent.postMessage({type:'snap:error',message:(e&&e.message)||'Runtime error',stack:e&&e.error&&e.error.stack?String(e.error.stack):''},'*');}catch(_){}});window.addEventListener('unhandledrejection',function(e){try{var r=e&&e.reason;parent.postMessage({type:'snap:error',message:r&&r.message?String(r.message):String(r||'Unhandled rejection'),stack:r&&r.stack?String(r.stack):''},'*');}catch(_){}});})();</script>`;
  const injectionBlock = `\n${cspMetaTag}\n${bootstrapScript}\n`;

  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (match) => `${match}${injectionBlock}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, (match) => `${match}<head>${injectionBlock}</head>`);
  }
  return `<!DOCTYPE html><html><head>${injectionBlock}</head><body>${html}</body></html>`;
}
