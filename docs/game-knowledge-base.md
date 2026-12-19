# Snap & Play: 2D & Arcade Game Knowledge Base

Canonical implementation: [`server/prompts/gameKnowledgeBase.ts`](../server/prompts/gameKnowledgeBase.ts) (injected dynamically by [`server/prompts/gamePrompts.ts`](../server/prompts/gamePrompts.ts)).

To keep generated single-file HTML5 Canvas games genuinely responsive, fair, visually distinct, and fun across every genre, Snap & Play embeds a structured, curated arcade game design knowledge base researched from real 2D/web arcade showcases.

---

## 1. Researched Arcade & 2D Web Game Showcases

| Showcase | Focus | Key Takeaways Baked into Prompts |
|---|---|---|
| [js13kGames rules](https://js13kgames.com/rules) | Self-contained browser games | No external resources; use procedural shapes, reusable geometry, and synthesized audio to make a distinctive game from compact ingredients. |
| [PICO-8 specifications](https://pico-8.com/) and [itch.io PICO-8 catalog](https://itch.io/games/released/tag-pico-8) | Tiny-game constraints and a broad playable catalog | Use the 128×128 display, 16-color palette, and four sound channels as inspiration for strong silhouettes and intentional palettes, not as output requirements. Browse the catalog for compact concepts across platform, racing, puzzle, and action games. |
| [Poki: Subway Surfers](https://poki.com/en/g/subway-surfers) | Endless runner | Lane changes, jumps, rolls, coins, power-ups, speed escalation, clear obstacle reading, and fast run retries. |
| [CrazyGames: Moto X3M](https://www.crazygames.com/game/moto-x3m) | Side-view stunt racer | Make vehicle control expressive through ramps, loops, flips, and timed landings; balance speed and stunt choices against safe completion. |
| [Newgrounds: Geometry Arena](https://www.newgrounds.com/portal/view/590575) | Top-down survival shooter | Separate movement from aiming; connect enemy kills and collectible score multipliers to a readable arena loop. |
| [Newgrounds: Geometry Neon Dash](https://www.newgrounds.com/portal/view/689968) | Geometric rhythm platformer | Use spare neon shapes to mark danger and build replay around obstacle timing, collectibles, and score chasing. |
| [itch.io: CrossGunr D+](https://aktanedev.itch.io/crossgunr) | PICO-8 caravan bullet-hell shooter | Pair dense dodging with a high-impact ability, boss health bars, score comparison, and a nearby restart option. |
| [Jake Gordon's JavaScript Racer: curves](https://codeincomplete.com/posts/javascript-racer-v2-curves/) and [Lou's Pseudo-3D Page](https://www.extentofthejam.com/pseudo/) | *OutRun*-style Canvas pseudo-3D roads | Project road segments consistently, accumulate curve offsets, and layer roadside objects by depth. |

---

## 2. How Knowledge Is Injected (Keeping Prompts Fast & Focused)

- **Stage 1 — Game Director (`buildDirectorKnowledgeBlock`)**:
  - Injects the researched showcase takeaways and direct reference links alongside the genre catalog, so the Director can use concrete mechanic and presentation patterns while inventing an original game.
  - Injects a compact catalog of all **8 genres**, their iconic reference games, and multiple **sub-archetypes** (so Claude invents distinct games like an *OutRun* curve racer, *Jetpack Joyride* beam flyer, *Downwell* stomp climber, *Geometry Wars* arena blaster, or *Geometry Dash* beat jumper instead of repetitive clones).
  - If the player selected a specific `Genre` filter, injects the deep reference summary for that exact genre.
- **Stage 2 — Game Builder (`buildBuilderKnowledgeBlock`)**:
  - Injects **only the targeted playbooks** matching `GAME_CONCEPT`:
    1. **Relevant researched examples**: universal compact-game and PICO-8 guidance plus showcase pages matched to the chosen genre.
    2. **Genre Engineering Playbook** (`GENRE_PLAYBOOKS[concept.genre]`): physics constants/feel, fair modular procedural spawning rules, signature risk-reward & juice, and pitfalls to avoid.
    3. **Camera Blueprint** (`CAMERA_BLUEPRINTS[concept.cameraView]`): exact Canvas 2D projection/parallax/scrolling recipe (`side_scroller`, `top_down`, `pseudo_3d_lanes`, `vertical_scroller`).
    4. **Visual Style Craft Guide** (`VISUAL_STYLE_CRAFT[concept.artDirection.graphicsStyle]`): concrete Canvas 2D rendering recipe + how to composite `window.SNAP_IMAGE` cutouts (`pixel_art_8bit`, `neon_vector`, `your_doodle`, `flat_minimal`, `retro_crt_arcade`, `paper_cutout`).
    5. **Universal 2D Game-Feel Checklist**: hit feedback, 30–60ms hitstop, squash & stretch, 0.5–0.7s hazard telegraphing, forgiving hitboxes, instant restarts.
    6. **Procedural WebAudio Cookbook**: master `DynamicsCompressorNode`, pitch-bent SFX, and optional BPM-locked 16th-note chiptune bassline sequencer.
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
