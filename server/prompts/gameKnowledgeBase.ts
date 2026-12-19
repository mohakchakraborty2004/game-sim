import type {
  ConcreteCameraView,
  ConcreteGenre,
  ConcreteGraphicsStyle,
  GameConcept,
  GameFilters,
} from '../../shared/types.js';
import { sanitizeGameFilters } from '../../shared/guardrails.js';

export interface ShowcaseReference {
  source: string;
  url: string;
  /** `*` applies across genres; otherwise the reference is injected only for these playbooks. */
  genreIds: '*' | readonly ConcreteGenre[];
  takeaways: string;
}

export interface GenrePlaybook {
  id: ConcreteGenre;
  name: string;
  referenceGames: string[];
  subArchetypes: string[];
  directorSummary: string;
  corePhysics: string[];
  proceduralSpawning: string[];
  riskRewardAndJuice: string[];
  commonPitfallsToAvoid: string[];
}

export interface CameraBlueprint {
  id: ConcreteCameraView;
  name: string;
  renderingRecipe: string[];
}

export interface StyleCraftGuide {
  id: ConcreteGraphicsStyle;
  name: string;
  canvasRecipe: string[];
  snapImageUsage: string;
}

/**
 * Curated 2D & arcade game showcases researched to inform both Stage 1 (Game Director)
 * and Stage 2 (Game Builder).
 */
export const SHOWCASE_REFERENCES: readonly ShowcaseReference[] = [
  {
    source: 'js13kGames rules',
    url: 'https://js13kgames.com/rules',
    genreIds: '*',
    takeaways:
      'Browser games must work from a self-contained package with no external resources; favor procedural shapes, compact reusable geometry, and synthesized audio that still gives the game a distinct visual and sound identity.',
  },
  {
    source: 'PICO-8 official specifications',
    url: 'https://pico-8.com/',
    genreIds: '*',
    takeaways:
      'The 128×128 display, 16-color palette, and four sound channels reward a strong focal silhouette, a deliberately limited palette, and a few reusable sound motifs; use those constraints as a style reference, not a literal output limit.',
  },
  {
    source: 'itch.io PICO-8 game showcase',
    url: 'https://itch.io/games/released/tag-pico-8',
    genreIds: '*',
    takeaways:
      'A broad playable catalog spanning platformers, racing, puzzles, and action games; browse it for compact premises, genre variations, and how limited palettes can still distinguish game worlds.',
  },
  {
    source: 'Poki: Subway Surfers',
    url: 'https://poki.com/en/g/subway-surfers',
    genreIds: ['endless_runner'],
    takeaways:
      'An endless forward run built around lane changes, jumping, rolling, coins, and power-ups; escalating speed makes obstacle readability and short recovery-to-restart loops central to the feel.',
  },
  {
    source: 'CrazyGames: Moto X3M',
    url: 'https://www.crazygames.com/game/moto-x3m',
    genreIds: ['lane_racer', 'endless_runner'],
    takeaways:
      'A side-view bike game uses ramps, loops, flips, and timed landings to make vehicle control expressive; place hazards so speed and stunt choices trade against clean completion.',
  },
  {
    source: 'Newgrounds: Geometry Arena',
    url: 'https://www.newgrounds.com/portal/view/590575',
    genreIds: ['shoot_em_up', 'dodge_survive'],
    takeaways:
      'A top-down survival shooter separates movement from aiming, then ties enemy kills and collectible score multipliers into a readable arena loop.',
  },
  {
    source: 'Newgrounds: Geometry Neon Dash',
    url: 'https://www.newgrounds.com/portal/view/689968',
    genreIds: ['rhythm_dash'],
    takeaways:
      'A geometric rhythm platformer communicates danger through spare neon shapes and builds replay around obstacle timing, collectible stars, and score chasing.',
  },
  {
    source: 'itch.io: CrossGunr D+',
    url: 'https://aktanedev.itch.io/crossgunr',
    genreIds: ['shoot_em_up'],
    takeaways:
      'A PICO-8 caravan bullet-hell shooter pairs dense dodging with a high-impact EX ability, boss health bars, score comparison, and a restart option close at hand.',
  },
  {
    source: "Jake Gordon's JavaScript Racer: curves",
    url: 'https://codeincomplete.com/posts/javascript-racer-v2-curves/',
    genreIds: ['lane_racer'],
    takeaways:
      'A practical OutRun-like Canvas road recipe: project near and far road segments to screen space, accumulate curve offsets, and layer roadside sprites by depth; pair with Lou’s pseudo-3D notes for projection fundamentals.',
  },
  {
    source: "Lou's Pseudo-3D Page",
    url: 'https://www.extentofthejam.com/pseudo/',
    genreIds: ['lane_racer'],
    takeaways:
      'Use perspective scaling and scanline or segment-based road drawing to create a convincing 2D pseudo-3D horizon; keep road edges, lane markers, and roadside objects consistent with the same depth projection.',
  },
] as const;

