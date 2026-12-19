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
  builderModel?: string;
  mutationModel: string;
  models: {
    vision: {
      id: string;
      configured: boolean;
    };
    builder?: {
      id: string;
      configured: boolean;
    };
    mutation: {
      id: string;
      configured: boolean;
    };
  };
}

// ============================================================================
// Endless Arcade Game Generator Types (Snap & Play v2)
// ============================================================================

export const CONCRETE_GENRES = [
  'endless_runner',
  'lane_racer',
  'one_tap_flyer',
  'vertical_jumper',
  'shoot_em_up',
  'dodge_survive',
  'catch_collect',
  'rhythm_dash',
] as const;
export type ConcreteGenre = (typeof CONCRETE_GENRES)[number];

export const GENRE_FILTERS = ['auto', ...CONCRETE_GENRES] as const;
export type GenreFilter = (typeof GENRE_FILTERS)[number];

export const CONCRETE_CAMERA_VIEWS = [
  'side_scroller',
  'top_down',
  'pseudo_3d_lanes',
  'vertical_scroller',
] as const;
export type ConcreteCameraView = (typeof CONCRETE_CAMERA_VIEWS)[number];

export const CAMERA_VIEW_FILTERS = ['auto', ...CONCRETE_CAMERA_VIEWS] as const;
export type CameraViewFilter = (typeof CAMERA_VIEW_FILTERS)[number];

export const CONCRETE_GRAPHICS_STYLES = [
  'pixel_art_8bit',
  'neon_vector',
  'your_doodle',
  'flat_minimal',
  'retro_crt_arcade',
  'paper_cutout',
] as const;
export type ConcreteGraphicsStyle = (typeof CONCRETE_GRAPHICS_STYLES)[number];

export const GRAPHICS_STYLE_FILTERS = ['auto', ...CONCRETE_GRAPHICS_STYLES] as const;
export type GraphicsStyleFilter = (typeof GRAPHICS_STYLE_FILTERS)[number];

export const CONCRETE_COLOR_GRADINGS = [
  'synthwave',
  'game_boy_green',
  'pastel_dream',
  'noir_mono',
  'vaporwave_acid',
  'high_contrast_comic',
] as const;
export type ConcreteColorGrading = (typeof CONCRETE_COLOR_GRADINGS)[number];

export const COLOR_GRADING_FILTERS = ['auto', ...CONCRETE_COLOR_GRADINGS] as const;
export type ColorGradingFilter = (typeof COLOR_GRADING_FILTERS)[number];

export const CONCRETE_VIBE_LEVELS = [
  'chill_coherent',
  'silly',
  'unhinged',
  'full_brainrot',
] as const;
export type ConcreteVibeLevel = (typeof CONCRETE_VIBE_LEVELS)[number];

export const VIBE_LEVEL_FILTERS = ['auto', ...CONCRETE_VIBE_LEVELS] as const;
export type VibeLevelFilter = (typeof VIBE_LEVEL_FILTERS)[number];

export const CONCRETE_DIFFICULTY_LEVELS = [
  'zen',
  'normal',
  'sweaty',
  'speedrun_ramp',
] as const;
export type ConcreteDifficultyLevel = (typeof CONCRETE_DIFFICULTY_LEVELS)[number];

export const DIFFICULTY_FILTERS = ['auto', ...CONCRETE_DIFFICULTY_LEVELS] as const;
export type DifficultyFilter = (typeof DIFFICULTY_FILTERS)[number];

export interface GameFilters {
  genre: GenreFilter;
  cameraView: CameraViewFilter;
  graphicsStyle: GraphicsStyleFilter;
  colorGrading: ColorGradingFilter;
  vibe: VibeLevelFilter;
  difficulty: DifficultyFilter;
}

export const DEFAULT_GAME_FILTERS: GameFilters = {
  genre: 'auto',
  cameraView: 'auto',
  graphicsStyle: 'auto',
  colorGrading: 'auto',
  vibe: 'auto',
  difficulty: 'auto',
};

export interface NormalizedCropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageCropSpec {
  id: string;
  role: 'player' | 'obstacle' | 'collectible' | 'powerUp' | 'enemy' | 'background';
  label: string;
  box: NormalizedCropBox;
}

