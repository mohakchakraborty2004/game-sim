import type Anthropic from '@anthropic-ai/sdk';
import {
  CONCRETE_CAMERA_VIEWS,
  CONCRETE_DIFFICULTY_LEVELS,
  CONCRETE_GENRES,
  CONCRETE_GRAPHICS_STYLES,
  CONCRETE_VIBE_LEVELS,
  COLOR_GRADING_FILTERS,
  type ConcreteCameraView,
  type ConcreteColorGrading,
  type ConcreteDifficultyLevel,
  type ConcreteGenre,
  type ConcreteGraphicsStyle,
  type ConcreteVibeLevel,
  type GameConcept,
  type GameFilters,
} from '../../shared/types.js';
import { sanitizeGameFilters } from '../../shared/guardrails.js';
import {
  buildBuilderKnowledgeBlock,
  buildDirectorKnowledgeBlock,
  CAMERA_BLUEPRINTS,
  GENRE_PLAYBOOKS,
  SHOWCASE_REFERENCES,
  VISUAL_STYLE_CRAFT,
} from './gameKnowledgeBase.js';

export {
  buildBuilderKnowledgeBlock,
  buildDirectorKnowledgeBlock,
  CAMERA_BLUEPRINTS,
  GENRE_PLAYBOOKS,
  SHOWCASE_REFERENCES,
  VISUAL_STYLE_CRAFT,
};

export const STAGE1_DIRECTOR_MASTER_PROMPT = `You are the GAME DIRECTOR for "Snap & Play", an app that turns any photo or doodle into an instantly
playable, never-ending arcade game, the kind of quick, addictive loop found in Subway Surfers,
Flappy Bird, Crossy Road, Doodle Jump, Geometry Dash, Chrome Dino, Asteroids and Fruit Ninja.

Study the image like a game designer seeing it for the first time.

STEP 1: READ THE IMAGE
- List every subject you can identify (objects, characters, animals, vehicles, text, scribbles),
  where each one is in the frame, and what it is doing or implies (motion, danger, food, goal).
- Infer the scene's story and verbs: a car on a road means DRIVE/DODGE, a bird and clouds mean FLAP,
  a person and stairs mean CLIMB/JUMP, a cat and fish mean CHASE/COLLECT, a coke can on a desk means
  something absurd (the can is the hero, the desk is an endless runway, staplers attack).
- For doodles, treat the drawing's own shapes as the game's cast. Use the drawing literally:
  wobbly lines stay wobbly, and stick figures stay stick figures.

STEP 2: PICK THE GAME
- Choose the ONE endless arcade genre the image most naturally suggests. Ask: "If a kid saw this
  picture and had to invent a phone game in 5 seconds, what would it be?"
- The core loop must be understood in 3 seconds and must use at most 2 inputs
  (e.g. left/right, tap, jump/slide).
- Endless by design: procedurally spawned obstacles and pickups, difficulty that ramps with time
  and score, instant death and instant restart, a score counter and a best score.
- Be playful and specific. "Endless runner" is a genre; "Coke Can Escapes the Office: roll through
  infinite desks dodging staplers while collecting fizz bubbles" is a game.
- If the image is ambiguous, blank or random, do not refuse. Invent the most fun interpretation
  you can and commit to it.

STEP 3: DESIGN IT
Fill in the emit_game_concept tool:
- title (max 32 chars), tagline (max 80 chars), detectedSubjects[] (what you saw)
- genre, cameraView, whyThisGame (one sentence linking the image to the game)
- player: what the player is (drawn from the image), its look, and its abilities
- controls: keyboard keys and touch gestures (always both)
- obstacles[], collectibles[], powerUps[], enemies[]: each has a name, the image element it came
  from, its behaviour, a spawn rule and a visual description
- difficultyCurve: speed, spawn rate and new-threat timeline (e.g. at 0s, 20s, 45s and 90s)
- scoring: what earns points, combo/multiplier rules, the milestone callouts
- artDirection: graphicsStyle, palette (5 hex colours), background layers, particles, screen-shake
  intensity, and which parts of the user's own image to reuse as sprites or background
  (give normalized crop boxes 0..1)
- audioVibe: short descriptions of the music and SFX (synthesised with WebAudio, no files)
- announcerLines: 6–10 short hype lines that match the vibe setting
- gameOverText and a funny cause-of-death line for each obstacle type

Honour every PLAYER DIRECTIVE. A directive set to a specific value overrides your own choice.`;