export const GENRE_PLAYBOOKS: Record<ConcreteGenre, GenrePlaybook> = {
  endless_runner: {
    id: 'endless_runner',
    name: 'Endless Runner',
    referenceGames: ['Subway Surfers', 'Canabalt', 'Chrome Dino', 'Crossy Road'],
    subArchetypes: [
      '3-lane perspective runner (switch lanes + jump/roll over barriers)',
      'Side-scrolling rooftop chunk runner (Canabalt / Chrome Dino jump + duck)',
      'Hop-lane traffic crosser (Crossy Road forward hop across moving hazards)',
    ],
    directorSummary:
      'Auto-moving forward run with 3-lane switching or side-scroll jump/duck; great for characters, desks, hallways, streets, animals, or objects escaping an environment.',
    corePhysics: [
      'Use crisp eased lane interpolation (lerp factor ~16*dt) OR snappy variable-height jump (release jump early cuts upward vy by 0.5x) with heavier fall gravity (1.35x rise gravity).',
      'Implement 90ms coyote time and 120ms jump buffering; duck/slide shrinks player hitbox height by ~45% for 0.45s and fast-falls if pressed mid-air.',
      'Scale forward speed smoothly from difficultyCurve.startSpeed with speedRampPer10s, capped at a playable ceiling (~2.8x startSpeed).',
    ],
    proceduralSpawning: [
      'Use MODULAR PRE-TESTED CHUNKS instead of pure random obstacle drops: e.g. [single blocker], [2-lane wall with 1 guaranteed open lane], [low hurdle + coin arc above], [overhead beam requiring slide], [staggered slalom].',
      'Fair gap rule: minimum spacing between consecutive threats >= currentSpeed * 0.52 (adjusted for reaction time) and jumpable gaps never exceed 0.78 * maxJumpDistance.',
      'Place coin/collectible trails along the OPTIMAL dodge path (arcs over hurdles, lines through the safe lane) to subconsciously guide the player.',
    ],
    riskRewardAndJuice: [
      'Reward near-misses (passing within 18px of a barrier or jumping tightly over one) with "+NEAR MISS" sparks and combo charge.',
      'Add speed lines at screen edges above 1.6x speed, dust puffs on landing/lane-swap, squash-and-stretch on jump/land, and magnet/shield/turbo power-ups.',
    ],
    commonPitfallsToAvoid: [
      'Never block all 3 lanes simultaneously with unjumpable full-height barriers.',
      'Never spawn a coin line directly inside an unavoidable lethal hitbox.',
    ],
  },

  lane_racer: {
    id: 'lane_racer',
    name: 'Lane Racer',
    referenceGames: ['OutRun', 'Hang-On', 'Road Fighter', 'Pole Position', 'Subway Surfers'],
    subArchetypes: [
      'Pseudo-3D horizon highway racer (OutRun sweeping curves, rumble strips, Z-scaled traffic)',
      'Top-down high-speed freeway weaver (Road Fighter turbo lanes, oil slicks, nitro boosts)',
      '3-lane stunt drifter (drift sparks, ramp hops over roadblocks, slipstream boost)',
    ],
    directorSummary:
      'High-speed arcade driving/dodging through traffic, cones, and boosts; ideal for cars, bikes, trucks, skateboards, roads, or anything on wheels.',
    corePhysics: [
      'Give steering snappy lateral acceleration + quick counter-steer responsiveness, tilting/banking the vehicle sprite proportionally to lateral velocity.',
      'On pseudo-3D curves, apply subtle outward centrifugal drift (`playerX -= curve * speedRatio * dt`) so curves feel physical and steering into them feels heroic.',
      'Include a secondary boost/nitro hop or slipstream surge (Space/Up/Tap) that briefly spikes speed, widens FOV/speed lines, and boosts score multiplier.',
    ],
    proceduralSpawning: [
      'Spawn traffic cars in readable formations (single cruiser, staggered chicane, slow truck + fast sports car) always leaving at least one overtake corridor.',
      'Compute relative closing speed (`playerSpeed - trafficSpeed`) so traffic moves visibly forward while still approaching at a readable rate.',
      'Place nitro pads, boost gates, or coin ribbons in daring overtake lanes and apexes of curves.',
    ],
    riskRewardAndJuice: [
      'Near-miss overtake bonus: passing closely beside a traffic vehicle triggers a whoosh SFX, spark flash, "+CLOSE PASS" popup, and increments combo multiplier.',
      'Draw alternating road rumble strips, passing roadside landmarks/billboards (reusing SNAP_IMAGE crops!), tire skid marks on sharp turns, and engine pitch linked to speed.',
    ],
    commonPitfallsToAvoid: [
      'Never let traffic spawn on top of each other or form an impassable 3-lane wall at identical Z.',
      'Avoid sluggish boat-like steering that makes fast lane switches feel unresponsive.',
    ],
  },

  one_tap_flyer: {
    id: 'one_tap_flyer',
    name: 'One-Tap Flyer',
    referenceGames: ['Flappy Bird', 'Jetpack Joyride', 'Badland', 'Helicopter Game'],
    subArchetypes: [
      'Discrete flap-impulse gate threader (Flappy Bird rhythm tapping through vertical gaps)',
      'Hold-to-thrust jetpack runner (Jetpack Joyride continuous climb + telegraphed lasers & missiles)',
      'Cave/tunnel momentum glider (oscillating vertical corridor + collectible rings)',
    ],
    directorSummary:
      'Pure one-button flight (tap to flap or hold to rise) threading vertical gaps, lasers, and pickups; natural fit for birds, planes, clouds, floating snacks, or flying doodles.',
    corePhysics: [
      'Flappy mode: crisp upward impulse (`vy = -370` to `-420`), strong gravity (`1050`–`1250`), terminal downward velocity cap (`+520`), and nose pitch lerped to `clamp(vy / 520, -0.5, 0.85)`.',
      'Jetpack mode: smooth upward thrust while holding pointer/Space (`ay = -1450`), gentle fall when released, plus floor/ceiling slide without instant ceiling death.',
      'Use a generous ~75% circular/elliptical hitbox centered inside the sprite so grazing a pillar corner feels fair.',
    ],
    proceduralSpawning: [
      'Constrain consecutive gap center changes (`|nextGapY - prevGapY| <= horizontalDist * 0.55`) so every gate transition is physically reachable.',
      'Start with welcoming gap height (~3.6x player height), tightening gradually with score, and introduce moving gates or telegraphed laser beams (0.7s dotted warning line before firing) after 20s.',
      'Place bonus collectibles slightly off-center inside gaps or in curved coin ribbons between gates for risk-reward mastery.',
    ],
    riskRewardAndJuice: [
      'Emit wing-flap feather/exhaust particles on every tap, add a subtle chime + "+1" popup on clearing each gate, and reward swooping through center rings with combo multipliers.',
      'Power-ups: protective bubble shield (absorbs 1 bonk + knocks player safely to gap center), slow-mo breeze, or coin magnet.',
    ],
    commonPitfallsToAvoid: [
      'Never spawn a gate gap at extreme top/bottom right after the opposite extreme.',
      'Never start the first obstacle immediately on screen — give 1.2s of open air after pressing start.',
    ],
  },

  vertical_jumper: {
    id: 'vertical_jumper',
    name: 'Vertical Jumper',
    referenceGames: ['Doodle Jump', 'Downwell', 'Icy Tower', 'Mega Jump'],
    subArchetypes: [
      'Auto-bounce endless climber (Doodle Jump springs, moving/breakable ledges, wrap-around)',
      'Stomp-and-climb tower hopper (bounce off airborne enemies to chain combos higher)',
      'Wall-kick / spring-chain vertical ascent (rapid upward combos with jetpack bursts)',
    ],
    directorSummary:
      'Endless upward climb with auto-bounce platforms, horizontal screen wrap-around, springs, jetpacks, and stompable hazards; great for characters, stairs, cats, plants, towers, or vertical scenes.',
    corePhysics: [
      'Auto-bounce ONLY when falling (`vy > 0`) and feet cross platform top (`prevBottom <= plat.y + 10 && newBottom >= plat.y`). Passing upward through platforms never collides.',
      'Horizontal steering uses responsive acceleration + linear air friction AND seamless horizontal screen wrap-around (`if (x < -w/2) x = W + w/2`).',
      'Camera scrolls upward smoothly whenever `player.y < cameraY + H * 0.42`, never scrolling backward; falling below `cameraY + H + 30` triggers death (or rescues if lives > 1).',
    ],
    proceduralSpawning: [
      'Compute theoretical max jump height `maxJumpH = (bounceV * bounceV) / (2 * gravity)` and strictly cap vertical spacing between consecutive SOLID platforms to `<= 0.72 * maxJumpH`.',
      'Platform mix evolves with height: Static -> Moving horizontal oscillators -> Single-use Vanishing -> Breakable decoys (NEVER place two breakables consecutively without a guaranteed solid path!).',
      'Attach Spring pads (1.55x bounce) to ~15% of ledges and spawn Jetpack / Propeller pickups (2.2s invulnerable rocket climb) every ~18-25 platforms.',
    ],
    riskRewardAndJuice: [
      'Stomp mechanic: landing on top of patrolling aerial hazards destroys them with hitstop + big bounce + "+STOMP" bonus; touching from below/sides deals damage.',
      'Squash player horizontally on bounce takeoff, stretch vertically at peak speed, and show altitude milestone banners ("1000m!", "STRATOSPHERE!").',
    ],
    commonPitfallsToAvoid: [
      'Never generate an impossible vertical gap larger than max jump height.',
      'Never strand the player on startup — always place a centered starter platform directly beneath spawn.',
    ],
  },

  shoot_em_up: {
    id: 'shoot_em_up',
    name: "Shoot-'em-up",
    referenceGames: ['Geometry Wars', 'CrossGunr D+ (PICO-8)', 'EX TERRA', 'Luftrausers', 'Asteroids'],
    subArchetypes: [
      'Vertical caravan bullet-hell shmup (auto-fire spread shots, choreographed enemy waves)',
      '360-degree arena twin-stick/auto-aim blaster (Geometry Wars / Asteroids swarm survival)',
      'Side-scrolling arcade space/sky blaster (R-Type / Gradius wave formations + mini-bosses)',
    ],
    directorSummary:
      'High-octane arcade blasting with auto-fire (plus burst/bomb input), geometric enemy formations, bullet-canceling explosions, and chaining score multipliers.',
    corePhysics: [
      'Use crisp zero-lag 8-way movement (or smooth pointer-follow drag on touch) with a small forgiving bullet-hell core hitbox (~55% of sprite size, visually marked with a glowing center core).',
      'Auto-fire continuously while playing so the player focuses on weaving and aiming; Space/Tap-hold triggers a rechargeable Overdrive Burst / Screen-Clear Shockwave.',
      'Pool all bullets, enemy shots, and particles in pre-allocated arrays for rock-solid 60fps even with 80+ projectiles on screen.',
    ],
    proceduralSpawning: [
      'Spawn CHOREOGRAPHED FORMATIONS, not isolated random enemies: V-squadrons, sine-wave swoopers, circling turret drones, and periodic heavy mini-bosses every 30s.',
      'Design distinct readable enemy bullet patterns (3-way aimed fan, slow expanding radial ring, telegraphed vertical laser beam) with high-contrast glowing cores so bullets always pop against the background.',
      'Defeating enemies drops glowing score gems/combo orbs that magnetically pull toward the player when nearby.',
    ],
    riskRewardAndJuice: [
      'Implement Vlambeer / PICO-8 shmup juice: 2-frame white hit-flash on damaged enemies, 35ms micro-hitstop on heavy kills, bullet-canceling shockwave when a mini-boss explodes, and graze sparks when dodging within 14px of enemy bullets.',
      'Weapon power-ups (Spread Shot, Rapid Twin Laser, Orbiting Shield) visibly upgrade bullet cadence and sound pitch.',
    ],
    commonPitfallsToAvoid: [
      'Never spawn enemies directly on top of the player — enter cleanly from off-screen edges or show a 0.6s warp-in reticle.',
      'Never let enemy bullets blend into background colors; always give bullets a bright white inner core + neon halo.',
    ],
  },

  dodge_survive: {
    id: 'dodge_survive',
    name: 'Dodge & Survive',
    referenceGames: ['Super Hexagon', 'Poor Bunny (Poki)', 'Pigments (PICO-8)', 'Vampire Survivors', 'PICOHOT'],
    subArchetypes: [
      'Single-screen arena hazard weaver (telegraphed dashes, lasers, bouncing saws + golden pickups)',
      'Pulsing geometric wave dodger (Super Hexagon style closing patterns with guaranteed exit gaps)',
      'Swarm kiting survivor (herding pursuing threats while grabbing combo relics & shockwave bombs)',
    ],
    directorSummary:
      'Pure kinetic survival inside a tight arena against escalating, telegraphed hazard waves with graze bonuses and clutch dash/bomb saves.',
    corePhysics: [
      'Ultra-responsive 2D movement (WASD/Arrows or smooth touch drag) with crisp acceleration and an optional short Dash (Space/Double-tap) granting 0.18s of invulnerability on a 2.5s cooldown.',
      'Keep player hitbox forgiving (~70% of visual sprite) and draw a clear movement ribbon/trail so the eye tracks player position effortlessly.',
    ],
    proceduralSpawning: [
      'TELEGRAPH EVERY FAST HAZARD: show a pulsing red warning icon/laser sightline at the arena edge for 0.55s–0.75s before a dasher or beam crosses the screen.',
      'Mix 3–4 readable threat behaviors that unlock over difficultyCurve milestones: (1) straight edge-shooters, (2) bouncing ricochet hazards, (3) slow homing chasers with capped turn rate, (4) sweeping cross-beams.',
      'Use rubber-band wave pacing: 12 seconds of escalating pressure followed by a 2.5-second breather + golden bonus pickup burst.',
    ],
    riskRewardAndJuice: [
      'Reward close calls (graze within 16px of a hazard) with spark ticks, "+GRAZE" micro-popups, and combo multiplier escalation.',
      'Pickups spawn away from the player in slightly risky spots to prevent corner-camping; Shockwave power-ups vaporize all nearby hazards with hitstop + ring blast.',
    ],
    commonPitfallsToAvoid: [
      'Never spawn a hazard directly on the player or fire an instant off-screen beam with zero warning telegraph.',
      'Avoid letting homing enemies turn faster than the player can juke around them.',
    ],
  },

  catch_collect: {
    id: 'catch_collect',
    name: 'Catch & Collect',
    referenceGames: ['Fruit Ninja', 'Kaboom!', 'WarioWare Micro-Catchers', 'PICO-8 Juggle Arcade'],
    subArchetypes: [
      'Horizontal basket/character catcher (catch falling goodies, dodge bombs/rotten hazards, chain streaks)',
      'Parabolic arc juggler/slicer (items launch up from bottom with gravity arcs; grab golden combos, avoid bombs)',
      'Top-down magnetic collector rush (dash across arena scooping timed combo chains before hazards sweep in)',
    ],
    directorSummary:
      'High-tempo collecting and hazard-dodging where chaining catches builds fever multipliers while bombs/decoys punish greedy grabs.',
    corePhysics: [
      'Snappy horizontal (or 2D) movement with quick burst speed, generous magnet-assisted catch radius on goodies (~115% of sprite), and tighter forgiving hitbox on bombs/hazards (~75%).',
      'Give falling/tossed items distinct arcs and gentle spin rotation so their landing point is readable 0.8s ahead.',
    ],
    proceduralSpawning: [
      'Spawn items in rhythmic clusters and sweeping cascades (left-to-right arcs, alternating drops) so skilled players can chain every single pickup without impossible split-screen drops.',
      'Mix high-value golden/rare items (fast fall, 3x points) and clear visual hazards/bombs (pulsing red warning halo + hiss trail) alongside regular pickups.',
      'Keep horizontal travel distance between consecutive required catches within `0.85 * playerSpeed * fallTimeDiff`.',
    ],
    riskRewardAndJuice: [
      'Streak meter: every consecutive catch increases multiplier (1x -> 2x -> 3x -> 5x FEVER MODE with golden aura and faster music); dropping a golden item or playing too safe decays the streak.',
      'Squash-and-stretch catcher on every catch, rising musical pitch scale on consecutive catches (C-D-E-G-A-C!), and Magnet / Slow-Mo / Bomb-Shield power-ups.',
    ],
    commonPitfallsToAvoid: [
      'Never drop two mandatory items simultaneously on opposite edges of the screen if missing loses a life.',
      'Always differentiate collectible silhouettes and colors strongly from hazards.',
    ],
  },

  rhythm_dash: {
    id: 'rhythm_dash',
    name: 'Rhythm Dash',
    referenceGames: ['Geometry Dash', 'Super Hexagon', 'The Impossible Game', 'Bit.Trip Runner'],
    subArchetypes: [
      'Beat-synced side-scrolling spike/block jumper (Geometry Dash auto-run, jump pads, speed portals)',
      'Pulsing lane-beat dasher (tap on beat to vault hazards and hit rhythm boost rings)',
      'Gravity-flip endless corridor (one-tap flips between floor and ceiling on the musical pulse)',
    ],
    directorSummary:
      'Hypnotic beat-driven one-button dash where background pulses, obstacle rhythms, and WebAudio basslines lock to a driving BPM.',
    corePhysics: [
      'Drive a shared musical beat clock (`beatFreq = bpm / 60`, `beatPulse = Math.pow(1 - (beatPhase % 1), 3)`) that pulses background grids, obstacle glows, and WebAudio bass hits in lockstep.',
      'Geometry Dash signature feel: crisp snappy jump (`vy = -590`, `gravity = 2100`), 90-degree sprite rotation per jump arc, 110ms jump buffer, AND holding Space/Pointer auto-jumps cleanly on the exact frame of landing!',
      'Instant death + <0.35s zero-friction restart so players stay locked in rhythm flow.',
    ],
    proceduralSpawning: [
      'Snap obstacle chunks to musical beat intervals (`chunkSpacing = speed * beatDuration * 2`) using pre-tested rhythmic patterns: [single spike], [double spike], [step-up block + jump pad], [low block plateau + coin above], [speed-up / gravity-invert portal].',
      'Guarantee every jump landing zone has a safe flat landing pad (width >= 1.4x player width) before the next spike.',
      'Add glowing yellow auto-bounce jump pads and cyan mid-air jump orbs that reward tapping right on the beat.',
    ],
    riskRewardAndJuice: [
      'Sync visual world pulse (horizon grid glow, speaker rings, color shift every 16 beats) directly to the WebAudio step sequencer.',
      'Leave a crisp glowing geometric trail behind the dashing cube/sprite, shatter into 24 flying fragments on crash, and celebrate every 8-beat streak with hype callouts.',
    ],
    commonPitfallsToAvoid: [
      'Never place spikes at arbitrary sub-pixel intervals that desync from jump landing length.',
      'Never require frame-perfect pixel jumps without jump buffering and forgiving (~75%) spike triangle hitboxes.',
    ],
  },
};

