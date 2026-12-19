import {
  DEFAULT_GAME_RULES,
  GAME_ROLES,
  ROLE_DEFAULT_COLORS,
  SURFACE_KINDS,
  SURFACE_SOURCES,
  type DoodleStroke,
  type GameRole,
  type GameRules,
  type LevelObject,
  type Point2D,
  type SurfaceKind,
  type SurfaceSegment,
  type SurfaceSource,
} from './types.js';

const DEFAULT_REF_W = 960;
const DEFAULT_REF_H = 540;
const MAX_WALKABLE_SLOPE_RATIO = 2.4; // ~67.4 degrees from horizontal

function clampVal(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function isSafeColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed;
  }
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

/**
 * Validates and sanitizes raw stroke arrays from untrusted clients.
 */
export function sanitizeStrokes(raw: unknown): DoodleStroke[] {
  if (!Array.isArray(raw)) return [];

  const result: DoodleStroke[] = [];
  for (let i = 0; i < Math.min(raw.length, 80); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const src = item as Record<string, unknown>;
    if (!Array.isArray(src.points) || src.points.length === 0) continue;

    const points: Point2D[] = [];
    const maxPts = Math.min(src.points.length, 400);
    for (let j = 0; j < maxPts; j++) {
      const pt = src.points[j];
      if (!pt || typeof pt !== 'object') continue;
      const p = pt as Record<string, unknown>;
      const x = Number(p.x);
      const y = Number(p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push({
        x: round4(clampVal(x, 0.005, 0.995)),
        y: round4(clampVal(y, 0.005, 0.995)),
      });
    }
    if (points.length === 0) continue;

    const role: GameRole | undefined =
      typeof src.role === 'string' && (GAME_ROLES as readonly string[]).includes(src.role)
        ? (src.role as GameRole)
        : undefined;

    const defaultColor = role ? ROLE_DEFAULT_COLORS[role] : ROLE_DEFAULT_COLORS.platform;
    const color = isSafeColor(src.color, defaultColor);
    const width = round4(clampVal(Number(src.width) || 0.024, 0.008, 0.06));
    const rawId = typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `stroke_${i + 1}`;
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);

    result.push({
      id,
      points,
      color,
      width,
      ...(role ? { role } : {}),
    });
  }

  return result;
}

/**
 * Validates and sanitizes raw SurfaceSegment arrays.
 */
export function sanitizeSurfaces(raw: unknown): SurfaceSegment[] {
  if (!Array.isArray(raw)) return [];

  const result: SurfaceSegment[] = [];
  for (let i = 0; i < Math.min(raw.length, 400); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const src = item as Record<string, unknown>;
    const x1 = Number(src.x1);
    const y1 = Number(src.y1);
    const x2 = Number(src.x2);
    const y2 = Number(src.y2);
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      continue;
    }

    const source: SurfaceSource =
      typeof src.source === 'string' && (SURFACE_SOURCES as readonly string[]).includes(src.source)
        ? (src.source as SurfaceSource)
        : 'stroke';
    const kind: SurfaceKind =
      typeof src.kind === 'string' && (SURFACE_KINDS as readonly string[]).includes(src.kind)
        ? (src.kind as SurfaceKind)
        : 'solid';

    const defaultColor =
      kind === 'hazard'
        ? ROLE_DEFAULT_COLORS.hazard
        : kind === 'trampoline'
          ? ROLE_DEFAULT_COLORS.trampoline
          : ROLE_DEFAULT_COLORS.platform;

    result.push({
      id:
        typeof src.id === 'string' && src.id.trim()
          ? src.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)
          : `surf_${i + 1}`,
      x1: round4(clampVal(x1, 0.005, 0.995)),
      y1: round4(clampVal(y1, 0.005, 0.995)),
      x2: round4(clampVal(x2, 0.005, 0.995)),
      y2: round4(clampVal(y2, 0.005, 0.995)),
      thickness: round4(clampVal(Number(src.thickness) || 0.022, 0.008, 0.06)),
      color: isSafeColor(src.color, defaultColor),
      source,
      kind,
      ...(typeof src.strokeId === 'string' && src.strokeId.trim()
        ? { strokeId: src.strokeId.trim().slice(0, 48) }
        : {}),
    });
  }

  return result;
}

