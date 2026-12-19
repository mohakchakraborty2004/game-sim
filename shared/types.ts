export const GAME_ROLES = [
  'platform',
  'trampoline',
  'hazard',
  'portal',
  'collectible',
  'moving_platform',
] as const;

export type GameRole = (typeof GAME_ROLES)[number];

export const FILTER_MODES = ['original', 'neon_blueprint', 'arcade_dim'] as const;
export type FilterMode = (typeof FILTER_MODES)[number];

export const WEATHER_TYPES = ['none', 'neon_rain', 'snow', 'embers', 'matrix'] as const;
export type WeatherType = (typeof WEATHER_TYPES)[number];

export const ENEMY_TYPES = ['chaser', 'patrol', 'turret'] as const;
export type EnemyType = (typeof ENEMY_TYPES)[number];

export const CAPTURE_MODES = ['doodle', 'webcam', 'upload', 'sample'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

export const GEOMETRY_MODES = ['doodle', 'photo', 'boxes'] as const;
export type GeometryMode = (typeof GEOMETRY_MODES)[number];

export const SURFACE_SOURCES = ['stroke', 'contour', 'object', 'helper'] as const;
export type SurfaceSource = (typeof SURFACE_SOURCES)[number];

export const SURFACE_KINDS = ['solid', 'trampoline', 'hazard'] as const;
export type SurfaceKind = (typeof SURFACE_KINDS)[number];

export interface LevelPalette {
  accent: string;
  glow: string;
  backgroundTint: string;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface DoodleStroke {
  id: string;
  points: Point2D[];
  color: string;
  /** Normalized stroke thickness relative to world height (e.g. 14/540 ≈ 0.026). */
  width: number;
  role?: GameRole;
}

export interface SurfaceSegment {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Normalized collider thickness relative to world height (e.g. 0.015..0.045). */
  thickness: number;
  color: string;
  source: SurfaceSource;
  kind: SurfaceKind;
  strokeId?: string;
}

export interface LevelGoal extends Point2D {
  label: string;
}

export interface LevelObject {
  id: string;
  realLabel: string;
  gameRole: GameRole;
  gameTagline: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  anchoredPart?: string;
  isHelper?: boolean;
  shootsLasers?: boolean;
  moving?: boolean;
  bouncyMultiplier?: number;
  dissolveOnTouch?: boolean;
}

export interface LevelBlueprint {
  themeName: string;
  subject?: string;
  palette: LevelPalette;
  spawn: Point2D;
  goal: LevelGoal;
  objects: LevelObject[];
  strokes?: DoodleStroke[];
  surfaces?: SurfaceSegment[];
  geometryMode?: GeometryMode;
  latencyMs: number;
  model?: string;
  source?: 'claude' | 'sample' | 'mock';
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
  lowGravityFloat: boolean;
}

export interface VisualFX {
  weather: WeatherType;
  filterMode: FilterMode;
  glowIntensity: number;
  screenTint: string;
}

export interface ObjectMutation {
  id?: string;
  realLabel?: string;
  gameRole?: GameRole;
  shootsLasers?: boolean;
  moving?: boolean;
  bouncyMultiplier?: number;
  dissolveOnTouch?: boolean;
}

export interface EnemySpawn {
  type: EnemyType;
  speed: number;
  count: number;
}

export interface ImageBase64Object {
  mediaType: string;
  base64: string;
}

export interface AnalyzeSceneRequest {
  image: string | ImageBase64Object;
  sceneHint?: string;
  strokes?: DoodleStroke[];
  captureMode?: CaptureMode;
}

export interface CompactObjectSummary {
  id: string;
  realLabel: string;
  gameRole: GameRole;
}

export interface MutateRulesRequest {
  phrase: string;
  gameRules: GameRules;
  objects: CompactObjectSummary[];
}

export interface MutationResponse {
  ignored: boolean;
  resetAll?: boolean;
  rulesPatch?: Partial<GameRules>;
  visualFX?: Partial<VisualFX>;
  objectMutations?: ObjectMutation[];
  spawnEnemies?: EnemySpawn[];
  announcerLine?: string;
  latencyMs: number;
  model?: string;
  source?: 'claude' | 'mock';
}

export interface ApiErrorResponse {
  error: string;
  code: string;
  upstreamStatus?: number;
  model?: string;
  details?: string;
}

export interface HealthResponse {
  status: 'ok';
  anthropicKeySet: boolean;
  claudeConfigured: boolean;
  mockApis: boolean;
  visionModel: string;
  mutationModel: string;
  models: {
    vision: {
      id: string;
      configured: boolean;
    };
    mutation: {
      id: string;
      configured: boolean;
    };
  };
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

export const DEFAULT_VISUAL_FX: VisualFX = {
  weather: 'none',
  filterMode: 'arcade_dim',
  glowIntensity: 1.0,
  screenTint: 'none',
};

export const ROLE_DEFAULT_COLORS: Record<GameRole, string> = {
  platform: '#22d3ee',
  trampoline: '#34d399',
  hazard: '#fb7185',
  portal: '#c084fc',
  collectible: '#fbbf24',
  moving_platform: '#60a5fa',
};
