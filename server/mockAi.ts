import type {
  CompactObjectSummary,
  GameRules,
  LevelObject,
  ObjectMutation,
} from '../shared/types.js';
import { ROLE_DEFAULT_COLORS } from '../shared/types.js';

const FILLER_PATTERNS: RegExp[] = [
  /^(whoa|woah|wow|nice|cool|awesome|sick|sweet|oh|ooh|ahh|aha|haha|hehe|lol|lmao|oops|uh|um|hmm|hey|yo|wait|hold on|wait a second|oh no|let'?s go|lets go|no way|bro|dude|okay|ok|alright|good|great|yeah|yes|yep|nah|nope|what|huh|damn|dang|shoot|whoa nice|oh man|so close|almost|got it|yay|woo|woohoo)[!.,?\s]*$/i,
];

const COMMAND_KEYWORDS =
  /(gravity|float|moon|space|lava|floor|laser|turret|shoot|fire|spawn|enemy|enemies|chaser|patrol|reset|normal|default|rain|snow|ember|matrix|neon|blueprint|dim|original|fast|speed|turbo|slow|bullet|time|big|giant|huge|tiny|small|mini|jump|bounce|bouncy|trampoline|spring|ice|icy|slippery|friction|hazard|spike|portal|moving|move|dissolve|break|crumble|platform|glow|dark|red|blue|purple|green|tint|mug|cup|book|lamp|keyboard|plant|desk|laptop|can|monitor|vinyl|tape|doodle|everything|all)/i;

export function buildMockSceneBlueprint(sceneHint?: string): Record<string, unknown> {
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