/**
 * Closest point on segment AB to point P, plus squared Euclidean distance.
 */
export function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { x: number; y: number; t: number; distSq: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-12) {
    const dx = px - ax;
    const dy = py - ay;
    return { x: ax, y: ay, t: 0, distSq: dx * dx + dy * dy };
  }
  const t = clampVal(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  const dx = px - cx;
  const dy = py - cy;
  return { x: cx, y: cy, t, distSq: dx * dx + dy * dy };
}

export function distancePointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  return Math.sqrt(closestPointOnSegment(px, py, ax, ay, bx, by).distSq);
}

/**
 * Ramer-Douglas-Peucker polyline simplification in normalized coordinates.
 */
export function simplifyPolyline(points: Point2D[], epsilon = 0.006): Point2D[] {
  if (points.length <= 2) return points.map((p) => ({ ...p }));

  let maxDist = 0;
  let splitIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = distancePointToSegment(points[i].x, points[i].y, first.x, first.y, last.x, last.y);
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPolyline(points.slice(0, splitIdx + 1), epsilon);
    const right = simplifyPolyline(points.slice(splitIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }

  return [{ ...first }, { ...last }];
}

function strokeRoleToSurfaceKind(role?: GameRole): SurfaceKind {
  if (role === 'hazard') return 'hazard';
  if (role === 'trampoline') return 'trampoline';
  return 'solid';
}

/**
 * Converts raw user doodle strokes (polylines) into solid/bouncy/hazard thick-line
 * collision SurfaceSegments while preserving slopes, curves, roofs, and wheel arches.
 */
export function strokesToSurfaces(
  strokes: DoodleStroke[],
  options: { epsilon?: number; maxSegments?: number } = {},
): SurfaceSegment[] {
  const maxSegments = options.maxSegments ?? 320;
  let epsilon = options.epsilon ?? 0.006;

  const build = (eps: number): SurfaceSegment[] => {
    const surfaces: SurfaceSegment[] = [];
    for (let sIdx = 0; sIdx < strokes.length; sIdx++) {
      const stroke = strokes[sIdx];
      if (!stroke.points || stroke.points.length === 0) continue;

      const kind = strokeRoleToSurfaceKind(stroke.role);
      const thickness = round4(clampVal(stroke.width || 0.024, 0.012, 0.05));
      const simplified = simplifyPolyline(stroke.points, eps);

      // Compute total length of the simplified polyline
      let totalLen = 0;
      for (let i = 0; i < simplified.length - 1; i++) {
        totalLen += Math.hypot(
          simplified[i + 1].x - simplified[i].x,
          simplified[i + 1].y - simplified[i].y,
        );
      }

      // Single tap / tiny dot becomes a small standable pad
      if (simplified.length === 1 || totalLen < 0.008) {
        const pt = simplified[0];
        const halfPad = 0.018;
        surfaces.push({
          id: `${stroke.id}_pad`,
          x1: round4(clampVal(pt.x - halfPad, 0.005, 0.995)),
          y1: round4(clampVal(pt.y, 0.005, 0.995)),
          x2: round4(clampVal(pt.x + halfPad, 0.005, 0.995)),
          y2: round4(clampVal(pt.y, 0.005, 0.995)),
          thickness,
          color: stroke.color,
          source: 'stroke',
          kind,
          strokeId: stroke.id,
        });
        continue;
      }

      for (let i = 0; i < simplified.length - 1; i++) {
        const a = simplified[i];
        const b = simplified[i + 1];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 0.003) continue;
        surfaces.push({
          id: `${stroke.id}_seg_${i}`,
          x1: round4(a.x),
          y1: round4(a.y),
          x2: round4(b.x),
          y2: round4(b.y),
          thickness,
          color: stroke.color,
          source: 'stroke',
          kind,
          strokeId: stroke.id,
        });
      }
    }
    return surfaces;
  };

  let surfaces = build(epsilon);
  while (surfaces.length > maxSegments && epsilon < 0.04) {
    epsilon *= 1.45;
    surfaces = build(epsilon);
  }
  return surfaces.slice(0, maxSegments);
}