export const CAMERA_BLUEPRINTS: Record<ConcreteCameraView, CameraBlueprint> = {
  side_scroller: {
    id: 'side_scroller',
    name: 'Side-scroller',
    renderingRecipe: [
      'Render 3 parallax depth layers moving at 0.15x (distant sky/tinted SNAP_IMAGE backdrop), 0.45x (midground silhouettes/landmarks), and 1.0x (active ground/obstacles).',
      'Keep player anchored around x = 20%–26% of screen width so 74%+ of the viewport gives generous forward sightline.',
      'Add foreground ground texture scrolling smoothly modulo tile width and subtle camera vertical follow/shake.',
    ],
  },
  top_down: {
    id: 'top_down',
    name: 'Top-down',
    renderingRecipe: [
      'Render a crisp scrolling/tiled arena floor (subtle grid, road surface, or low-opacity SNAP_IMAGE texture) with clear arena border framing.',
      'Draw soft grounded drop shadows (`rgba(0,0,0,0.35)`, offset +4px/+6px) beneath every entity so depth and elevation pop immediately.',
      'Rotate player/hazards subtly toward movement velocity and use edge-pinned telegraph arrows for incoming off-screen threats.',
    ],
  },
  pseudo_3d_lanes: {
    id: 'pseudo_3d_lanes',
    name: 'Pseudo-3D lanes (behind the player)',
    renderingRecipe: [
      'Project a horizon line at ~34%–38% from top with a glowing sky/backdrop above (incorporating SNAP_IMAGE) and a perspective road/runway receding from bottom to horizon.',
      'Use Lou\'s Pseudo-3D / OutRun projection (`scale = cameraDepth / z`) or trapezoid segments drawn back-to-front (painter\'s algorithm) with alternating rumble strips, perspective lane dividers, and optional sweeping horizontal curve offsets.',
      'Scale every obstacle, pickup, and roadside prop smoothly by perspective `scale` as it approaches from horizon (`z = 1`) toward player (`z = 0`), sorting sprites back-to-front so closer entities cleanly overlap distant ones.',
    ],
  },
  vertical_scroller: {
    id: 'vertical_scroller',
    name: 'Vertical scroller',
    renderingRecipe: [
      'Scroll multi-layer vertical background bands (stars, clouds, speed streaks, or tinted SNAP_IMAGE parallax) smoothly with camera altitude or scroll speed.',
      'Keep gameplay bounds crisp with subtle side-wall rails or clean horizontal wrap-around indicators.',
      'Anchor vertical camera follow smoothly (e.g. climbing threshold at 42% screen height for jumpers, or full-screen bottom-anchored sightline for vertical shmups/racers).',
    ],
  },
};