export const STAGE2_BUILDER_MASTER_PROMPT = `You are the GAME BUILDER for "Snap & Play". Build the game described in GAME_CONCEPT as ONE
self-contained HTML file: inline <style> and <script>, plain JavaScript and the Canvas 2D API.
It runs inside a sandboxed iframe with NO network access.

HARD REQUIREMENTS
1. No external resources of any kind: no CDNs, fonts, images or fetch calls. All art is drawn
   procedurally, or cut from window.SNAP_IMAGE (a data URL of the user's photo or doodle that the
   host injects) using the concept's crop boxes. All sound uses WebAudio, starting on the first input.
2. Fill the iframe and stay responsive: handle resize and devicePixelRatio, and keep the gameplay
   aspect ratio stable.
3. Screens: title screen (title, tagline, controls hint, "Press Space / Tap to start"), then play,
   then game over (score, best, cause of death, "R / Tap to restart"). Restarting is instant.
4. The game is endless: procedural spawning, difficulty ramping per difficultyCurve, and pickups
   and power-ups that matter. No level ends.
5. Controls: keyboard AND touch/pointer, both exactly as the concept specifies. P pauses.
6. Game feel: a fixed-timestep loop driven by requestAnimationFrame with clamped delta time,
   forgiving hitboxes (about 80% of the sprite), coyote time and jump buffering where relevant,
   particles, screen shake, score pop-ups and the announcer lines.
7. Best score is kept in memory only (localStorage is unavailable in the sandbox). Report it with
   parent.postMessage({type:'snap:score', score, best}, '*').
8. Host protocol: after the first rendered frame, call parent.postMessage({type:'snap:ready'}, '*').
   Wrap init and loop code so any runtime error sends
   parent.postMessage({type:'snap:error', message, stack}, '*').
9. Performance: 60fps on a mid-range laptop. Pool objects, no per-frame allocations in hot paths,
   and cap the particle count.
10. Keep it under about 1,200 lines. Output ONLY the HTML document: no markdown fences, no prose.

Follow artDirection and PLAYER DIRECTIVES exactly. The game must look like the chosen graphics
style and colour grade, and must visibly use the user's image (sprites, background or palette)
so the player recognises their own photo or doodle.`;

export const REPAIR_GAME_SYSTEM_PROMPT = `You are the GAME BUILDER REPAIR ENGINEER for "Snap & Play".
Fix this bug and return the full corrected HTML document.

HARD REQUIREMENTS:
- Output ONLY the complete, self-contained HTML document (inline <style> and <script>, plain JS + Canvas 2D API). No markdown fences, no prose.
- Zero external URLs, CDNs, fonts, images, or fetch/network calls.
- Must render cleanly in a sandboxed iframe with no localStorage, visibly use window.SNAP_IMAGE if present, call parent.postMessage({type:'snap:ready'}, '*') after the first rendered frame, report scores with parent.postMessage({type:'snap:score', score, best}, '*'), and forward any runtime error with parent.postMessage({type:'snap:error', message, stack}, '*').`;

export const GENRE_DISPLAY_LABELS: Record<ConcreteGenre, string> = {
  endless_runner: 'Endless Runner (Subway Surfers lanes)',
  lane_racer: 'Lane Racer',
  one_tap_flyer: 'One-Tap Flyer (Flappy)',
  vertical_jumper: 'Vertical Jumper (Doodle Jump)',
  shoot_em_up: "Shoot-'em-up",
  dodge_survive: 'Dodge & Survive',
  catch_collect: 'Catch & Collect',
  rhythm_dash: 'Rhythm Dash (Geometry Dash)',
};

export const CAMERA_DISPLAY_LABELS: Record<ConcreteCameraView, string> = {
  side_scroller: 'Side-scroller',
  top_down: 'Top-down',
  pseudo_3d_lanes: 'Pseudo-3D lanes (behind the player)',
  vertical_scroller: 'Vertical scroller',
};

export const GRAPHICS_STYLE_DIRECTIVES: Record<
  ConcreteGraphicsStyle,
  { label: string; recipe: string }