/**
 * Computes a concise spatial summary of user doodle strokes so Claude Vision knows
 * the exact normalized coordinates of the drawn shapes (bounds, leftmost, highest, loops).
 */
export function describeStrokesForVisionPrompt(strokes: DoodleStroke[]): string {
  if (strokes.length === 0) return '';

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  let leftmostPt: Point2D | null = null;
  let highestPt: Point2D | null = null;

  const strokeSummaries: Array<{
    area: number;
    text: string;
  }> = [];

  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (s.points.length === 0) continue;
    let sMinX = 1;
    let sMaxX = 0;
    let sMinY = 1;
    let sMaxY = 0;
    let len = 0;

    for (let j = 0; j < s.points.length; j++) {
      const p = s.points[j];
      if (p.x < sMinX) sMinX = p.x;
      if (p.x > sMaxX) sMaxX = p.x;
      if (p.y < sMinY) sMinY = p.y;
      if (p.y > sMaxY) sMaxY = p.y;

      if (s.role !== 'hazard') {
        if (!leftmostPt || p.x < leftmostPt.x) leftmostPt = p;
        if (!highestPt || p.y < highestPt.y) highestPt = p;
      }

      if (j > 0) {
        len += Math.hypot(p.x - s.points[j - 1].x, p.y - s.points[j - 1].y);
      }
    }

    if (sMinX < minX) minX = sMinX;
    if (sMaxX > maxX) maxX = sMaxX;
    if (sMinY < minY) minY = sMinY;
    if (sMaxY > maxY) maxY = sMaxY;

    const first = s.points[0];
    const last = s.points[s.points.length - 1];
    const endDist = Math.hypot(last.x - first.x, last.y - first.y);
    const isClosedLoop = s.points.length >= 6 && len > 0.08 && endDist < Math.max(0.06, len * 0.2);

    const w = sMaxX - sMinX;
    const h = sMaxY - sMinY;
    const shapeHint = isClosedLoop
      ? 'closed-loop'
      : w > h * 2.2
        ? 'horizontal-line'
        : h > w * 2.2
          ? 'vertical-line'
          : 'curved/sloped';

    strokeSummaries.push({
      area: Math.max(len, w + h),
      text: `S${i + 1}[${s.role || 'solid'} ${shapeHint} box=(${sMinX.toFixed(2)},${sMinY.toFixed(2)}..${sMaxX.toFixed(2)},${sMaxY.toFixed(2)})]`,
    });
  }

  strokeSummaries.sort((a, b) => b.area - a.area);
  const topLines = strokeSummaries
    .slice(0, 14)
    .map((s) => s.text)
    .join('; ');

  const leftStr = leftmostPt ? `(${leftmostPt.x.toFixed(2)}, ${leftmostPt.y.toFixed(2)})` : '(0.12, 0.72)';
  const highStr = highestPt ? `(${highestPt.x.toFixed(2)}, ${highestPt.y.toFixed(2)})` : '(0.75, 0.25)';

  return (
    `Captured user doodle geometry (${strokes.length} strokes, normalized 0..1): ` +
    `drawing bounds x=[${minX.toFixed(2)}..${maxX.toFixed(2)}], y=[${minY.toFixed(2)}..${maxY.toFixed(2)}]; ` +
    `leftmost walkable point=${leftStr}; highest point=${highStr}. ` +
    `Key strokes: ${topLines}.`
  );
}

/**
 * Returns true if a segment can be walked along (slope <= ~67 degrees from horizontal).
 */
export function isWalkableSlope(seg: SurfaceSegment, worldW = DEFAULT_REF_W, worldH = DEFAULT_REF_H): boolean {
  if (seg.kind === 'hazard') return false;
  const dx = Math.abs(seg.x2 - seg.x1) * worldW;
  const dy = Math.abs(seg.y2 - seg.y1) * worldH;
  if (dx < 1) return false;
  return dy / dx <= MAX_WALKABLE_SLOPE_RATIO;
}