export const VISUAL_STYLE_CRAFT: Record<ConcreteGraphicsStyle, StyleCraftGuide> = {
  pixel_art_8bit: {
    id: 'pixel_art_8bit',
    name: 'Pixel Art 8-bit',
    canvasRecipe: [
      'Render gameplay to a 1/4-resolution offscreen canvas (e.g. 240x135) and blit to the main canvas with `ctx.imageSmoothingEnabled = false` for authentic chunky pixels.',
      'Quantize sprite positions to integer offscreen pixels (`Math.round`), stick to crisp hard-edged shapes + 1px dark outlines, and use stepped 2-frame/4-frame animation cycles.',
    ],
    snapImageUsage:
      'Draw cropped window.SNAP_IMAGE regions onto the low-res offscreen canvas with `imageSmoothingEnabled = false` so the user photo/doodle automatically pixelates into 8-bit sprites!',
  },
  neon_vector: {
    id: 'neon_vector',
    name: 'Neon Vector',
    canvasRecipe: [
      'Set a deep midnight canvas (`#070a18`) with subtle perspective/arena wireframe grid lines that pulse on combos.',
      'Use crisp geometric strokes, `ctx.shadowBlur = 12..18`, bright white inner cores on projectiles/hazards, and additive (`globalCompositeOperation = "lighter"`) particle sparks & motion trails (Geometry Wars style).',
    ],
    snapImageUsage:
      'Frame window.SNAP_IMAGE cutouts inside glowing neon vector polygon borders with outer glow halos and render a low-opacity tinted version behind the laser grid.',
  },
  your_doodle: {
    id: 'your_doodle',
    name: 'Your Doodle (hand-drawn sprites cut from the image)',
    canvasRecipe: [
      'Draw a warm sketchbook/notebook grid background and render double-stroked wobbly hand-drawn ink outlines whose control points jitter gently every ~120ms ("boil" animation like Cuphead/Yoshi\'s Island).',
      'Use chunky marker fills, scribbled speed lines, and hand-lettered-style bold HUD badges.',
    ],
    snapImageUsage:
      'Feature window.SNAP_IMAGE cutouts prominently as the actual player, obstacles, and props using the concept\'s normalized crop boxes, framed with animated wobbly ink strokes so the player unmistakably plays inside their own drawing.',
  },
  flat_minimal: {
    id: 'flat_minimal',
    name: 'Flat Minimal',
    canvasRecipe: [
      'Use clean geometric silhouettes (rounded rects, crisp circles, bold triangles), generous breathing room, layered gradient atmosphere (Alto\'s Odyssey / Monument Valley clarity), and subtle soft drop shadows.',
      'Keep HUD ultra-clean with bold geometric counters and zero visual noise.',
    ],
    snapImageUsage:
      'Mask window.SNAP_IMAGE crops cleanly into rounded badges/circles for the hero and key targets, paired with colors sampled cleanly from the concept palette.',
  },
  retro_crt_arcade: {
    id: 'retro_crt_arcade',
    name: 'Retro CRT Arcade',
    canvasRecipe: [
      'Use high-contrast 1980s cabinet sprite styling, bold monospace arcade HUD (`1UP`, `HI-SCORE`), flashing "INSERT COIN / PRESS START" prompt, and crisp 4-frame explosion rings.',
      'Finish every frame with subtle horizontal CRT scanlines (1px dark bands every 3–4px), faint radial corner vignette, and slight phosphor bloom.',
    ],
    snapImageUsage:
      'Render window.SNAP_IMAGE crops with high-contrast retro cabinet borders and scanline overlay so the user photo looks like a digitized 1990s arcade sprite.',
  },
  paper_cutout: {
    id: 'paper_cutout',
    name: 'Paper Cut-out',
    canvasRecipe: [
      'Draw every entity with a thick crisp white scissor-cut border (4–5px) and an angled offset paper drop shadow (`rgba(0,0,0,0.32)`, +5px/+6px).',
      'Animate sprites with subtle stepped stop-motion tilt (±4 degrees every 110ms) over layered craft-paper parallax strips.',
    ],
    snapImageUsage:
      'Cut window.SNAP_IMAGE crop boxes like photo-collage stickers with thick white paper rims and cast shadows so the photo feels hand-cut with scissors.',
  },
};