> = {
  pixel_art_8bit: {
    label: 'Pixel Art 8-bit',
    recipe:
      'Render to a 1/4-resolution offscreen canvas, scale it up with ctx.imageSmoothingEnabled = false, quantize sprites and HUD into crisp chunky pixels, and stick to a tight 16-colour palette.',
  },
  neon_vector: {
    label: 'Neon Vector',
    recipe:
      'Draw crisp glowing geometric vector outlines over a deep midnight backdrop using additive shadowBlur glows, laser grid perspective lines, and sharp wireframe trails.',
  },
  your_doodle: {
    label: 'Your Doodle (hand-drawn sprites cut from the image)',
    recipe:
      'Cut the player, obstacles, and pickups directly from window.SNAP_IMAGE crops, frame them with slightly wobbly hand-drawn ink outlines that jitter gently every ~120ms, and use a sketchbook paper/notebook grid backdrop.',
  },
  flat_minimal: {
    label: 'Flat Minimal',
    recipe:
      'Use clean flat geometric fills, generous negative space, crisp rounded silhouettes, subtle soft drop shadows, and ultra-legible typographic HUD callouts without visual clutter.',
  },
  retro_crt_arcade: {
    label: 'Retro CRT Arcade',
    recipe:
      'Use bold 1980s cabinet sprite aesthetics, subtle horizontal CRT scanlines, faint phosphor bloom, slight vignette around the cabinet bezel edges, and classic arcade monospace score counters.',
  },
  paper_cutout: {
    label: 'Paper Cut-out',
    recipe:
      'Layer cropped sprites and geometric shapes like stacked craft paper with thick white scissor-cut borders, angled offset drop shadows, and gentle stop-motion rotation tilt.',
  },
};

export const COLOR_GRADING_DIRECTIVES: Record<
  ConcreteColorGrading,
  { label: string; palette: [string, string, string, string, string]; gradeRecipe: string }
> = {
  synthwave: {
    label: 'Synthwave',
    palette: ['#120826', '#ff2a85', '#00f0ff', '#ffb800', '#f5e6ff'],
    gradeRecipe:
      'horizontal scanlines plus a subtle magenta/cyan chromatic split and sunset horizon gradient glow.',
  },
  game_boy_green: {
    label: 'Game Boy Green',
    palette: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f', '#cadc9f'],
    gradeRecipe:
      '4-shade LCD olive-green colour quantization with a faint pixel-dot matrix grid overlay.',
  },
  pastel_dream: {
    label: 'Pastel Dream',
    palette: ['#231942', '#ffafcc', '#a2d2ff', '#cdb4db', '#fff8f0'],
    gradeRecipe:
      'soft dreamy bloom, warm pastel gradient wash, and gentle floating bokeh motes.',
  },
  noir_mono: {
    label: 'Noir Mono',
    palette: ['#0a0a0c', '#26262b', '#737380', '#d4d4dc', '#fafafa'],
    gradeRecipe:
      'high-contrast black-and-white film noir lighting, dramatic vignette, and subtle animated film grain.',
  },
  vaporwave_acid: {
    label: 'Vaporwave Acid',
    palette: ['#160c28', '#39ff14', '#ff00ff', '#00ffff', '#fff34d'],
    gradeRecipe:
      'hyper-saturated acid neon overlays, pulsing checkerboard/grid accents, and electric glow trails.',
  },
  high_contrast_comic: {
    label: 'High-Contrast Comic',
    palette: ['#111111', '#ff2e2e', '#ffe600', '#009dff', '#ffffff'],
    gradeRecipe:
      'thick black comic ink outlines around every entity, subtle Ben-Day halftone dots, and punchy action burst pop-ups.',
  },
};

export const VIBE_DIRECTIVES: Record<ConcreteVibeLevel, { label: string; recipe: string }> = {
  chill_coherent: {
    label: 'Chill & Coherent',
    recipe:
      'Keep the premise grounded in the image, smooth and relaxing announcer lines, clean readable obstacles, gentle particles, and low screen shake.',
  },
  silly: {
    label: 'Silly',
    recipe:
      'Playful cartoon energy, witty puns in the announcer and death lines, quirky animated obstacles, bouncy squash-and-stretch particles, and medium screen shake.',
  },
  unhinged: {
    label: 'Unhinged',
    recipe:
      'Escalating arcade chaos, loud over-caffeinated announcer callouts, weird surprise obstacles and power-ups, heavy particle bursts, and high screen shake.',
  },
  full_brainrot: {
    label: 'Full Brainrot',
    recipe:
      'Lean into absurd internet-meme energy with nonsensical power-ups, chaotic hype announcer lines, dramatic combo pop-ups, particle explosions, and maximum screen shake. Use no real people, real brands, hateful or sexual content.',
  },
};