/**
 * Finds the nearest point on any walkable SurfaceSegment to the target point.
 */
export function findNearestWalkableSurfacePoint(
  pt: Point2D,
  surfaces: SurfaceSegment[],
): { point: Point2D; dist: number; segment: SurfaceSegment } | null {
  let best: { point: Point2D; dist: number; segment: SurfaceSegment } | null = null;
  for (const seg of surfaces) {
    if (seg.kind === 'hazard') continue;
    const hit = closestPointOnSegment(pt.x, pt.y, seg.x1, seg.y1, seg.x2, seg.y2);
    const dist = Math.sqrt(hit.distSq);
    if (!best || dist < best.dist) {
      best = { point: { x: hit.x, y: hit.y }, dist, segment: seg };
    }
  }
  return best;
}

/**
 * Finds the top walkable surface directly below a point (x, y), considering both
 * SurfaceSegments and walkable LevelObjects.
 */
export function findSupportingSurfaceBelow(
  x: number,
  y: number,
  surfaces: SurfaceSegment[],
  objects: LevelObject[],
  maxDrop = 0.55,
): { y: number; isTrampoline: boolean } | null {
  let bestY = Infinity;
  let bestTrampoline = false;

  for (const seg of surfaces) {
    if (seg.kind === 'hazard') continue;
    const lx = Math.min(seg.x1, seg.x2);
    const rx = Math.max(seg.x1, seg.x2);
    const pad = 0.025;
    if (x < lx - pad || x > rx + pad) continue;

    let surfY: number;
    if (rx - lx < 0.002) {
      surfY = Math.min(seg.y1, seg.y2) - seg.thickness * 0.5;
    } else {
      const t = clampVal((x - seg.x1) / (seg.x2 - seg.x1), 0, 1);
      surfY = seg.y1 + t * (seg.y2 - seg.y1) - seg.thickness * 0.5;
    }

    if (surfY >= y - 0.015 && surfY - y <= maxDrop && surfY < bestY) {
      bestY = surfY;
      bestTrampoline = seg.kind === 'trampoline';
    }
  }

  for (const obj of objects) {
    if (obj.gameRole !== 'platform' && obj.gameRole !== 'moving_platform' && obj.gameRole !== 'trampoline') {
      continue;
    }
    if (x < obj.x - 0.015 || x > obj.x + obj.w + 0.015) continue;
    if (obj.y >= y - 0.015 && obj.y - y <= maxDrop && obj.y < bestY) {
      bestY = obj.y;
      bestTrampoline = obj.gameRole === 'trampoline';
    }
  }

  if (!Number.isFinite(bestY)) return null;
  return { y: bestY, isTrampoline: bestTrampoline };
}

export interface JumpArcOptions {
  rules?: GameRules;
  worldW?: number;
  worldH?: number;
  fromTrampoline?: boolean;
  /** Conservative safety factor (< 1) so verified jumps feel comfortable, not pixel-perfect. */
  safetyMargin?: number;
}

/**
 * Physics-based parabolic jump-arc reachability check between two normalized points.
 * Accounts for single + multi-jump (`maxJumps`), horizontal `moveSpeed`, `gravity`,
 * `jumpForce`, and optional trampoline launch boost.
 */