export const UNIVERSAL_GAME_FEEL_RULES = `UNIVERSAL 2D ARCADE POLISH & GAME FEEL (distilled from js13kGames, PICO-8, Poki & classic coin-ops):
- Juice Triad: pair every meaningful impact/pickup with (1) directional pooled particles, (2) brief screen shake or 2-frame hit-flash, and (3) synthesized WebAudio SFX.
- Hitstop & Weight: on big collisions, enemy kills, or shield breaks, apply a 30–60ms hitstop freeze frame and squash-and-stretch deformation (scaleX/scaleY spring back to 1.0).
- Fair Readability: telegraph fast/off-screen hazards 0.5–0.7s ahead with glowing edge arrows or dotted sightlines; keep player hitboxes forgiving (~75–80% of visual sprite); never generate mathematically impossible gaps or walls.
- Risk-Reward Flow: reward close calls/grazes and daring pickup lines with rising combo multipliers, floating "+POINTS" popups, and hype announcer banners; make death-to-restart instant (<0.35s on R / Space / Tap).`;

export const WEBAUDIO_COOKBOOK = `PROCEDURAL WEBAUDIO SYNTH COOKBOOK (zero external audio files; unlock on first key/pointer gesture):
- Route all oscillators through a master GainNode (0.18) -> DynamicsCompressorNode -> destination so overlapping SFX never clip.
- Coin/Pickup: rapid two-tone square/triangle arpeggio (e.g. 880Hz -> 1320Hz, 0.09s exponential decay), stepping pitch up slightly per combo streak!
- Jump/Flap: upward sine/triangle frequency sweep (240Hz -> 580Hz over 0.11s).
- Laser/Shoot: downward sawtooth sweep (860Hz -> 160Hz over 0.08s) through a lowpass BiquadFilter.
- Crash/Explosion: short white-noise AudioBuffer burst through a lowpass filter sweeping 1400Hz -> 120Hz + low 120Hz -> 45Hz sawtooth thump.
- Optional BGM Pulse: lightweight 16th-note chiptune bassline sequencer scheduled off ctx.currentTime (triangle/sawtooth minor pentatonic notes) whose tempo scales subtly with game speed (muteable with M key).`;