export const DIFFICULTY_DIRECTIVES: Record<
  ConcreteDifficultyLevel,
  {
    label: string;
    startSpeed: number;
    speedRampPer10s: number;
    startSpawnRate: number;
    maxSpawnRate: number;
    lives: number;
    recipe: string;
  }
> = {
  zen: {
    label: 'Zen (slow ramp, no instant death)',
    startSpeed: 180,
    speedRampPer10s: 12,
    startSpawnRate: 0.75,
    maxSpawnRate: 1.8,
    lives: 3,
    recipe:
      'Start speed ~180px/s, gentle +12px/s ramp per 10s, spawn rate 0.75→1.8/s, 3 lives with brief invulnerability frames (no instant one-hit death).',
  },
  normal: {
    label: 'Normal',
    startSpeed: 240,
    speedRampPer10s: 26,
    startSpawnRate: 1.0,
    maxSpawnRate: 2.8,
    lives: 1,
    recipe:
      'Start speed ~240px/s, steady +26px/s ramp per 10s, spawn rate 1.0→2.8/s, classic 1-life arcade run with instant restart.',
  },
  sweaty: {
    label: 'Sweaty',
    startSpeed: 300,
    speedRampPer10s: 38,
    startSpawnRate: 1.35,
    maxSpawnRate: 3.8,
    lives: 1,
    recipe:
      'Fast start speed ~300px/s, aggressive +38px/s ramp per 10s, tight spawn rate 1.35→3.8/s, 1 life, relentless skill-testing patterns.',
  },
  speedrun_ramp: {
    label: 'Speedrun Ramp (speed climbs fast, high score multiplier)',
    startSpeed: 280,
    speedRampPer10s: 58,
    startSpawnRate: 1.25,
    maxSpawnRate: 4.6,
    lives: 1,
    recipe:
      'Start speed ~280px/s with rapid +58px/s speed climb every 10s, spawn rate 1.25→4.6/s, 1 life, and a fast-climbing speed-based score multiplier.',
  },
};

/**
 * Formats all non-Auto player filters into the PLAYER DIRECTIVES block appended to both
 * Stage 1 (Game Director) and Stage 2 (Game Builder).
 */
export function buildPlayerDirectivesBlock(filtersInput?: Partial<GameFilters>): string {
  const filters = sanitizeGameFilters(filtersInput);
  const lines: string[] = [];

  if (filters.genre !== 'auto') {
    const label = GENRE_DISPLAY_LABELS[filters.genre];
    lines.push(
      `- Genre: ${label} — Use genre = "${filters.genre}" (${label}). Map the image's subjects onto ${label}'s roles (player, obstacles, pickups) even if a different genre would be more obvious.`,
    );
  }

  if (filters.cameraView !== 'auto') {
    const label = CAMERA_DISPLAY_LABELS[filters.cameraView];
    lines.push(
      `- Camera / View: ${label} — Use cameraView = "${filters.cameraView}" (${label}).`,
    );
  }

  if (filters.graphicsStyle !== 'auto') {
    const info = GRAPHICS_STYLE_DIRECTIVES[filters.graphicsStyle];
    lines.push(
      `- Graphics: ${info.label} — Use graphicsStyle = "${filters.graphicsStyle}". ${info.recipe}`,
    );
  }

  if (filters.colorGrading !== 'auto') {
    const info = COLOR_GRADING_DIRECTIVES[filters.colorGrading];
    lines.push(
      `- Color Grading: ${info.label} — Final palette = [${info.palette.join(', ')}]. Apply a full-screen grade: ${info.gradeRecipe}`,
    );
  }

  if (filters.vibe !== 'auto') {
    const info = VIBE_DIRECTIVES[filters.vibe];
    lines.push(`- Vibe / Brainrot: ${info.label} — ${info.recipe}`);
  }

  if (filters.difficulty !== 'auto') {
    const info = DIFFICULTY_DIRECTIVES[filters.difficulty];
    lines.push(`- Difficulty & Pace: ${info.label} — ${info.recipe}`);
  }

  if (lines.length === 0) {
    return 'PLAYER DIRECTIVES (override your own choices):\n- All filters are set to Auto — choose the most natural, fun genre, camera view, graphics style, color grade, vibe, and difficulty from the image.';
  }

  return `PLAYER DIRECTIVES (override your own choices):\n${lines.join('\n')}`;
}