export function canJumpBetween(
  from: Point2D,
  to: Point2D,
  options: JumpArcOptions = {},
): boolean {
  const rules = options.rules ?? DEFAULT_GAME_RULES;
  const W = options.worldW ?? DEFAULT_REF_W;
  const H = options.worldH ?? DEFAULT_REF_H;
  const margin = options.safetyMargin ?? 0.8;

  const dxPx = Math.abs(to.x - from.x) * W;
  // Positive dyUpPx means `to` is HIGHER on screen than `from` (smaller y)
  const dyUpPx = (from.y - to.y) * H;

  // Immediate walk/step-up reach
  if (dxPx <= 32 && dyUpPx <= 24) return true;

  const g = Math.max(80, rules.gravity);
  const v1 = rules.jumpForce * (options.fromTrampoline ? Math.max(1.45, rules.bounciness) : 1.0);
  const airJumps = Math.max(0, Math.min(rules.maxJumps - 1, 2));
  const vAir = rules.jumpForce * 0.9;

  // Maximum upward apex achievable with first jump + available air jumps
  const h1 = (v1 * v1) / (2 * g);
  const hAir = airJumps * ((vAir * vAir) / (2 * g));
  const maxUpPx = (h1 + hAir) * margin;

  if (dyUpPx > maxUpPx) {
    return false;
  }

  // Compute total airborne time for the trajectory reaching `to`
  const tUp = v1 / g + airJumps * (vAir / g) * 0.85;
  const peakHeight = h1 + hAir;
  const dropFromPeak = Math.max(0, peakHeight - dyUpPx);
  const tDown = Math.sqrt((2 * dropFromPeak) / g);
  const totalFlightTime = (tUp + tDown) * margin;

  // Player body width gives a small horizontal landing allowance
  const maxHorizPx = rules.moveSpeed * totalFlightTime + 26;
  return dxPx <= maxHorizPx;
}

interface NavNode {
  x: number;
  y: number;
  isTrampoline: boolean;
  strokeId?: string;
  segId?: string;
  portalId?: string;
}

export interface ReachabilityResult {
  reachable: boolean;
  bestReachableNode: Point2D;
  visitedCount: number;
}

/**
 * Verifies whether `goal` is reachable from `spawn` via walking along surfaces,
 * parabolic jump arcs across surfaces/objects, trampolines, and portals.
 */
