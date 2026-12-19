import type {
  CompactObjectSummary,
  DoodleStroke,
  GameConcept,
  GameFilters,
  GameRules,
  LevelObject,
  ObjectMutation,
  Point2D,
} from '../shared/types.js';
import { ROLE_DEFAULT_COLORS } from '../shared/types.js';
import { strokesToSurfaces } from '../shared/geometry.js';
import { sanitizeGameFilters, validateAndSanitizeGameConcept } from '../shared/guardrails.js';

const FILLER_PATTERNS: RegExp[] = [
  /^(whoa|woah|wow|nice|cool|awesome|sick|sweet|oh|ooh|ahh|aha|haha|hehe|lol|lmao|oops|uh|um|hmm|hey|yo|wait|hold on|wait a second|oh no|let'?s go|lets go|no way|bro|dude|okay|ok|alright|good|great|yeah|yes|yep|nah|nope|what|huh|damn|dang|shoot|whoa nice|oh man|so close|almost|got it|yay|woo|woohoo)[!.,?\s]*$/i,
];

const COMMAND_KEYWORDS =
  /(gravity|float|moon|space|lava|floor|laser|turret|shoot|fire|spawn|enemy|enemies|chaser|patrol|reset|normal|default|rain|snow|ember|matrix|neon|blueprint|dim|original|fast|speed|turbo|slow|bullet|time|big|giant|huge|tiny|small|mini|jump|bounce|bouncy|trampoline|spring|ice|icy|slippery|friction|hazard|spike|portal|moving|move|dissolve|break|crumble|platform|glow|dark|red|blue|purple|green|tint|mug|cup|book|lamp|keyboard|plant|desk|laptop|can|monitor|vinyl|tape|doodle|wheel|bumper|roof|truck|everything|all)/i;

function clamp01(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function buildStrokeAnchoredMockBlueprint(
  strokes: DoodleStroke[],
  sceneHint?: string,
): Record<string, unknown> {
  const surfaces = strokesToSurfaces(strokes);
  const walkablePoints: Point2D[] = [];
  const loopCenters: Array<{ x: number; y: number; w: number; h: number }> = [];

  for (const s of strokes) {
    if (s.points.length === 0) continue;
    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;
    let len = 0;
    for (let i = 0; i < s.points.length; i++) {
      const p = s.points[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (i > 0) len += Math.hypot(p.x - s.points[i - 1].x, p.y - s.points[i - 1].y);
      if (s.role !== 'hazard') walkablePoints.push(p);
    }
    const endDist = Math.hypot(
      s.points[s.points.length - 1].x - s.points[0].x,
      s.points[s.points.length - 1].y - s.points[0].y,
    );
    if (s.points.length >= 6 && len > 0.08 && endDist < Math.max(0.06, len * 0.22)) {
      loopCenters.push({
        x: (minX + maxX) * 0.5,
        y: (minY + maxY) * 0.5,
        w: clamp01(maxX - minX, 0.08, 0.16),
        h: clamp01(maxY - minY, 0.055, 0.12),
      });
    }
  }

  const sortedByX = [...walkablePoints].sort((a, b) => a.x - b.x || b.y - a.y);
  const leftmost = sortedByX[0] ?? { x: 0.14, y: 0.72 };
  const spawn = {
    x: clamp01(leftmost.x + 0.02, 0.06, 0.9),
    y: clamp01(leftmost.y - 0.08, 0.1, 0.84),
  };

  const farHighCandidates = walkablePoints
    .filter((pt) => Math.hypot(pt.x - spawn.x, pt.y - spawn.y) >= 0.25)
    .sort((a, b) => a.y - b.y || b.x - a.x);
  const highest = farHighCandidates[0] ?? sortedByX[sortedByX.length - 1] ?? { x: 0.82, y: 0.28 };
  const goal = {
    x: clamp01(highest.x, 0.08, 0.92),
    y: clamp01(highest.y - 0.085, 0.1, 0.78),
    label: 'Summit Beacon',
  };

  const hintLower = (sceneHint || '').toLowerCase();
  const isTruckHint = hintLower.includes('truck') || hintLower.includes('car') || loopCenters.length >= 2;
  const subject = isTruckHint ? 'a hand-drawn vehicle' : 'a hand-drawn sketch';
  const themeName = isTruckHint ? 'Turbo Sketch Climb' : 'Living Ink World';

  const objects: Array<Omit<LevelObject, 'color'>> = [];

  // Anchor trampolines on detected closed loops (e.g., wheels) or a mid-lower stroke point
  if (loopCenters.length > 0) {
    loopCenters.slice(0, 2).forEach((loop, idx) => {
      objects.push({
        id: `doodle_loop_bounce_${idx + 1}`,
        realLabel: isTruckHint ? (idx === 0 ? 'Front Wheel' : 'Rear Wheel') : `Sketch Wheel ${idx + 1}`,
        gameRole: 'trampoline',
        gameTagline: isTruckHint
          ? `${idx === 0 ? 'Front' : 'Rear'} Wheel → Turbo Bounce Tire`
          : `Drawn Loop ${idx + 1} → Spring Trampoline`,
        anchoredPart: isTruckHint ? (idx === 0 ? 'front wheel' : 'rear wheel') : 'drawn loop',
        x: clamp01(loop.x - loop.w * 0.5, 0.03, 0.97 - loop.w),
        y: clamp01(loop.y - loop.h * 0.5, 0.08, 0.92 - loop.h),
        w: loop.w,
        h: loop.h,
        bouncyMultiplier: 1.75,
      });
    });
  } else if (surfaces.length > 0) {
    const midPt = sortedByX[Math.floor(sortedByX.length * 0.35)] ?? { x: 0.35, y: 0.68 };
    objects.push({
      id: 'doodle_stroke_bounce',
      realLabel: 'Sketch Spring',
      gameRole: 'trampoline',
      gameTagline: 'Sketch Spring → Boost Pad',
      anchoredPart: 'mid-left stroke',
      x: clamp01(midPt.x - 0.055, 0.04, 0.86),
      y: clamp01(midPt.y - 0.045, 0.1, 0.85),
      w: 0.11,
      h: 0.055,
      bouncyMultiplier: 1.7,
    });
  }

  // Place 3 collectibles along the drawn stroke path
  const collectibleFractions = [0.28, 0.56, 0.78];
  collectibleFractions.forEach((frac, idx) => {
    const pt = sortedByX[Math.min(sortedByX.length - 1, Math.floor(sortedByX.length * frac))];
    if (!pt) return;
    objects.push({
      id: `doodle_spark_${idx + 1}`,
      realLabel: isTruckHint ? `Nitro Spark ${idx + 1}` : `Ink Orb ${idx + 1}`,
      gameRole: 'collectible',
      gameTagline: isTruckHint ? `Chassis Spark → Nitro Orb` : `Ink Path → Bonus Orb`,
      anchoredPart: 'drawn contour',
      x: clamp01(pt.x - 0.028, 0.03, 0.91),
      y: clamp01(pt.y - 0.1, 0.08, 0.84),
      w: 0.055,
      h: 0.07,
    });
  });

  // Place a hazard anchored to a far/lower stroke away from spawn & goal
  const hazardCandidate = [...sortedByX]
    .reverse()
    .find(
      (pt) =>
        Math.hypot(pt.x - spawn.x, pt.y - spawn.y) > 0.22 &&
        Math.hypot(pt.x - goal.x, pt.y - goal.y) > 0.2,
    );
  if (hazardCandidate) {
    objects.push({
      id: 'doodle_edge_hazard',
      realLabel: isTruckHint ? 'Rear Bumper' : 'Spiky Ink Edge',
      gameRole: 'hazard',
      gameTagline: isTruckHint ? 'Rear Bumper → Exhaust Hazard' : 'Ink Edge → Danger Zone',
      anchoredPart: isTruckHint ? 'rear bumper' : 'lower edge',
      x: clamp01(hazardCandidate.x - 0.045, 0.04, 0.87),
      y: clamp01(hazardCandidate.y - 0.045, 0.12, 0.86),
      w: 0.09,
      h: 0.05,
    });
  }

  return {
    subject,
    themeName,
    palette: {
      accent: '#22d3ee',
      glow: '#c084fc',
      backgroundTint: 'rgba(8, 12, 28, 0.35)',
    },
    spawn,
    goal,
    objects: objects.map((obj) => ({
      ...obj,
      color: ROLE_DEFAULT_COLORS[obj.gameRole],
    })),
  };
}

export function buildMockSceneBlueprint(
  sceneHint?: string,
  strokes?: DoodleStroke[],
): Record<string, unknown> {
  if (strokes && strokes.length > 0) {
    return buildStrokeAnchoredMockBlueprint(strokes, sceneHint);
  }

  const hint = (sceneHint || '').toLowerCase();
  const isDoodle = hint.includes('doodle') || hint.includes('draw');

  const objects: Omit<LevelObject, 'color'>[] = isDoodle
    ? [
        {
          id: 'doodle_start',
          realLabel: 'Ink Start Ledge',
          gameRole: 'platform',
          gameTagline: 'Ink Start Ledge → Solid Platform',
          x: 0.05,
          y: 0.78,
          w: 0.24,
          h: 0.06,
        },
        {
          id: 'doodle_spring',
          realLabel: 'Coiled Spring',
          gameRole: 'trampoline',
          gameTagline: 'Coiled Spring → Super Trampoline',
          x: 0.34,
          y: 0.72,
          w: 0.12,
          h: 0.065,
          bouncyMultiplier: 1.75,
        },
        {
          id: 'doodle_spikes',
          realLabel: 'Red Zigzag Spikes',
          gameRole: 'hazard',
          gameTagline: 'Red Zigzag Spikes → Spike Pit',
          x: 0.5,
          y: 0.84,
          w: 0.17,
          h: 0.06,
        },
        {
          id: 'doodle_slider',
          realLabel: 'Floating Ink Bar',
          gameRole: 'moving_platform',
          gameTagline: 'Floating Ink Bar → Moving Platform',
          x: 0.45,
          y: 0.5,
          w: 0.19,
          h: 0.05,
          moving: true,
        },
        {
          id: 'doodle_coin',
          realLabel: 'Sketch Star',
          gameRole: 'collectible',
          gameTagline: 'Sketch Star → Bonus Star',
          x: 0.52,
          y: 0.35,
          w: 0.055,
          h: 0.07,
        },
        {
          id: 'doodle_summit',
          realLabel: 'Upper Marker Ledge',
          gameRole: 'platform',
          gameTagline: 'Upper Marker Ledge → Summit Platform',
          x: 0.72,
          y: 0.34,
          w: 0.22,
          h: 0.055,
        },
      ]
    : [
        {
          id: 'obj_keyboard',
          realLabel: 'Mechanical Keyboard',
          gameRole: 'platform',
          gameTagline: 'Mechanical Keyboard → Launch Deck',
          x: 0.05,
          y: 0.78,
          w: 0.27,
          h: 0.07,
        },
        {
          id: 'obj_mug',
          realLabel: 'Coffee Mug',
          gameRole: 'trampoline',
          gameTagline: 'Coffee Mug → Espresso Trampoline',
          x: 0.37,
          y: 0.67,
          w: 0.1,
          h: 0.13,
          bouncyMultiplier: 1.75,
        },
        {
          id: 'obj_books',
          realLabel: 'Book Stack',
          gameRole: 'platform',
          gameTagline: 'Book Stack → Mid-Air Bridge',
          x: 0.52,
          y: 0.53,
          w: 0.19,
          h: 0.08,
        },
        {
          id: 'obj_plant',
          realLabel: 'Spiky Cactus',
          gameRole: 'hazard',
          gameTagline: 'Spiky Cactus → Prickly Hazard',
          x: 0.57,
          y: 0.79,
          w: 0.1,
          h: 0.12,
        },
        {
          id: 'obj_sticky',
          realLabel: 'Sticky Note',
          gameRole: 'collectible',
          gameTagline: 'Sticky Note → Power Token',
          x: 0.59,
          y: 0.39,
          w: 0.055,
          h: 0.07,
        },
        {
          id: 'obj_lamp',
          realLabel: 'Desk Lamp',
          gameRole: 'moving_platform',
          gameTagline: 'Desk Lamp → Hover Beam',
          x: 0.73,
          y: 0.36,
          w: 0.2,
          h: 0.06,
          moving: true,
        },
      ];

  return {
    subject: isDoodle ? 'a sketchbook obstacle course' : 'a studio desk with keyboard, mug, books, cactus, and lamp',
    themeName: isDoodle ? 'Sketchbook Arcade' : 'Midnight Studio Desk',
    palette: {
      accent: '#22d3ee',
      glow: '#c084fc',
      backgroundTint: 'rgba(8, 12, 28, 0.42)',
    },
    spawn: { x: 0.14, y: 0.68 },
    goal: { x: 0.84, y: 0.25, label: isDoodle ? 'Checkered Flag' : 'Golden Trophy' },
    objects: objects.map((obj) => ({
      ...obj,
      color: ROLE_DEFAULT_COLORS[obj.gameRole],
    })),
  };
}

function findMentionedObject(
  phraseLower: string,
  objects: CompactObjectSummary[],
): CompactObjectSummary | undefined {
  for (const obj of objects) {
    const words = obj.realLabel
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    if (phraseLower.includes(obj.realLabel.toLowerCase()) || words.some((w) => phraseLower.includes(w))) {
      return obj;
    }
  }
  return undefined;
}

export function buildMockMutation(
  phrase: string,
  _gameRules: GameRules,
  objects: CompactObjectSummary[],
): Record<string, unknown> {
  const cleaned = phrase.trim();
  const lower = cleaned.toLowerCase();

  // Smart filler filtering
  if (!cleaned || FILLER_PATTERNS.some((re) => re.test(cleaned))) {
    return { ignored: true };
  }

  // Also ignore short casual phrases that don't contain any game/world keywords
  const words = lower.split(/\s+/).filter(Boolean);
  if (words.length <= 4 && !COMMAND_KEYWORDS.test(lower)) {
    return { ignored: true };
  }

  if (/\b(reset|back to normal|undo everything|clear rules|default rules)\b/i.test(lower)) {
    return {
      ignored: false,
      resetAll: true,
      announcerLine: 'SYSTEM RESTORED! Physics and hazards reset to baseline.',
    };
  }

  const rulesPatch: Record<string, unknown> = {};
  const visualFX: Record<string, unknown> = {};
  const objectMutations: ObjectMutation[] = [];
  const spawnEnemies: Array<{ type: 'chaser' | 'patrol' | 'turret'; speed: number; count: number }> = [];
  const callouts: string[] = [];

  if (/(zero|no|low|moon|space)\s*(gravity|grav)/i.test(lower) || /\bfloat(ing)?\b/i.test(lower)) {
    rulesPatch.gravity = 240;
    rulesPatch.lowGravityFloat = true;
    rulesPatch.maxJumps = 4;
    callouts.push('ZERO-G ENGAGED');
  } else if (/(heavy|high|super|crush)\s*(gravity|grav)/i.test(lower)) {
    rulesPatch.gravity = 2850;
    rulesPatch.lowGravityFloat = false;
    callouts.push('HEAVY GRAVITY SLAM');
  }

  if (/floor\s*(is\s*)?lava|\blava\b/i.test(lower)) {
    rulesPatch.floorIsLava = true;
    visualFX.weather = 'embers';
    visualFX.screenTint = 'rgba(249, 115, 22, 0.14)';
    callouts.push('FLOOR IS LAVA');
  }

  if (/(laser|turret|shoot)/i.test(lower)) {
    const target = findMentionedObject(lower, objects);
    if (target) {
      objectMutations.push({
        id: target.id,
        realLabel: target.realLabel,
        shootsLasers: true,
      });
      callouts.push(`${target.realLabel.toUpperCase()} ARMED WITH LASERS`);
    } else if (/spawn/i.test(lower)) {
      spawnEnemies.push({ type: 'turret', speed: 120, count: 1 });
      callouts.push('LASER TURRET DEPLOYED');
    } else if (objects.length > 0) {
      const fallbackObj = objects.find((o) => o.gameRole !== 'collectible') ?? objects[0];
      objectMutations.push({
        id: fallbackObj.id,
        realLabel: fallbackObj.realLabel,
        shootsLasers: true,
      });
      callouts.push(`${fallbackObj.realLabel.toUpperCase()} TURNED LASER TURRET`);
    }
  }

  if (/(trampoline|bouncy|bounce|spring)/i.test(lower)) {
    const target = findMentionedObject(lower, objects);
    if (target) {
      objectMutations.push({
        id: target.id,
        realLabel: target.realLabel,
        gameRole: 'trampoline',
        bouncyMultiplier: 2.15,
      });
      callouts.push(`${target.realLabel.toUpperCase()} → MEGA BOUNCE`);
    } else {
      rulesPatch.bounciness = 2.4;
      callouts.push('HYPER BOUNCE PHYSICS');
    }
  }

  if (/(dissolve|crumble|vanish|fragile)/i.test(lower)) {
    const target = findMentionedObject(lower, objects) ?? objects[0];
    if (target) {
      objectMutations.push({
        id: target.id,
        realLabel: target.realLabel,
        dissolveOnTouch: true,
      });
      callouts.push(`${target.realLabel.toUpperCase()} IS NOW FRAGILE`);
    }
  }

  if (/(spawn|add|summon|send)\b.*(chaser|enemy|monster|ghost|drone|boss)/i.test(lower) || /\bchaser\b/i.test(lower)) {
    const countMatch = lower.match(/\b([2-4])\b/);
    spawnEnemies.push({
      type: 'chaser',
      speed: 175,
      count: countMatch ? Number(countMatch[1]) : 1,
    });
    callouts.push('HUNTER CHASER SPAWNED');
  } else if (/\bpatrol\b/i.test(lower)) {
    spawnEnemies.push({ type: 'patrol', speed: 150, count: 1 });
    callouts.push('PATROL DRONE DEPLOYED');
  }

  if (/(neon\s*rain|\brain\b)/i.test(lower)) {
    visualFX.weather = 'neon_rain';
    visualFX.glowIntensity = 1.65;
    callouts.push('NEON STORM INCOMING');
  } else if (/\bsnow\b|\bblizzard\b/i.test(lower)) {
    visualFX.weather = 'snow';
    rulesPatch.friction = 0.96;
    callouts.push('BLIZZARD & ICY FOOTING');
  } else if (/\bmatrix\b|\bcyber\b/i.test(lower)) {
    visualFX.weather = 'matrix';
    visualFX.filterMode = 'neon_blueprint';
    visualFX.screenTint = 'rgba(16, 185, 129, 0.14)';
    callouts.push('MATRIX OVERDRIVE');
  }

  if (/(ice|icy|slippery)/i.test(lower)) {
    rulesPatch.friction = 0.975;
    callouts.push('ICE RINK PHYSICS');
  }

  if (/(turbo|super\s*speed|fast|hyper)/i.test(lower)) {
    rulesPatch.moveSpeed = 580;
    callouts.push('TURBO SPEED BOOST');
  } else if (/(slow\s*mo|slow\s*motion|bullet\s*time)/i.test(lower)) {
    rulesPatch.timeScale = 0.45;
    callouts.push('BULLET-TIME SLOWMO');
  }

  if (/(giant|huge|big)\s*(player|hero|mode|me)?/i.test(lower)) {
    rulesPatch.playerScale = 1.65;
    callouts.push('GIANT HERO MODE');
  } else if (/(tiny|mini|small|ant)\s*(player|hero|mode|me)?/i.test(lower)) {
    rulesPatch.playerScale = 0.6;
    callouts.push('MICRO HERO MODE');
  }

  if (/(triple|quad|infinite|mega|super)\s*jump/i.test(lower)) {
    rulesPatch.maxJumps = 5;
    rulesPatch.jumpForce = 820;
    callouts.push('AIR-JUMP OVERDRIVE');
  }

  if (/blueprint/i.test(lower)) {
    visualFX.filterMode = 'neon_blueprint';
    callouts.push('NEON BLUEPRINT MODE');
  }

  const hasEffect =
    Object.keys(rulesPatch).length > 0 ||
    Object.keys(visualFX).length > 0 ||
    objectMutations.length > 0 ||
    spawnEnemies.length > 0;

  if (!hasEffect) {
    return { ignored: true };
  }

  return {
    ignored: false,
    ...(Object.keys(rulesPatch).length > 0 ? { rulesPatch } : {}),
    ...(Object.keys(visualFX).length > 0 ? { visualFX } : {}),
    ...(objectMutations.length > 0 ? { objectMutations } : {}),
    ...(spawnEnemies.length > 0 ? { spawnEnemies } : {}),
    announcerLine: `${callouts.join(' + ')}!`,
  };
}

/**
 * Deterministic Stage 1 Game Concept generator for MOCK_APIS mode and offline testing.
 * Honors all 6 player filters and adapts flavor to optional sceneHint.
 */
export function buildMockGameConcept(
  filtersInput?: Partial<GameFilters>,
  sceneHint?: string,
): GameConcept {
  const filters = sanitizeGameFilters(filtersInput);
  const hint = (sceneHint || '').toLowerCase();

  let base: Record<string, unknown>;

  if (/\b(car|truck|road|race|highway|wheel|drive)\b/.test(hint)) {
    base = {
      title: 'Turbo Sketch Drift',
      tagline: 'Weave through infinite sketchy highway traffic at absurd speed!',
      detectedSubjects: ['Hand-drawn Car', 'Winding Road', 'Traffic Cones', 'Turbo Sparks'],
      genre: 'lane_racer',
      cameraView: 'pseudo_3d_lanes',
      whyThisGame: 'A car on a road begs to become a 3-lane endless highway racer with nitro hops.',
      player: {
        name: 'Sketch Racer',
        fromImage: 'Hand-drawn car in the foreground',
        look: 'Cutout doodle car with glowing tire trails',
        abilities: ['3-lane drift', 'Nitro hop over cones'],
        cropBox: { x: 0.22, y: 0.42, w: 0.48, h: 0.36 },
      },
      obstacles: [
        {
          name: 'Rogue Cone',
          fromImage: 'Roadside hazard scribble',
          behavior: 'Rushes down a highway lane toward your bumper',
          spawnRule: 'Spawns in single and double-lane patterns as speed ramps',
          visual: 'High-contrast hazard cutout',
          cropBox: { x: 0.65, y: 0.55, w: 0.24, h: 0.26 },
        },
        {
          name: 'Pothole Slammer',
          fromImage: 'Dark road patch',
          behavior: 'Blocks a lane unless you switch or nitro hop',
          spawnRule: 'Appears after 20 seconds',
          visual: 'Jagged dark hazard mark',
        },
      ],
      collectibles: [
        {
          name: 'Nitro Spark',
          fromImage: 'Bright road highlight',
          behavior: 'Spinning golden spark that boosts score and combo',
          spawnRule: 'Lines up along daring lane changes',
          visual: 'Glowing arcade star',
        },
      ],
      powerUps: [
        {
          name: 'Bumper Shield',
          fromImage: 'Chrome gleam',
          behavior: 'Absorbs one crash and triggers a hype callout',
          spawnRule: 'Every 14 seconds',
          visual: 'Cyan energy ring',
        },
      ],
      enemies: [],
      gameOverText: 'FENDER BENDER! BACK ON THE ASPHALT!',
      deathLines: {
        'Rogue Cone': 'Coned at 140 MPH! That orange plastic won.',
        'Pothole Slammer': 'Swallowed whole by a sketchy pothole!',
      },
    };
  } else if (/\b(bird|wing|cloud|sky|plane|fly|flap)\b/.test(hint)) {
    base = {
      title: 'Cloud Flap Frenzy',
      tagline: 'One-tap your way through endless sky pillars and storm clouds!',
      detectedSubjects: ['Winged Hero', 'Fluffy Clouds', 'Sky Towers', 'Sunbeams'],
      genre: 'one_tap_flyer',
      cameraView: 'side_scroller',
      whyThisGame: 'A flying subject and open sky naturally turn into a snappy one-tap flyer.',
      player: {
        name: 'Sky Flapper',
        fromImage: 'Flying subject in the middle',
        look: 'Flapping image cutout that tilts with velocity',
        abilities: ['Instant one-tap flap', 'Tight gap threading'],
        cropBox: { x: 0.24, y: 0.28, w: 0.42, h: 0.36 },
      },
      obstacles: [
        {
          name: 'Storm Pillar',
          fromImage: 'Vertical cloud/background column',
          behavior: 'Scrolls left with narrow glowing gaps',
          spawnRule: 'Spawns steadily with tightening gap height',
          visual: 'Tall neon-edged barrier',
          cropBox: { x: 0.68, y: 0.2, w: 0.24, h: 0.6 },
        },
      ],
      collectibles: [
        {
          name: 'Feather Coin',
          fromImage: 'Bright highlight',
          behavior: 'Floats in the sweet spot of each gap',
          spawnRule: 'One per gate',
          visual: 'Golden spinning star',
        },
      ],
      powerUps: [
        {
          name: 'Tailwind Bubble',
          fromImage: 'Cloud puff',
          behavior: 'Shields one mid-air bonk',
          spawnRule: 'Every 12 seconds',
          visual: 'Glowing cyan shield orb',
        },
      ],
      enemies: [],
      gameOverText: 'CRASH LANDING! FLAP AGAIN!',
      deathLines: {
        'Storm Pillar': 'Bonked straight into a Storm Pillar!',
        'the Ground': 'Gravity remains undefeated.',
      },
    };
  } else if (/\b(stair|climb|tower|jump|cat|mountain|shelf)\b/.test(hint)) {
    base = {
      title: 'Infinite Climb Hop',
      tagline: 'Bounce skyward off sketchy ledges and dodge airborne chaos!',
      detectedSubjects: ['Agile Jumper', 'Stacked Ledges', 'Spring Pads', 'Sky Critter'],
      genre: 'vertical_jumper',
      cameraView: 'vertical_scroller',
      whyThisGame: 'Vertical structure and heights immediately invite an endless upward jumper.',
      player: {
        name: 'Bounce Hero',
        fromImage: 'Main foreground character',
        look: 'Cutout sprite with energetic bounce squash',
        abilities: ['Wrap-around horizontal steer', 'Stomp hazards from above'],
        cropBox: { x: 0.26, y: 0.3, w: 0.44, h: 0.4 },
      },
      obstacles: [
        {
          name: 'Grumpy Drone',
          fromImage: 'Upper scene object',
          behavior: 'Patrols horizontally across upper altitude lanes',
          spawnRule: 'Appears above 300px climb',
          visual: 'Hovering cutout hazard',
          cropBox: { x: 0.62, y: 0.2, w: 0.26, h: 0.26 },
        },
      ],
      collectibles: [
        {
          name: 'Altitude Gem',
          fromImage: 'Bright accent',
          behavior: 'Hovers over risky moving platforms',
          spawnRule: 'Randomly placed above ledges',
          visual: 'Sparkling star',
        },
      ],
      powerUps: [
        {
          name: 'Super Spring',
          fromImage: 'Coil highlight',
          behavior: 'Launches skyward with temporary shield',
          spawnRule: 'Every 15 platforms',
          visual: 'Electric boost orb',
        },
      ],
      enemies: [],
      gameOverText: 'LONG WAY DOWN! BOUNCE BACK!',
      deathLines: {
        'Grumpy Drone': 'Body-checked by a Grumpy Drone mid-leap!',
        'the Endless Abyss': 'Missed the ledge and met the abyss!',
      },
    };
  } else {
    base = {
      title: 'Desk Escape Rush',
      tagline: 'Roll down an infinite desk dodging rogue staplers & grabbing sparks!',
      detectedSubjects: ['Soda Can Hero', 'Messy Desk Runway', 'Coffee Mug', 'Rogue Stapler'],
      genre: 'endless_runner',
      cameraView: 'pseudo_3d_lanes',
      whyThisGame: 'Everyday desk objects transform into a chaotic 3-lane endless escape run.',
      player: {
        name: 'Fizz Can Hero',
        fromImage: 'Hero object near center of frame',
        look: 'Cutout hero sprite with fizzy neon trail',
        abilities: ['3-lane sidestep', 'Fizz jump over hazards'],
        cropBox: { x: 0.25, y: 0.32, w: 0.36, h: 0.44 },
      },
      obstacles: [
        {
          name: 'Attack Stapler',
          fromImage: 'Desk obstacle on the right',
          behavior: 'Slides relentlessly down one of the 3 desk lanes',
          spawnRule: 'Spawns in escalating waves as speed increases',
          visual: 'Snapping cutout hazard with red neon outline',
          cropBox: { x: 0.58, y: 0.5, w: 0.28, h: 0.3 },
        },
        {
          name: 'Spilled Espresso',
          fromImage: 'Coffee mug region',
          behavior: 'Wide lane blocker you can jump clean over',
          spawnRule: 'Mixes into waves after 20 seconds',
          visual: 'Steaming dark splash hazard',
        },
      ],
      collectibles: [
        {
          name: 'Fizz Bubble',
          fromImage: 'Bright highlight in photo',
          behavior: 'Awards points and builds up to a 4x combo multiplier',
          spawnRule: 'Spawns in tempting lane trails',
          visual: 'Golden glowing arcade orb',
        },
      ],
      powerUps: [
        {
          name: 'Carbonation Shield',
          fromImage: 'Neon glow accent',
          behavior: 'Blocks one stapler collision with a huge burst',
          spawnRule: 'Spawns every 12-16 seconds',
          visual: 'Pulsing cyan energy ring',
        },
      ],
      enemies: [],
      gameOverText: 'CRUSHED AT THE OFFICE! RUN IT BACK!',
      deathLines: {
        'Attack Stapler': 'Stapled flat to the desk! HR has been notified.',
        'Spilled Espresso': 'Wiped out in a scalding espresso slick!',
      },
    };
  }

  return validateAndSanitizeGameConcept(base, filters);
}