export function composeDirectorPrompt(
  filtersInput?: Partial<GameFilters>,
  sceneHint?: string,
): { system: string; userText: string } {
  const directives = buildPlayerDirectivesBlock(filtersInput);
  const knowledge = buildDirectorKnowledgeBlock(filtersInput);
  const system = `${STAGE1_DIRECTOR_MASTER_PROMPT}\n\n${knowledge}\n\n${directives}`;
  const hintLine = sceneHint?.trim() ? `Optional player note: "${sceneHint.trim().slice(0, 180)}".` : '';
  const userText = [
    'Study this photo or doodle and design an instantly playable, never-ending arcade game from it.',
    hintLine,
    directives,
    'Call the emit_game_concept tool now (or respond with ONLY raw JSON matching emit_game_concept).',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system, userText };
}

export function composeBuilderPrompt(
  concept: GameConcept,
  filtersInput?: Partial<GameFilters>,
): { system: string; userText: string } {
  const directives = buildPlayerDirectivesBlock(filtersInput);
  const knowledge = buildBuilderKnowledgeBlock(concept);
  const system = `${STAGE2_BUILDER_MASTER_PROMPT}\n\n${knowledge}\n\n${directives}`;
  const userText = [
    'GAME_CONCEPT:',
    JSON.stringify(concept, null, 2),
    directives,
    'Build the complete self-contained HTML5 Canvas game now. Output ONLY the raw HTML document starting with <!DOCTYPE html>.',
  ].join('\n\n');
  return { system, userText };
}

export function composeRepairPrompt(
  html: string,
  error: string,
  concept: GameConcept,
  filtersInput?: Partial<GameFilters>,
): { system: string; userText: string } {
  const directives = buildPlayerDirectivesBlock(filtersInput);
  const genrePlaybook = GENRE_PLAYBOOKS[concept.genre];
  const repairRef = `GENRE CONTEXT (${genrePlaybook.name}): Preserve core mechanics (${genrePlaybook.corePhysics[0]}) and avoid pitfalls (${genrePlaybook.commonPitfallsToAvoid.join(' ')}).`;
  const system = `${REPAIR_GAME_SYSTEM_PROMPT}\n\n${repairRef}\n\n${directives}`;
  const safeError = error.trim().slice(0, 1200);
  const safeHtml = html.slice(0, 90_000);
  const userText = [
    'Fix this bug and return the full corrected HTML.',
    `RUNTIME / BOOT ERROR:\n${safeError}`,
    `GAME_CONCEPT SUMMARY:\n${JSON.stringify({
      title: concept.title,
      genre: concept.genre,
      cameraView: concept.cameraView,
      controls: concept.controls,
      artDirection: concept.artDirection,
    })}`,
    `BROKEN HTML:\n${safeHtml}`,
    'Return ONLY the full corrected HTML document starting with <!DOCTYPE html>, with no markdown fences and no explanation.',
  ].join('\n\n');
  return { system, userText };
}

const CROP_BOX_SCHEMA = {
  type: 'object',
  required: ['x', 'y', 'w', 'h'],
  properties: {
    x: { type: 'number', description: 'Normalized left 0..1' },
    y: { type: 'number', description: 'Normalized top 0..1' },
    w: { type: 'number', description: 'Normalized width 0.04..1' },
    h: { type: 'number', description: 'Normalized height 0.04..1' },
  },
} as const;

const ENTITY_SCHEMA = {
  type: 'object',
  required: ['name', 'fromImage', 'behavior', 'spawnRule', 'visual'],
  properties: {
    name: { type: 'string' },
    fromImage: { type: 'string' },
    behavior: { type: 'string' },
    spawnRule: { type: 'string' },
    visual: { type: 'string' },
    cropBox: CROP_BOX_SCHEMA,
  },
} as const;