export function isGoalReachable(
  spawn: Point2D,
  goal: Point2D,
  surfaces: SurfaceSegment[],
  objects: LevelObject[],
  options: JumpArcOptions & { allowFloor?: boolean } = {},
): ReachabilityResult {
  const W = options.worldW ?? DEFAULT_REF_W;
  const H = options.worldH ?? DEFAULT_REF_H;
  const allowFloor = options.allowFloor ?? true;

  const nodes: NavNode[] = [];

  // 1. Start node: where the player lands directly below spawn (or spawn itself / safe floor)
  const spawnSupport = findSupportingSurfaceBelow(spawn.x, spawn.y, surfaces, objects, 0.65);
  const startNode: NavNode = {
    x: spawn.x,
    y: spawnSupport ? spawnSupport.y : allowFloor ? 0.95 : spawn.y,
    isTrampoline: spawnSupport?.isTrampoline ?? false,
  };
  nodes.push(startNode);

  // 2. Sample walkable anchor points along every non-hazard SurfaceSegment
  const strokeOrderGroups = new Map<string, number[]>();
  for (const seg of surfaces) {
    if (seg.kind === 'hazard') continue;
    const isTrampoline = seg.kind === 'trampoline';
    const walkable = isWalkableSlope(seg, W, H);
    const halfT = seg.thickness * 0.5;

    if (!walkable) {
      // Steep/vertical segment: player can still land on its top cap
      const topX = seg.y1 <= seg.y2 ? seg.x1 : seg.x2;
      const topY = Math.min(seg.y1, seg.y2) - halfT;
      nodes.push({ x: topX, y: clampVal(topY, 0.04, 0.97), isTrampoline, segId: seg.id });
      continue;
    }

    const segLen = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
    const steps = Math.max(1, Math.min(8, Math.ceil(segLen / 0.09)));
    const groupKey = seg.strokeId || seg.id;
    let group = strokeOrderGroups.get(groupKey);
    if (!group) {
      group = [];
      strokeOrderGroups.set(groupKey, group);
    }

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const nx = seg.x1 + t * (seg.x2 - seg.x1);
      const ny = clampVal(seg.y1 + t * (seg.y2 - seg.y1) - halfT, 0.04, 0.97);
      // Skip duplicate adjacent point if very close to last in same stroke group
      if (group.length > 0) {
        const prev = nodes[group[group.length - 1]];
        if (Math.hypot(prev.x - nx, prev.y - ny) < 0.025) continue;
      }
      const idx = nodes.length;
      nodes.push({ x: nx, y: ny, isTrampoline, strokeId: seg.strokeId, segId: seg.id });
      group.push(idx);
    }
  }

  // 3. Walkable LevelObject top surfaces & portals
  const portalIndices: number[] = [];
  for (const obj of objects) {
    if (obj.gameRole === 'platform' || obj.gameRole === 'moving_platform' || obj.gameRole === 'trampoline') {
      const isTrampoline = obj.gameRole === 'trampoline';
      const yTop = clampVal(obj.y, 0.04, 0.97);
      const xs =
        obj.w > 0.14
          ? [obj.x + obj.w * 0.15, obj.x + obj.w * 0.5, obj.x + obj.w * 0.85]
          : [obj.x + obj.w * 0.5];
      for (const nx of xs) {
        nodes.push({ x: clampVal(nx, 0.02, 0.98), y: yTop, isTrampoline });
      }
      // Moving platforms also cover their horizontal sweep range
      if (obj.gameRole === 'moving_platform' || obj.moving) {
        const range = 0.075;
        nodes.push({ x: clampVal(obj.x + obj.w * 0.5 - range, 0.03, 0.97), y: yTop, isTrampoline });
        nodes.push({ x: clampVal(obj.x + obj.w * 0.5 + range, 0.03, 0.97), y: yTop, isTrampoline });
      }
    } else if (obj.gameRole === 'portal') {
      const idx = nodes.length;
      nodes.push({
        x: clampVal(obj.x + obj.w * 0.5, 0.03, 0.97),
        y: clampVal(obj.y + obj.h * 0.5, 0.05, 0.95),
        isTrampoline: false,
        portalId: obj.id,
      });
      portalIndices.push(idx);
    }
  }

  // 4. Optional safe floor nodes (default floor is solid when floorIsLava === false)
  if (allowFloor) {
    for (let fx = 0.06; fx <= 0.95; fx += 0.14) {
      nodes.push({ x: round4(fx), y: 0.95, isTrampoline: false });
    }
  }

  // Helper: can player touch goal from node `u`?
  const goalPickupDist = 0.068;
  const canTouchGoal = (u: NavNode): boolean => {
    if (Math.hypot(u.x - goal.x, u.y - goal.y) <= goalPickupDist) return true;
    // Goal is collected in midair too: target point slightly below goal center is sufficient
    const goalTarget: Point2D = { x: goal.x, y: clampVal(goal.y + 0.035, 0.05, 0.96) };
    return canJumpBetween(u, goalTarget, { ...options, fromTrampoline: u.isTrampoline });
  };

  // BFS from node 0 (startNode)
  const visited = new Uint8Array(nodes.length);
  const queue: number[] = [0];
  visited[0] = 1;

  let bestNode: Point2D = { x: startNode.x, y: startNode.y };
  let bestScore = Math.hypot(startNode.x - goal.x, (startNode.y - goal.y) * 1.45);
  let visitedCount = 0;

  // Quick lookup for adjacent nodes along the same stroke
  const strokeAdj = new Map<number, number[]>();
  for (const group of strokeOrderGroups.values()) {
    for (let i = 0; i < group.length - 1; i++) {
      const a = group[i];
      const b = group[i + 1];
      if (!strokeAdj.has(a)) strokeAdj.set(a, []);
      if (!strokeAdj.has(b)) strokeAdj.set(b, []);
      strokeAdj.get(a)!.push(b);
      strokeAdj.get(b)!.push(a);
    }
  }

  while (queue.length > 0) {
    const uIdx = queue.shift()!;
    visitedCount += 1;
    const u = nodes[uIdx];

    if (canTouchGoal(u)) {
      return { reachable: true, bestReachableNode: { x: u.x, y: u.y }, visitedCount };
    }

    const score = Math.hypot(u.x - goal.x, (u.y - goal.y) * 1.45);
    if (score < bestScore) {
      bestScore = score;
      bestNode = { x: u.x, y: u.y };
    }

    // Connected stroke neighbors (continuous walking along the polyline)
    const connected = strokeAdj.get(uIdx);
    if (connected) {
      for (const vIdx of connected) {
        if (!visited[vIdx]) {
          visited[vIdx] = 1;
          queue.push(vIdx);
        }
      }
    }

    // Portal teleports
    if (u.portalId && portalIndices.length >= 2) {
      for (const pIdx of portalIndices) {
        if (!visited[pIdx]) {
          visited[pIdx] = 1;
          queue.push(pIdx);
        }
      }
    }

    // Jumpable neighbors
    for (let vIdx = 0; vIdx < nodes.length; vIdx++) {
      if (visited[vIdx]) continue;
      const v = nodes[vIdx];
      // Fast reject before exact jump-arc check
      if (Math.abs(v.x - u.x) > 0.56) continue;
      if (u.y - v.y > 0.55) continue;
      if (canJumpBetween(u, v, { ...options, fromTrampoline: u.isTrampoline })) {
        visited[vIdx] = 1;
        queue.push(vIdx);
      }
    }
  }

  return { reachable: false, bestReachableNode: bestNode, visitedCount };
}