/**
 * Builds the curated arcade reference catalog injected into Stage 1 (Game Director).
 * Keeps token usage lean while exposing rich archetypes and indie/web showcase patterns.
 */
export function buildDirectorKnowledgeBlock(filtersInput?: Partial<GameFilters>): string {
  const filters = sanitizeGameFilters(filtersInput);
  const catalogLines = (Object.values(GENRE_PLAYBOOKS) as GenrePlaybook[]).map(
    (g) =>
      `- ${g.id} (${g.name} — refs: ${g.referenceGames.slice(0, 3).join(', ')}): ${g.directorSummary} Sub-styles: ${g.subArchetypes.join(' | ')}.`,
  );

  const sections = [
    'ARCADE GAME KNOWLEDGE BASE (curated from browser-game showcases and 2D arcade references):',
    'RESEARCHED SHOWCASE PATTERNS (use these as mechanic and presentation references; invent original characters, names, and scenes):',
    ...SHOWCASE_REFERENCES.map(
      (reference) => `- ${reference.source}: ${reference.takeaways} Reference: ${reference.url}`,
    ),
    '',
    ...catalogLines,
    'Design principle: pick a specific, inventive sub-archetype that fits the image rather than a generic clone. Design modular fair obstacle patterns, telegraph fast threats, and build a clear risk-reward combo loop.',
  ];

  if (filters.genre !== 'auto') {
    const playbook = GENRE_PLAYBOOKS[filters.genre];
    sections.push(
      `\nSELECTED GENRE DEEP REFERENCE (${playbook.name}):`,
      `- Iconic references: ${playbook.referenceGames.join(', ')}`,
      `- Sub-archetypes to consider: ${playbook.subArchetypes.join('; ')}`,
      `- Spawning & fairness design: ${playbook.proceduralSpawning[0]}`,
      `- Signature juice & risk-reward: ${playbook.riskRewardAndJuice[0]}`,
    );
  }

  return sections.join('\n');
}

