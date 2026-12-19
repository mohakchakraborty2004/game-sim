import {
  DEFAULT_GAME_RULES,
  GAME_ROLES,
  ROLE_COLORS,
  RULE_BOUNDS,
  type GameRole,
  type GameRules,
  type ObjectMutation,
  type RuntimeObject,
} from './types';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function applyRulesPatch(
  current: GameRules,
  patch?: Partial<GameRules>
): GameRules {
  if (!patch) return { ...current };
  const next: GameRules = { ...current };

  const numericKeys: Array<keyof typeof RULE_BOUNDS> = [
    'gravity',
    'jumpForce',
    'moveSpeed',
    'friction',
    'bounciness',
    'maxJumps',
    'playerScale',
    'timeScale',
  ];

  for (const key of numericKeys) {
    const val = patch[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      // Support both pixel-space values (e.g. gravity=450) and multiplier values (e.g. gravity=0.35)
      let scaled = val;
      if (key === 'gravity' && val > 0 && val <= 4) {
        scaled = DEFAULT_GAME_RULES.gravity * val;
      } else if (key === 'jumpForce' && val > 0 && val <= 4) {
        scaled = DEFAULT_GAME_RULES.jumpForce * val;
      } else if (key === 'moveSpeed' && val > 0 && val <= 4) {
        scaled = DEFAULT_GAME_RULES.moveSpeed * val;
      }
      const { min, max } = RULE_BOUNDS[key];
      const clamped = clamp(scaled, min, max);
      next[key] = key === 'maxJumps' ? Math.round(clamped) : clamped;
    }
  }

  if (typeof patch.floorIsLava === 'boolean') {
    next.floorIsLava = patch.floorIsLava;
  }
  if (typeof patch.lowGravityFloat === 'boolean') {
    next.lowGravityFloat = patch.lowGravityFloat;
  }

  return next;
}

export function normalizeEnemySpeed(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 165;
  // Handle both multiplier speeds (0.3..5) and px/s speeds (60..420)
  const pxSpeed = speed <= 5 ? speed * 150 : speed;
  return clamp(pxSpeed, 60, 420);
}

function isValidRole(role: unknown): role is GameRole {
  return typeof role === 'string' && (GAME_ROLES as readonly string[]).includes(role);
}

export function matchObjectsForMutation(
  objects: RuntimeObject[],
  mutation: ObjectMutation
): RuntimeObject[] {
  const rawSelector = (mutation.id ?? mutation.target ?? mutation.realLabel ?? '').trim();
  if (!rawSelector) return [];
  const needle = rawSelector.toLowerCase();

  if (needle === 'all' || needle === 'everything' || needle === '*') {
    return objects;
  }

  // Exact ID match first
  if (mutation.id) {
    const byId = objects.filter((o) => o.id.toLowerCase() === mutation.id!.trim().toLowerCase());
    if (byId.length > 0) return byId;
  }

  // Exact or substring match against id or realLabel
  return objects.filter((o) => {
    const idLow = o.id.toLowerCase();
    const labelLow = o.realLabel.toLowerCase();
    return (
      idLow === needle ||
      labelLow === needle ||
      labelLow.includes(needle) ||
      needle.includes(labelLow)
    );
  });
}

export function applyObjectMutations(
  objects: RuntimeObject[],
  mutations?: ObjectMutation[]
): RuntimeObject[] {
  if (!mutations || mutations.length === 0) return [];
  const mutated: RuntimeObject[] = [];

  for (const m of mutations) {
    const targets = matchObjectsForMutation(objects, m);
    for (const obj of targets) {
      if (isValidRole(m.gameRole)) {
        obj.gameRole = m.gameRole;
        obj.color = m.color ?? ROLE_COLORS[m.gameRole];
        if (m.gameRole !== 'collectible') {
          obj.collected = false;
        }
        if (m.gameRole === 'moving_platform') {
          obj.moving = true;
        }
      }
      if (typeof m.color === 'string' && m.color.trim()) {
        obj.color = m.color.trim();
      }
      if (typeof m.gameTagline === 'string' && m.gameTagline.trim()) {
        obj.gameTagline = m.gameTagline.trim();
      }
      if (typeof m.bouncyMultiplier === 'number' && Number.isFinite(m.bouncyMultiplier)) {
        obj.bouncyMultiplier = clamp(m.bouncyMultiplier, 0.8, 3.5);
      }
      if (typeof m.moveSpeed === 'number' && Number.isFinite(m.moveSpeed)) {
        obj.moveSpeed = clamp(m.moveSpeed, 0.2, 3.0);
      }
      if (typeof m.moving === 'boolean') {
        obj.moving = m.moving;
      }
      if (typeof m.shootsLasers === 'boolean') {
        obj.shootsLasers = m.shootsLasers;
      }
      if (typeof m.dissolveOnTouch === 'boolean') {
        obj.dissolveOnTouch = m.dissolveOnTouch;
        if (!m.dissolveOnTouch) {
          obj.dissolved = false;
          obj.dissolveTimer = 0;
        }
      }
      obj.flashTimer = 0.7;
      mutated.push(obj);
    }
  }

  return mutated;
}

export function formatActiveRuleBadges(rules: GameRules): string[] {
  const badges: string[] = [];
  if (rules.floorIsLava) badges.push('Floor is Lava');
  if (rules.lowGravityFloat) badges.push('Float Mode');
  if (Math.abs(rules.gravity - DEFAULT_GAME_RULES.gravity) > 60) {
    badges.push(`Gravity ${(rules.gravity / DEFAULT_GAME_RULES.gravity).toFixed(2)}x`);
  }
  if (Math.abs(rules.jumpForce - DEFAULT_GAME_RULES.jumpForce) > 35) {
    badges.push(`Jump ${(rules.jumpForce / DEFAULT_GAME_RULES.jumpForce).toFixed(2)}x`);
  }
  if (Math.abs(rules.moveSpeed - DEFAULT_GAME_RULES.moveSpeed) > 25) {
    badges.push(`Speed ${(rules.moveSpeed / DEFAULT_GAME_RULES.moveSpeed).toFixed(2)}x`);
  }
  if (rules.friction < 0.35) badges.push('Icy Floor');
  if (rules.bounciness > 1.85) badges.push(`Super Bounce ${rules.bounciness.toFixed(1)}x`);
  if (rules.maxJumps !== DEFAULT_GAME_RULES.maxJumps) {
    badges.push(`${rules.maxJumps} Jumps`);
  }
  if (Math.abs(rules.playerScale - 1.0) > 0.08) {
    badges.push(`Size ${rules.playerScale.toFixed(1)}x`);
  }
  if (Math.abs(rules.timeScale - 1.0) > 0.08) {
    badges.push(`Time ${rules.timeScale.toFixed(2)}x`);
  }
  return badges;
}
