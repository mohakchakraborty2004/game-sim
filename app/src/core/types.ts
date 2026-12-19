export const GAME_ROLES = [
  'platform',
  'trampoline',
  'hazard',
  'portal',
  'collectible',
  'moving_platform',
] as const;

export type GameRole = (typeof GAME_ROLES)[number];

export const ENEMY_TYPES = ['chaser', 'patrol', 'turret'] as const;
export type EnemyType = (typeof ENEMY_TYPES)[number];

export interface LevelPalette {
  accent: string;
  glow: string;
  backgroundTint: string;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface LevelGoal extends Point2D {
  label: string;
}

export interface SceneObject {
  id: string;
  realLabel: string;
  gameRole: GameRole;
  gameTagline: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  shootsLasers?: boolean;
  moving?: boolean;
  bouncyMultiplier?: number;
  dissolveOnTouch?: boolean;
  moveSpeed?: number;
}

export interface LevelBlueprint {
  themeName: string;
  palette?: LevelPalette;
  spawn: Point2D;
  goal: LevelGoal;
  objects: SceneObject[];
  latencyMs: number;
  source?: string;
}

export interface GameRules {
  gravity: number;
  jumpForce: number;
  moveSpeed: number;
  friction: number;
  bounciness: number;
  maxJumps: number;
  playerScale: number;
  timeScale: number;
  floorIsLava: boolean;
  lowGravityFloat?: boolean;
}

export const DEFAULT_GAME_RULES: GameRules = {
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

export const RULE_BOUNDS = {
  gravity: { min: 220, max: 3600 },
  jumpForce: { min: 260, max: 1300 },
  moveSpeed: { min: 110, max: 820 },
  friction: { min: 0.05, max: 0.98 },
  bounciness: { min: 0.0, max: 3.0 },
  maxJumps: { min: 1, max: 5 },
  playerScale: { min: 0.45, max: 2.2 },
  timeScale: { min: 0.3, max: 2.0 },
} as const;

export const ROLE_COLORS: Record<GameRole, string> = {
  platform: '#22d3ee',
  trampoline: '#a855f7',
  hazard: '#fb7185',
  portal: '#38bdf8',
  collectible: '#fbbf24',
  moving_platform: '#34d399',
};

export interface CompactObjectSummary {
  id: string;
  realLabel: string;
  gameRole: GameRole;
}

export interface ObjectMutation {
  id?: string;
  realLabel?: string;
  target?: string;
  gameRole?: GameRole;
  shootsLasers?: boolean;
  moving?: boolean;
  bouncyMultiplier?: number;
  dissolveOnTouch?: boolean;
  moveSpeed?: number;
  color?: string;
  gameTagline?: string;
}

export interface EnemySpawn {
  type: EnemyType;
  speed: number;
  count: number;
}

export interface MutateRulesResponse {
  ignored: boolean;
  resetAll?: boolean;
  rulesPatch?: Partial<GameRules>;
  objectMutations?: ObjectMutation[];
  spawnEnemies?: EnemySpawn[];
  announcerLine?: string;
  latencyMs: number;
  model?: string;
  source?: string;
}

export interface HealthResponse {
  status?: string;
  ok?: boolean;
  claudeConfigured?: boolean;
  mockApis?: boolean;
  mockMode?: boolean;
  visionModel?: string;
  mutationModel?: string;
  [key: string]: unknown;
}

export interface EngineInput {
  left: boolean;
  right: boolean;
  jumpPressed: boolean;
  jumpHeld: boolean;
}

export type EngineSoundEvent =
  | 'jump'
  | 'land'
  | 'bounce'
  | 'collect'
  | 'portal'
  | 'hurt'
  | 'stomp'
  | 'mutate'
  | 'win';

export interface RuntimeObject extends SceneObject {
  baseX: number;
  baseY: number;
  phase: number;
  dx: number;
  dy: number;
  collected: boolean;
  dissolved: boolean;
  dissolveTimer: number;
  flashTimer: number;
  bounceAnim: number;
  laserCooldown: number;
}

export interface RuntimeEnemy {
  id: number;
  type: EnemyType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  speed: number;
  facing: number;
  fireCooldown: number;
  hopCooldown: number;
}

export interface RuntimeProjectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  color: string;
}

export interface RuntimeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
}

export interface PlayerSnapshot {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  facing: number;
  grounded: boolean;
  scaleX: number;
  scaleY: number;
  invulnTimer: number;
  jumpsRemaining: number;
}

export interface EngineStats {
  collected: number;
  totalCollectibles: number;
  deaths: number;
  won: boolean;
  enemyCount: number;
}

export interface EngineSnapshot {
  worldWidth: number;
  worldHeight: number;
  elapsed: number;
  rules: GameRules;
  player: PlayerSnapshot;
  goal: LevelGoal;
  objects: RuntimeObject[];
  enemies: RuntimeEnemy[];
  projectiles: RuntimeProjectile[];
  particles: RuntimeParticle[];
  stats: EngineStats;
  screenFlash: number;
  screenFlashColor: string;
}