export interface GameEntitySpec {
  name: string;
  fromImage: string;
  behavior: string;
  spawnRule: string;
  visual: string;
  cropBox?: NormalizedCropBox;
}

export interface GamePlayerSpec {
  name: string;
  fromImage: string;
  look: string;
  abilities: string[];
  cropBox?: NormalizedCropBox;
}

export interface GameControlsSpec {
  keyboard: string;
  touch: string;
  summary: string;
}

export interface DifficultyMilestone {
  atSeconds: number;
  description: string;
}

export interface DifficultyCurveSpec {
  startSpeed: number;
  speedRampPer10s: number;
  startSpawnRate: number;
  maxSpawnRate: number;
  lives: number;
  milestones: DifficultyMilestone[];
}

export interface ScoreMilestone {
  score: number;
  callout: string;
}

export interface ScoringSpec {
  pointsPerSecond: number;
  pickupPoints: number;
  comboRule: string;
  milestones: ScoreMilestone[];
}

export type ScreenShakeIntensity = 'low' | 'medium' | 'high' | 'max';

export interface ArtDirectionSpec {
  graphicsStyle: ConcreteGraphicsStyle;
  colorGrading: ColorGradingFilter;
  palette: [string, string, string, string, string];
  backgroundLayers: string[];
  particles: string;
  screenShake: ScreenShakeIntensity;
  imageCrops: ImageCropSpec[];
}

export interface AudioVibeSpec {
  music: string;
  sfx: string;
}

export interface GameConcept {
  title: string;
  tagline: string;
  detectedSubjects: string[];
  genre: ConcreteGenre;
  cameraView: ConcreteCameraView;
  whyThisGame: string;
  player: GamePlayerSpec;
  controls: GameControlsSpec;
  obstacles: GameEntitySpec[];
  collectibles: GameEntitySpec[];
  powerUps: GameEntitySpec[];
  enemies: GameEntitySpec[];
  difficultyCurve: DifficultyCurveSpec;
  scoring: ScoringSpec;
  artDirection: ArtDirectionSpec;
  audioVibe: AudioVibeSpec;
  announcerLines: string[];
  gameOverText: string;
  deathLines: Record<string, string>;
  vibe: ConcreteVibeLevel;
  difficulty: ConcreteDifficultyLevel;
}

export type FallbackTemplateId =
  | 'lane_runner'
  | 'one_tap_flyer'
  | 'dodger'
  | 'vertical_jumper';

export interface GenerateGameRequest {
  image: string | ImageBase64Object;
  filters?: Partial<GameFilters>;
  sceneHint?: string;
}

export interface RepairGameRequest {
  html: string;
  error: string;
  concept: GameConcept;
  filters?: Partial<GameFilters>;
  forceTemplate?: boolean;
}

export interface RepairGameResponse {
  html: string;
  model?: string;
  source: 'claude' | 'template' | 'mock';
  latencyMs: number;
  fallbackUsed: boolean;
  templateId?: FallbackTemplateId;
}

export type GenerateGameStreamEvent =
  | {
      type: 'status';
      stage: 'preparing' | 'director' | 'builder' | 'sanitizing';
      message: string;
      progress: number;
    }
  | {
      type: 'concept';
      concept: GameConcept;
      model: string;
      source: 'claude' | 'mock';
      latencyMs: number;
    }
  | {
      type: 'progress';
      stage: 'builder';
      chars: number;
      estimatedLines: number;
      message: string;
      progress: number;
    }
  | {
      type: 'complete';
      concept: GameConcept;
      html: string;
      source: 'claude' | 'template' | 'mock';
      fallbackUsed: boolean;
      directorModel: string;
      builderModel: string;
      totalLatencyMs: number;
      templateId?: FallbackTemplateId;
    }
  | {
      type: 'error';
      code: string;
      error: string;
      upstreamStatus?: number;
      model?: string;
      concept?: GameConcept;
    };

export type SnapHostMessage =
  | { type: 'snap:ready' }
  | { type: 'snap:score'; score: number; best: number }
  | { type: 'snap:error'; message: string; stack?: string };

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
