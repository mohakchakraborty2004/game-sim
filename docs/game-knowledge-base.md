# Snap & Play: 2D & Arcade Game Knowledge Base

Canonical implementation: [`server/prompts/gameKnowledgeBase.ts`](../server/prompts/gameKnowledgeBase.ts) (injected dynamically by [`server/prompts/gamePrompts.ts`](../server/prompts/gamePrompts.ts)).

To keep generated single-file HTML5 Canvas games genuinely responsive, fair, visually distinct, and fun across every genre, Snap & Play embeds a structured, curated arcade game design knowledge base researched from real 2D/web arcade showcases.

---

## 1. Researched Arcade & 2D Web Game Showcases

| Showcase | Focus | Key Takeaways Baked into Prompts |
|---|---|---|
| **js13kGames** (`js13kgames.com`) | 13 KB zero-asset HTML5 Canvas games | Procedural Canvas 2D vector/polygon rendering, compact AABB/circle micro-physics, fixed-timestep loops, and procedural WebAudio SFX with zero external assets. |
| **PICO-8 / itch.io** (`#pico-8 #arcade #endless`) | Micro-arcade high-score gems (*PICOHOT*, *CrossGunr D+*, *Pigments*, *EX TERRA*) | The "Juice Triad" (hit flash, directional particles, screen shake), graze/close-call risk-reward multipliers, dynamic difficulty rubber-banding, and sub-second instant restarts. |
| **Poki & CrazyGames** | Instant browser endless hits (*Subway Surfers*, *Dino Run*, *Poor Bunny*, *Moto X3M*) | 3-second readability, auto-forward momentum, 1–2 inputs, escalating speed curves, and coin/pickup lines that guide players into risk-reward plays. |
| **Coolmath & Newgrounds** | Iconic reflex & minimalist arcade styles (*Geometry Wars*, *Super Hexagon*, *Downwell*, *Canabalt*, *Jetpack Joyride*) | Neon vector swarm feedback, beat-synced geometric minimalism, vertical stomp combat, modular rooftop chunks, and telegraphed beam attacks. |
| **Lou's Pseudo-3D Page & Jake Gordon's JS Racer** | Classic *OutRun* 2D canvas pseudo-3D road engines | Perspective scale (`d / z`), back-to-front trapezoid painter's algorithm, accumulated curve offsets, rumble strips, and Z-scaled roadside sprites. |

---

## 2. How Knowledge Is Injected (Keeping Prompts Fast & Focused)

- **Stage 1 — Game Director (`buildDirectorKnowledgeBlock`)**:
  - Injects a compact catalog of all **8 genres**, their iconic reference games, and multiple **sub-archetypes** (so Claude invents distinct games like an *OutRun* curve racer, *Jetpack Joyride* beam flyer, *Downwell* stomp climber, *Geometry Wars* arena blaster, or *Geometry Dash* beat jumper instead of repetitive clones).
  - If the player selected a specific `Genre` filter, injects the deep reference summary for that exact genre.
- **Stage 2 — Game Builder (`buildBuilderKnowledgeBlock`)**:
  - Injects **only the targeted playbooks** matching `GAME_CONCEPT`:
    1. **Genre Engineering Playbook** (`GENRE_PLAYBOOKS[concept.genre]`): physics constants/feel, fair modular procedural spawning rules, signature risk-reward & juice, and pitfalls to avoid.
    2. **Camera Blueprint** (`CAMERA_BLUEPRINTS[concept.cameraView]`): exact Canvas 2D projection/parallax/scrolling recipe (`side_scroller`, `top_down`, `pseudo_3d_lanes`, `vertical_scroller`).
    3. **Visual Style Craft Guide** (`VISUAL_STYLE_CRAFT[concept.artDirection.graphicsStyle]`): concrete Canvas 2D rendering recipe + how to composite `window.SNAP_IMAGE` cutouts (`pixel_art_8bit`, `neon_vector`, `your_doodle`, `flat_minimal`, `retro_crt_arcade`, `paper_cutout`).
    4. **Universal 2D Game-Feel Checklist**: Juice Triad, 30–60ms hitstop, squash & stretch, 0.5–0.7s hazard telegraphing, forgiving hitboxes, instant restarts.
    5. **Procedural WebAudio Cookbook**: master `DynamicsCompressorNode`, `jsfxr`-style pitch-bent SFX, and optional BPM-locked 16th-note chiptune bassline sequencer.
- **Repair Pass (`composeRepairPrompt`)**:
  - Includes a concise genre physics & pitfalls reminder so bug fixes preserve core gameplay feel.

---

## 3. Covered Genre Playbooks

1. **Endless Runner** (*Subway Surfers*, *Canabalt*, *Chrome Dino*, *Crossy Road*) — modular pre-tested obstacle chunks, coyote time + jump buffering, safe lane/gap invariants, near-miss sparks.
2. **Lane Racer** (*OutRun*, *Hang-On*, *Road Fighter*, *Pole Position*) — pseudo-3D road projection (`scale = cameraDepth / z`), curve centrifugal drift, overtake corridor guarantees, close-pass combo bonuses.
3. **One-Tap Flyer** (*Flappy Bird*, *Jetpack Joyride*, *Badland*, *Helicopter Game*) — flap impulse vs. hold-to-thrust feel, reachable consecutive gate transitions, telegraphed laser beams, forgiving circular hitboxes.
4. **Vertical Jumper** (*Doodle Jump*, *Downwell*, *Icy Tower*, *Mega Jump*) — falling-only auto-bounce, horizontal screen wrap-around, vertical spacing capped strictly below `0.72 * maxJumpH`, static/moving/vanishing/breakable platforms, springs, jetpacks, and enemy stomping.
5. **Shoot-'em-up** (*Geometry Wars*, *CrossGunr D+*, *EX TERRA*, *Luftrausers*, *Asteroids*) — auto-fire + burst/bomb, choreographed enemy formations, readable glowing bullet patterns, graze multipliers, 2-frame hit flash + hitstop.
6. **Dodge & Survive** (*Super Hexagon*, *Poor Bunny*, *Pigments*, *Vampire Survivors*, *PICOHOT*) — 0.55–0.75s edge/laser telegraphing, mixed threat behaviors, rubber-band breather beats, dash invuln + graze scoring.
7. **Catch & Collect** (*Fruit Ninja*, *Kaboom!*, *WarioWare*) — reachable rhythmic drop/arc clusters, generous catch radius vs. tight bomb hitbox, streak fever mode + rising musical pitch scale.
8. **Rhythm Dash** (*Geometry Dash*, *Super Hexagon*, *The Impossible Game*, *Bit.Trip Runner*) — shared WebAudio BPM beat clock, hold-to-auto-jump on landing + 110ms jump buffer, beat-snapped modular chunks, jump pads/orbs, sub-second restarts.