/**
 * Builds the targeted engineering & craft playbook injected into Stage 2 (Game Builder)
 * for the exact genre, cameraView, and graphicsStyle chosen in GAME_CONCEPT.
 */
export function buildBuilderKnowledgeBlock(concept: GameConcept): string {
  const genreGuide = GENRE_PLAYBOOKS[concept.genre];
  const cameraGuide = CAMERA_BLUEPRINTS[concept.cameraView];
  const styleGuide = VISUAL_STYLE_CRAFT[concept.artDirection.graphicsStyle];
  const relevantReferences = SHOWCASE_REFERENCES.filter(
    (reference) => reference.genreIds === '*' || reference.genreIds.includes(concept.genre),
  );

  return [
    `GAME BUILDER ENGINEERING PLAYBOOK — ${genreGuide.name.toUpperCase()} (References: ${genreGuide.referenceGames.join(', ')})`,
    'Use these researched examples for broad mechanics and presentation patterns; keep the game concept original:',
    ...relevantReferences.map(
      (reference) => `- ${reference.source}: ${reference.takeaways} (${reference.url})`,
    ),
    '',
    '1. GENRE PHYSICS & CONTROLS:',
    ...genreGuide.corePhysics.map((line) => `- ${line}`),
    '',
    '2. FAIR PROCEDURAL SPAWNING & PATTERNS:',
    ...genreGuide.proceduralSpawning.map((line) => `- ${line}`),
    '',
    '3. SIGNATURE RISK-REWARD & JUICE:',
    ...genreGuide.riskRewardAndJuice.map((line) => `- ${line}`),
    '',
    '4. PITFALLS TO AVOID:',
    ...genreGuide.commonPitfallsToAvoid.map((line) => `- ${line}`),
    '',
    `5. CAMERA BLUEPRINT (${cameraGuide.name}):`,
    ...cameraGuide.renderingRecipe.map((line) => `- ${line}`),
    '',
    `6. VISUAL STYLE CRAFT (${styleGuide.name}):`,
    ...styleGuide.canvasRecipe.map((line) => `- ${line}`),
    `- SNAP_IMAGE integration: ${styleGuide.snapImageUsage}`,
    '',
    UNIVERSAL_GAME_FEEL_RULES,
    '',
    WEBAUDIO_COOKBOOK,
  ].join('\n');
}