export const EMIT_GAME_CONCEPT_TOOL: Anthropic.Tool = {
  name: 'emit_game_concept',
  description:
    'Emit a complete, playful endless arcade game concept derived directly from the provided photo or doodle while honoring all PLAYER DIRECTIVES.',
  input_schema: {
    type: 'object',
    required: [
      'title',
      'tagline',
      'detectedSubjects',
      'genre',
      'cameraView',
      'whyThisGame',
      'player',
      'controls',
      'obstacles',
      'collectibles',
      'powerUps',
      'enemies',
      'difficultyCurve',
      'scoring',
      'artDirection',
      'audioVibe',
      'announcerLines',
      'gameOverText',
      'deathLines',
      'vibe',
      'difficulty',
    ],
    properties: {
      title: { type: 'string', description: 'Punchy game title (max 32 chars)' },
      tagline: { type: 'string', description: 'Playful 1-line hook (max 80 chars)' },
      detectedSubjects: {
        type: 'array',
        items: { type: 'string' },
        description: 'Every subject identified in the photo or doodle',
      },
      genre: { type: 'string', enum: [...CONCRETE_GENRES] },
      cameraView: { type: 'string', enum: [...CONCRETE_CAMERA_VIEWS] },
      whyThisGame: {
        type: 'string',
        description: 'One sentence linking what was seen in the image to this game',
      },
      player: {
        type: 'object',
        required: ['name', 'fromImage', 'look', 'abilities'],
        properties: {
          name: { type: 'string' },
          fromImage: { type: 'string' },
          look: { type: 'string' },
          abilities: { type: 'array', items: { type: 'string' } },
          cropBox: CROP_BOX_SCHEMA,
        },
      },
      controls: {
        type: 'object',
        required: ['keyboard', 'touch', 'summary'],
        properties: {
          keyboard: { type: 'string' },
          touch: { type: 'string' },
          summary: { type: 'string' },
        },
      },
      obstacles: { type: 'array', items: ENTITY_SCHEMA },
      collectibles: { type: 'array', items: ENTITY_SCHEMA },
      powerUps: { type: 'array', items: ENTITY_SCHEMA },
      enemies: { type: 'array', items: ENTITY_SCHEMA },
      difficultyCurve: {
        type: 'object',
        required: ['startSpeed', 'speedRampPer10s', 'startSpawnRate', 'maxSpawnRate', 'lives', 'milestones'],
        properties: {
          startSpeed: { type: 'number' },
          speedRampPer10s: { type: 'number' },
          startSpawnRate: { type: 'number' },
          maxSpawnRate: { type: 'number' },
          lives: { type: 'integer' },
          milestones: {
            type: 'array',
            items: {
              type: 'object',
              required: ['atSeconds', 'description'],
              properties: {
                atSeconds: { type: 'number' },
                description: { type: 'string' },
              },
            },
          },
        },
      },
      scoring: {
        type: 'object',
        required: ['pointsPerSecond', 'pickupPoints', 'comboRule', 'milestones'],
        properties: {
          pointsPerSecond: { type: 'number' },
          pickupPoints: { type: 'number' },
          comboRule: { type: 'string' },
          milestones: {
            type: 'array',
            items: {
              type: 'object',
              required: ['score', 'callout'],
              properties: {
                score: { type: 'number' },
                callout: { type: 'string' },
              },
            },
          },
        },
      },
      artDirection: {
        type: 'object',
        required: [
          'graphicsStyle',
          'colorGrading',
          'palette',
          'backgroundLayers',
          'particles',
          'screenShake',
          'imageCrops',
        ],
        properties: {
          graphicsStyle: { type: 'string', enum: [...CONCRETE_GRAPHICS_STYLES] },
          colorGrading: { type: 'string', enum: [...COLOR_GRADING_FILTERS] },
          palette: {
            type: 'array',
            items: { type: 'string' },
            description: '5 hex colors: [bg, primary, secondary, accent, text]',
          },
          backgroundLayers: { type: 'array', items: { type: 'string' } },
          particles: { type: 'string' },
          screenShake: { type: 'string', enum: ['low', 'medium', 'high', 'max'] },
          imageCrops: {
            type: 'array',
            items: {
              type: 'object',
              required: ['id', 'role', 'label', 'box'],
              properties: {
                id: { type: 'string' },
                role: {
                  type: 'string',
                  enum: ['player', 'obstacle', 'collectible', 'powerUp', 'enemy', 'background'],
                },
                label: { type: 'string' },
                box: CROP_BOX_SCHEMA,
              },
            },
          },
        },
      },
      audioVibe: {
        type: 'object',
        required: ['music', 'sfx'],
        properties: {
          music: { type: 'string' },
          sfx: { type: 'string' },
        },
      },
      announcerLines: {
        type: 'array',
        items: { type: 'string' },
        description: '6-10 short hype lines matching the vibe setting',
      },
      gameOverText: { type: 'string' },
      deathLines: {
        type: 'object',
        additionalProperties: { type: 'string' },
        description: 'Map of obstacle name to funny cause-of-death line',
      },
      vibe: { type: 'string', enum: [...CONCRETE_VIBE_LEVELS] },
      difficulty: { type: 'string', enum: [...CONCRETE_DIFFICULTY_LEVELS] },
    },
  },
};