export interface EnsureReachabilityResult {
  surfaces: SurfaceSegment[];
  addedHelpers: SurfaceSegment[];
  reachable: boolean;
}

/**
 * Guarantees a jumpable path from `spawn` to `goal`.
 * If the existing surfaces + objects are ALREADY traversable, returns them unchanged
 * with ZERO helper ledges added. Only when the level has an unjumpable gap does it
 * insert minimal stepping-stone helper surfaces (`source: 'helper'`).
 */
export function ensureReachableSurfaces(
  spawn: Point2D,
  goal: Point2D,
  existingSurfaces: SurfaceSegment[],
  objects: LevelObject[],
  options: JumpArcOptions & { allowFloor?: boolean; accentColor?: string; maxHelpers?: number } = {},
): EnsureReachabilityResult {
  const maxHelpers = options.maxHelpers ?? 4;
  const accentColor = options.accentColor ?? ROLE_DEFAULT_COLORS.platform;
  const surfaces = existingSurfaces.map((s) => ({ ...s }));
  const addedHelpers: SurfaceSegment[] = [];

  let check = isGoalReachable(spawn, goal, surfaces, objects, options);
  if (check.reachable) {
    return { surfaces, addedHelpers, reachable: true };
  }

  for (let step = 0; step < maxHelpers && !check.reachable; step++) {
    const from = check.bestReachableNode;
    const target: Point2D = {
      x: goal.x,
      y: clampVal(goal.y + 0.08, 0.14, 0.9),
    };

    const dx = target.x - from.x;
    const dy = target.y - from.y; // negative when climbing upward

    // Advance toward target within a very comfortable jump step
    const maxStepX = 0.2;
    const maxStepUp = 0.19;
    const stepX = clampVal(dx, -maxStepX, maxStepX);
    const stepY = dy < 0 ? Math.max(dy, -maxStepUp) : Math.min(dy, 0.24);

    const cx = clampVal(from.x + stepX, 0.09, 0.91);
    const cy = clampVal(from.y + stepY, 0.14, 0.9);
    const halfW = 0.07;

    const helper: SurfaceSegment = {
      id: `helper_ledge_${step + 1}`,
      x1: round4(clampVal(cx - halfW, 0.03, 0.97)),
      y1: round4(cy),
      x2: round4(clampVal(cx + halfW, 0.03, 0.97)),
      y2: round4(cy),
      thickness: 0.018,
      color: accentColor,
      source: 'helper',
      kind: 'solid',
    };

    surfaces.push(helper);
    addedHelpers.push(helper);
    check = isGoalReachable(spawn, goal, surfaces, objects, options);
  }

  return {
    surfaces,
    addedHelpers,
    reachable: check.reachable,
  };
}
