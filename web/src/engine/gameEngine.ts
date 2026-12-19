import {
  DEFAULT_GAME_RULES,
  DEFAULT_VISUAL_FX,
  ROLE_DEFAULT_COLORS,
  type DoodleStroke,
  type EnemyType,
  type GameRules,
  type LevelBlueprint,
  type LevelObject,
  type MutationResponse,
  type SurfaceSegment,
  type VisualFX,
} from '../../../shared/types';
import { closestPointOnSegment, strokesToSurfaces } from '../../../shared/geometry';
import { clamp } from '../../../shared/guardrails';
import { ArcadeSoundEngine } from './sound';

export interface InputState {
  left: boolean;
  right: boolean;
  jumpHeld: boolean;
  jumpPressed: boolean;
}

export interface RuntimeObject extends LevelObject {
  baseX: number;
  baseY: number;
  curX: number;
  curY: number;
  prevX: number;
  prevY: number;
  movePhase: number;
  moveRange: number;
  laserCooldown: number;
  laserCharge: number;
  collected: boolean;
  dissolveState: 'solid' | 'shaking' | 'gone';
  dissolveTimer: number;
  bounceAnim: number;
  pulseFlash: number;
}

export interface RuntimeEnemy {
  id: string;
  type: EnemyType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  speed: number;
  shootTimer: number;
  color: string;
  phase: number;
}

export interface LaserBolt {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
}

export interface Particle {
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

export interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface WeatherDrop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  char?: string;
}

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseW: number;
  baseH: number;
  facing: 1 | -1;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  jumpsRemaining: number;
  scaleX: number;
  scaleY: number;
  invulnTimer: number;
  portalCooldown: number;
  blinkTimer: number;
  trail: Array<{ x: number; y: number; alpha: number }>;
}

export interface EngineSnapshot {
  score: number;
  totalCollectibles: number;
  deaths: number;
  won: boolean;
  activeEnemies: number;
  rules: GameRules;
  visualFX: VisualFX;
}

const BASE_PLAYER_W = 28;
const BASE_PLAYER_H = 34;
const COYOTE_TIME = 0.115;
const JUMP_BUFFER_TIME = 0.125;
const MATRIX_CHARS = '01アイウエオカキクケコ∑∆Ω⚡';

export class SnapPlayEngine {
  public worldW: number;
  public worldH: number;
  public blueprint: LevelBlueprint;
  public rules: GameRules;
  public visualFX: VisualFX;
  public objects: RuntimeObject[] = [];
  public strokes: DoodleStroke[] = [];
  public surfaces: SurfaceSegment[] = [];
  public enemies: RuntimeEnemy[] = [];
  public lasers: LaserBolt[] = [];
  public particles: Particle[] = [];
  public shockwaves: Shockwave[] = [];
  public weatherDrops: WeatherDrop[] = [];
  public player: PlayerState;

  public time = 0;
  public shakeTime = 0;
  public shakeMagnitude = 0;
  public score = 0;
  public totalCollectibles = 0;
  public deaths = 0;
  public won = false;
  public announcerText = '';
  public announcerTimer = 0;
  public announcerAccent = '#22d3ee';

  private sound: ArcadeSoundEngine;
  private enemyIdCounter = 0;

  constructor(
    blueprint: LevelBlueprint,
    sound: ArcadeSoundEngine,
    worldW = 960,
    worldH = 540,
  ) {
    this.blueprint = structuredClone(blueprint);
    this.sound = sound;
    this.worldW = worldW;
    this.worldH = worldH;
    this.rules = { ...DEFAULT_GAME_RULES };
    this.visualFX = { ...DEFAULT_VISUAL_FX };
    this.player = this.createInitialPlayer();
    this.rebuildObjectsFromBlueprint();
    this.initWeatherDrops();
  }

  public setWorldSize(worldW: number, worldH: number): void {
    const rx = worldW / this.worldW;
    const ry = worldH / this.worldH;
    this.worldW = worldW;
    this.worldH = worldH;
    this.player.x *= rx;
    this.player.y *= ry;
    for (const enemy of this.enemies) {
      enemy.x *= rx;
      enemy.y *= ry;
    }
    this.initWeatherDrops();
  }

  private createInitialPlayer(): PlayerState {
    return {
      x: this.blueprint.spawn.x * this.worldW,
      y: this.blueprint.spawn.y * this.worldH,
      vx: 0,
      vy: 0,
      baseW: BASE_PLAYER_W,
      baseH: BASE_PLAYER_H,
      facing: 1,
      grounded: false,
      coyoteTimer: 0,
      jumpBufferTimer: 0,
      jumpsRemaining: this.rules.maxJumps,
      scaleX: 1,
      scaleY: 1,
      invulnTimer: 0.5,
      portalCooldown: 0,
      blinkTimer: 2.5,
      trail: [],
    };
  }

  private rebuildObjectsFromBlueprint(): void {
    this.strokes = this.blueprint.strokes ? structuredClone(this.blueprint.strokes) : [];
    if (this.blueprint.surfaces && this.blueprint.surfaces.length > 0) {
      this.surfaces = structuredClone(this.blueprint.surfaces);
    } else if (this.strokes.length > 0) {
      this.surfaces = strokesToSurfaces(this.strokes);
    } else {
      this.surfaces = [];
    }

    this.objects = this.blueprint.objects.map((obj, idx) => ({
      ...obj,
      baseX: obj.x,
      baseY: obj.y,
      curX: obj.x,
      curY: obj.y,
      prevX: obj.x,
      prevY: obj.y,
      movePhase: idx * 1.15,
      moveRange: obj.gameRole === 'moving_platform' || obj.moving ? 0.085 : 0.07,
      laserCooldown: 1.4 + (idx % 3) * 0.45,
      laserCharge: 0,
      collected: false,
      dissolveState: 'solid',
      dissolveTimer: 0,
      bounceAnim: 0,
      pulseFlash: 0,
    }));
    this.totalCollectibles = this.objects.filter((o) => o.gameRole === 'collectible').length;
  }

  private initWeatherDrops(): void {
    this.weatherDrops = Array.from({ length: 75 }, () => ({
      x: Math.random() * this.worldW,
      y: Math.random() * this.worldH,
      vx: -30 + Math.random() * 60,
      vy: 140 + Math.random() * 240,
      size: 2 + Math.random() * 3,
      char: MATRIX_CHARS[Math.floor(Math.random() * MATRIX_CHARS.length)],
    }));
  }

  public getPlayerDims(): { w: number; h: number } {
    const scale = clamp(this.rules.playerScale, 0.45, 2.2);
    return {
      w: this.player.baseW * scale,
      h: this.player.baseH * scale,
    };
  }

  public resetPlayerPosition(asDeath = false): void {
    if (asDeath) {
      this.deaths += 1;
      this.sound.playHit();
      this.spawnBurst(this.player.x, this.player.y, '#fb7185', 22, 260);
      this.triggerShake(0.24, 9);
    }
    this.player.x = this.blueprint.spawn.x * this.worldW;
    this.player.y = this.blueprint.spawn.y * this.worldH;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.grounded = false;
    this.player.coyoteTimer = 0;
    this.player.jumpBufferTimer = 0;
    this.player.jumpsRemaining = this.rules.maxJumps;
    this.player.invulnTimer = 0.85;
    this.player.scaleX = 0.75;
    this.player.scaleY = 1.25;
    this.player.trail = [];
    this.spawnBurst(this.player.x, this.player.y, '#22d3ee', 12, 140);
  }

  public resetLevel(keepMutations = false): void {
    if (!keepMutations) {
      this.rules = { ...DEFAULT_GAME_RULES };
      this.visualFX = { ...DEFAULT_VISUAL_FX };
      this.enemies = [];
      this.rebuildObjectsFromBlueprint();
    } else {
      for (const obj of this.objects) {
        obj.collected = false;
        obj.dissolveState = 'solid';
        obj.dissolveTimer = 0;
      }
    }
    this.lasers = [];
    this.score = 0;
    this.won = false;
    this.resetPlayerPosition(false);
  }

  public setFilterMode(filterMode: VisualFX['filterMode']): void {
    this.visualFX = { ...this.visualFX, filterMode };
  }

  /**
   * Hot-applies a Claude mutation patch to the running 60fps simulation with zero restart.
   */
  public applyMutation(mutation: MutationResponse): boolean {
    if (mutation.ignored) return false;

    if (mutation.resetAll) {
      this.rules = { ...DEFAULT_GAME_RULES };
      this.visualFX = { ...DEFAULT_VISUAL_FX };
      this.enemies = [];
      this.lasers = [];
      this.rebuildObjectsFromBlueprint();
      this.player.jumpsRemaining = this.rules.maxJumps;
      this.triggerAnnouncer(mutation.announcerLine || 'RULES RESET!', '#22d3ee');
      this.triggerShockwave(this.player.x, this.player.y, '#22d3ee');
      this.triggerShake(0.22, 6);
      this.sound.playMutation();
      return true;
    }

    if (mutation.rulesPatch) {
      this.rules = { ...this.rules, ...mutation.rulesPatch };
      this.player.jumpsRemaining = Math.min(
        Math.max(this.player.jumpsRemaining, 1),
        this.rules.maxJumps,
      );
    }

    if (mutation.visualFX) {
      this.visualFX = { ...this.visualFX, ...mutation.visualFX };
    }

    if (mutation.objectMutations) {
      for (const om of mutation.objectMutations) {
        const targets = this.findMatchingObjects(om.id, om.realLabel);
        for (const obj of targets) {
          if (om.gameRole) {
            obj.gameRole = om.gameRole;
            obj.color = ROLE_DEFAULT_COLORS[om.gameRole];
            const roleLabelMap: Record<LevelObject['gameRole'], string> = {
              platform: 'Platform',
              trampoline: 'Trampoline',
              hazard: 'Hazard',
              portal: 'Portal',
              collectible: 'Bonus Orb',
              moving_platform: 'Moving Platform',
            };
            obj.gameTagline = `${obj.realLabel} → ${roleLabelMap[om.gameRole]}`;
            if (om.gameRole === 'moving_platform') obj.moving = true;
          }
          if (typeof om.shootsLasers === 'boolean') {
            obj.shootsLasers = om.shootsLasers;
            if (om.shootsLasers) {
              obj.laserCooldown = 0.65;
              obj.gameTagline = `${obj.realLabel} → Laser Turret`;
            }
          }
          if (typeof om.moving === 'boolean') {
            obj.moving = om.moving;
          }
          if (typeof om.bouncyMultiplier === 'number') {
            obj.bouncyMultiplier = om.bouncyMultiplier;
          }
          if (typeof om.dissolveOnTouch === 'boolean') {
            obj.dissolveOnTouch = om.dissolveOnTouch;
          }
          obj.pulseFlash = 1.0;
          this.spawnBurst(
            (obj.curX + obj.w * 0.5) * this.worldW,
            (obj.curY + obj.h * 0.5) * this.worldH,
            '#f472b6',
            18,
            210,
          );
        }
      }
      this.totalCollectibles = this.objects.filter((o) => o.gameRole === 'collectible').length;
    }

    if (mutation.spawnEnemies) {
      for (const spawn of mutation.spawnEnemies) {
        for (let i = 0; i < spawn.count; i++) {
          if (this.enemies.length >= 10) {
            this.enemies.shift();
          }
          const spawnX =
            this.player.x < this.worldW * 0.5
              ? this.worldW * (0.68 + Math.random() * 0.24)
              : this.worldW * (0.08 + Math.random() * 0.24);
          const spawnY =
            spawn.type === 'patrol'
              ? this.worldH * (0.4 + Math.random() * 0.35)
              : this.worldH * (0.14 + Math.random() * 0.3);

          const color =
            spawn.type === 'chaser'
              ? '#fb7185'
              : spawn.type === 'turret'
                ? '#f97316'
                : '#facc15';

          this.enemies.push({
            id: `enemy_${++this.enemyIdCounter}`,
            type: spawn.type,
            x: spawnX,
            y: spawnY,
            vx: spawn.type === 'patrol' ? spawn.speed : 0,
            vy: 0,
            radius: spawn.type === 'turret' ? 17 : 15,
            speed: spawn.speed,
            shootTimer: 1.1 + i * 0.4,
            color,
            phase: Math.random() * Math.PI * 2,
          });
          this.spawnBurst(spawnX, spawnY, color, 16, 180);
        }
      }
    }

    const accent = this.rules.floorIsLava
      ? '#fb923c'
      : mutation.spawnEnemies
        ? '#fb7185'
        : '#e879f9';

    this.triggerAnnouncer(mutation.announcerLine || 'REALITY MUTATED!', accent);
    this.triggerShockwave(this.player.x, this.player.y, accent);
    this.triggerShake(0.28, 8);
    this.sound.playMutation();
    return true;
  }

  private findMatchingObjects(id?: string, realLabel?: string): RuntimeObject[] {
    if (id) {
      const exactId = this.objects.find((o) => o.id.toLowerCase() === id.toLowerCase());
      if (exactId) return [exactId];
    }
    if (realLabel) {
      const targetLower = realLabel.toLowerCase();
      const exactLabel = this.objects.filter(
        (o) =>
          o.realLabel.toLowerCase() === targetLower ||
          o.realLabel.toLowerCase().includes(targetLower) ||
          targetLower.includes(o.realLabel.toLowerCase()),
      );
      if (exactLabel.length > 0) return exactLabel;

      const tokens = targetLower.split(/\s+/).filter((t) => t.length >= 3);
      if (tokens.length > 0) {
        const fuzzy = this.objects.filter((o) =>
          tokens.some((tok) => o.realLabel.toLowerCase().includes(tok)),
        );
        if (fuzzy.length > 0) return fuzzy;
      }
    }
    return [];
  }

  public triggerAnnouncer(text: string, accent = '#22d3ee'): void {
    this.announcerText = text;
    this.announcerTimer = 3.4;
    this.announcerAccent = accent;
  }

  public triggerShake(duration: number, magnitude: number): void {
    this.shakeTime = Math.max(this.shakeTime, duration);
    this.shakeMagnitude = Math.max(this.shakeMagnitude, magnitude);
  }

  public triggerShockwave(x: number, y: number, color: string): void {
    this.shockwaves.push({
      x,
      y,
      radius: 12,
      maxRadius: Math.hypot(this.worldW, this.worldH) * 0.72,
      color,
      life: 0.55,
      maxLife: 0.55,
    });
  }

  public spawnBurst(x: number, y: number, color: string, count: number, speed: number): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const mag = speed * (0.28 + Math.random() * 0.85);
      const maxLife = 0.28 + Math.random() * 0.42;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * mag,
        vy: Math.sin(angle) * mag - 45,
        size: 2.5 + Math.random() * 4.5,
        color,
        life: maxLife,
        maxLife,
        gravity: 420,
      });
    }
    if (this.particles.length > 320) {
      this.particles.splice(0, this.particles.length - 320);
    }
  }

  public step(rawDt: number, input: InputState): void {
    const dtBase = Math.min(Math.max(rawDt, 0.001), 0.05);
    const dt = dtBase * clamp(this.rules.timeScale, 0.25, 2.2);
    this.time += dt;

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dtBase);
    }
    if (this.announcerTimer > 0) {
      this.announcerTimer = Math.max(0, this.announcerTimer - dtBase);
    }

    this.updateObjects(dt);
    this.updatePlayer(dt, input);
    this.updateEnemies(dt);
    this.updateLasers(dt);
    this.updateParticles(dtBase);
    this.updateWeather(dtBase);
  }

  private updateObjects(dt: number): void {
    for (const obj of this.objects) {
      obj.prevX = obj.curX;
      obj.prevY = obj.curY;

      if (obj.bounceAnim > 0) {
        obj.bounceAnim = Math.max(0, obj.bounceAnim - dt * 5);
      }
      if (obj.pulseFlash > 0) {
        obj.pulseFlash = Math.max(0, obj.pulseFlash - dt * 1.8);
      }

      if (obj.gameRole === 'moving_platform' || obj.moving) {
        obj.movePhase += dt * 1.65;
        const offset = Math.sin(obj.movePhase) * obj.moveRange;
        obj.curX = clamp(obj.baseX + offset, 0.015, 0.985 - obj.w);
      }

      if (obj.dissolveState === 'shaking') {
        obj.dissolveTimer -= dt;
        if (obj.dissolveTimer <= 0) {
          obj.dissolveState = 'gone';
          obj.dissolveTimer = 3.0;
          this.spawnBurst(
            (obj.curX + obj.w * 0.5) * this.worldW,
            (obj.curY + obj.h * 0.5) * this.worldH,
            obj.color,
            14,
            150,
          );
        }
      } else if (obj.dissolveState === 'gone') {
        obj.dissolveTimer -= dt;
        if (obj.dissolveTimer <= 0) {
          obj.dissolveState = 'solid';
          obj.pulseFlash = 0.7;
        }
      }

      if (obj.shootsLasers && obj.dissolveState !== 'gone') {
        obj.laserCooldown -= dt;
        obj.laserCharge = clamp(1 - obj.laserCooldown / 0.55, 0, 1);
        if (obj.laserCooldown <= 0) {
          obj.laserCooldown = 2.15;
          obj.laserCharge = 0;
          const ox = (obj.curX + obj.w * 0.5) * this.worldW;
          const oy = (obj.curY + obj.h * 0.5) * this.worldH;
          const angle = Math.atan2(this.player.y - oy, this.player.x - ox);
          const speed = 350;
          this.lasers.push({
            x: ox,
            y: oy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            color: '#fb7185',
            life: 3.5,
          });
          this.sound.playLaser();
          this.spawnBurst(ox, oy, '#fb7185', 6, 110);
        }
      }
    }
  }

  private updatePlayer(dt: number, input: InputState): void {
    const p = this.player;
    const { w: pw, h: ph } = this.getPlayerDims();

    if (p.invulnTimer > 0) p.invulnTimer = Math.max(0, p.invulnTimer - dt);
    if (p.portalCooldown > 0) p.portalCooldown = Math.max(0, p.portalCooldown - dt);

    p.blinkTimer -= dt;
    if (p.blinkTimer <= -0.13) {
      p.blinkTimer = 2.2 + Math.random() * 2.8;
    }

    // Horizontal movement with crisp acceleration & configurable friction (ice support!)
    const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (moveDir !== 0) {
      p.facing = moveDir as 1 | -1;
      const accel = p.grounded ? 14 : 9.5;
      const targetVx = moveDir * this.rules.moveSpeed;
      p.vx += (targetVx - p.vx) * Math.min(1, accel * dt * (1.28 - this.rules.friction * 0.55));
    } else {
      const drag = Math.pow(this.rules.friction, dt * 60);
      p.vx *= drag;
      if (Math.abs(p.vx) < 4) p.vx = 0;
    }

    // Jump buffering & coyote time
    if (input.jumpPressed) {
      p.jumpBufferTimer = JUMP_BUFFER_TIME;
    } else if (p.jumpBufferTimer > 0) {
      p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
    }

    if (p.grounded) {
      p.coyoteTimer = COYOTE_TIME;
      p.jumpsRemaining = this.rules.maxJumps;
    } else if (p.coyoteTimer > 0) {
      p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
    }

    let jumpedThisFrame = false;
    if (p.jumpBufferTimer > 0) {
      const canGroundJump = p.coyoteTimer > 0;
      const canAirJump = !canGroundJump && p.jumpsRemaining > 0;
      if (canGroundJump || canAirJump) {
        const power = canGroundJump ? this.rules.jumpForce : this.rules.jumpForce * 0.9;
        p.vy = -power;
        p.grounded = false;
        p.coyoteTimer = 0;
        p.jumpBufferTimer = 0;
        jumpedThisFrame = true;
        p.jumpsRemaining = canGroundJump
          ? Math.max(0, this.rules.maxJumps - 1)
          : Math.max(0, p.jumpsRemaining - 1);
        p.scaleX = 0.72;
        p.scaleY = 1.32;
        this.sound.playJump(!canGroundJump);
        this.spawnBurst(p.x, p.y + ph * 0.45, canGroundJump ? '#e2e8f0' : '#38bdf8', 7, 95);
      }
    }

    // Variable jump height when button released early
    if (!input.jumpHeld && p.vy < -220 && !this.rules.lowGravityFloat) {
      p.vy *= 0.88;
    }

    // Gravity & optional low-gravity float glide
    const effGravity = this.rules.lowGravityFloat
      ? Math.min(this.rules.gravity, 320)
      : this.rules.gravity;
    p.vy += effGravity * dt;
    const maxFall = this.rules.lowGravityFloat ? 260 : 960;
    if (p.vy > maxFall) p.vy = maxFall;

    const prevBottom = p.y + ph * 0.5;
    const wasGrounded = p.grounded;
    p.grounded = false;

    // Move X & resolve solid wall collisions
    p.x += p.vx * dt;
    p.x = clamp(p.x, pw * 0.5 + 4, this.worldW - pw * 0.5 - 4);

    // Move Y & resolve platform/trampoline/interactive collisions
    p.y += p.vy * dt;

    // Top ceiling clamp
    if (p.y - ph * 0.5 < 6) {
      p.y = ph * 0.5 + 6;
      if (p.vy < 0) p.vy = 0;
    }

    // Check object interactions
    const portals = this.objects.filter((o) => o.gameRole === 'portal');

    for (const obj of this.objects) {
      if (obj.dissolveState === 'gone') continue;

      const ox = obj.curX * this.worldW;
      const oy = obj.curY * this.worldH;
      const ow = obj.w * this.worldW;
      const oh = obj.h * this.worldH;

      const pLeft = p.x - pw * 0.5;
      const pRight = p.x + pw * 0.5;
      const pTop = p.y - ph * 0.5;
      const pBottom = p.y + ph * 0.5;

      const overlaps = pRight > ox && pLeft < ox + ow && pBottom > oy && pTop < oy + oh;

      if (obj.gameRole === 'collectible') {
        if (!obj.collected && overlaps) {
          obj.collected = true;
          this.score += 1;
          this.sound.playCoin();
          this.spawnBurst(ox + ow * 0.5, oy + oh * 0.5, '#fbbf24', 18, 190);
        }
        continue;
      }

      if (obj.gameRole === 'portal') {
        if (overlaps && p.portalCooldown <= 0) {
          p.portalCooldown = 0.75;
          const otherPortal = portals.find((cand) => cand.id !== obj.id);
          if (otherPortal) {
            p.x = (otherPortal.curX + otherPortal.w * 0.5) * this.worldW;
            p.y = (otherPortal.curY + otherPortal.h * 0.5) * this.worldH - ph * 0.4;
          } else {
            p.x = clamp(this.worldW - p.x, 60, this.worldW - 60);
            p.y = Math.max(80, p.y - 160);
          }
          p.vy = -this.rules.jumpForce * 0.65;
          this.sound.playPortal();
          this.spawnBurst(p.x, p.y, '#c084fc', 20, 220);
        }
        continue;
      }

      if (obj.gameRole === 'hazard') {
        // Forgiving inset hitbox on hazards so grazing edges feels fair
        const inset = 5;
        const hitsHazard =
          pRight > ox + inset &&
          pLeft < ox + ow - inset &&
          pBottom > oy + inset &&
          pTop < oy + oh - inset;
        if (hitsHazard && p.invulnTimer <= 0) {
          this.resetPlayerPosition(true);
          return;
        }
        continue;
      }

      // Solid climbable roles: platform, moving_platform, trampoline
      if (
        obj.gameRole === 'platform' ||
        obj.gameRole === 'moving_platform' ||
        obj.gameRole === 'trampoline'
      ) {
        const horizOverlap = pRight > ox + 3 && pLeft < ox + ow - 3;
        const landingOnTop =
          horizOverlap && p.vy >= 0 && prevBottom <= oy + 14 && pBottom >= oy;

        if (landingOnTop) {
          p.y = oy - ph * 0.5;
          if (obj.gameRole === 'trampoline') {
            const mult = obj.bouncyMultiplier ?? this.rules.bounciness;
            p.vy = -this.rules.jumpForce * clamp(mult, 1.15, 2.8);
            p.grounded = false;
            p.jumpsRemaining = this.rules.maxJumps;
            p.scaleX = 0.68;
            p.scaleY = 1.42;
            obj.bounceAnim = 1.0;
            this.sound.playBoing();
            this.triggerShake(0.12, 4);
            this.spawnBurst(p.x, oy, '#34d399', 16, 200);
          } else {
            if (!wasGrounded && p.vy > 180) {
              p.scaleX = 1.28;
              p.scaleY = 0.74;
              this.spawnBurst(p.x, oy, '#cbd5e1', 6, 80);
            }
            p.vy = 0;
            p.grounded = true;
            // Ride moving platforms smoothly
            const dx = (obj.curX - obj.prevX) * this.worldW;
            const dy = (obj.curY - obj.prevY) * this.worldH;
            p.x = clamp(p.x + dx, pw * 0.5 + 4, this.worldW - pw * 0.5 - 4);
            p.y += dy;
          }

          if (obj.dissolveOnTouch && obj.dissolveState === 'solid') {
            obj.dissolveState = 'shaking';
            obj.dissolveTimer = 0.45;
          }
        }
      }
    }

    // Thick-line / sloped surface collision (drawn doodle strokes, photo contours, reachability helpers)
    if (this.surfaces.length > 0) {
      const hitHazard = this.resolveSurfaceCollisions(dt, pw, ph, prevBottom, wasGrounded, jumpedThisFrame);
      if (hitHazard) return;
    }

    // Floor boundary (safe floor OR bubbling lava floor!)
    const floorY = this.rules.floorIsLava ? this.worldH - 22 : this.worldH - 6;
    if (p.y + ph * 0.5 >= floorY) {
      if (this.rules.floorIsLava) {
        if (p.invulnTimer <= 0) {
          this.resetPlayerPosition(true);
          return;
        }
        p.y = floorY - ph * 0.5;
        p.vy = -this.rules.jumpForce * 0.85;
      } else {
        if (!wasGrounded && p.vy > 200) {
          p.scaleX = 1.25;
          p.scaleY = 0.76;
          this.spawnBurst(p.x, floorY, '#94a3b8', 6, 75);
        }
        p.y = floorY - ph * 0.5;
        p.vy = 0;
        p.grounded = true;
      }
    }

    // Goal check
    const gx = this.blueprint.goal.x * this.worldW;
    const gy = this.blueprint.goal.y * this.worldH;
    if (!this.won && Math.hypot(p.x - gx, p.y - gy) < 34 + pw * 0.4) {
      this.won = true;
      this.sound.playWin();
      this.triggerAnnouncer(`STAGE CLEAR! ${this.blueprint.goal.label} reached!`, '#fbbf24');
      this.triggerShockwave(gx, gy, '#fbbf24');
      this.spawnBurst(gx, gy, '#fbbf24', 32, 300);
      this.spawnBurst(gx, gy, '#22d3ee', 24, 260);
    }

    // Relax squash & stretch back toward (1, 1)
    p.scaleX += (1 - p.scaleX) * Math.min(1, dt * 13);
    p.scaleY += (1 - p.scaleY) * Math.min(1, dt * 13);

    // Subtle speed / low-gravity motion trail
    const speedMag = Math.hypot(p.vx, p.vy);
    if (speedMag > 290 || this.rules.lowGravityFloat) {
      p.trail.push({ x: p.x, y: p.y, alpha: 0.45 });
      if (p.trail.length > 9) p.trail.shift();
    }
    for (const t of p.trail) {
      t.alpha = Math.max(0, t.alpha - dt * 2.4);
    }
    p.trail = p.trail.filter((t) => t.alpha > 0.03);
  }

  /**
   * Resolves thick-line & sloped surface collisions against drawn doodle strokes,
   * extracted photo contours, and reachability helpers.
   * Returns true if the player hit a hazard surface and respawned.
   */
  private resolveSurfaceCollisions(
    dt: number,
    pw: number,
    ph: number,
    prevBottom: number,
    wasGrounded: boolean,
    jumpedThisFrame: boolean,
  ): boolean {
    const p = this.player;
    const W = this.worldW;
    const H = this.worldH;

    // 1. Check hazard strokes first
    if (p.invulnTimer <= 0) {
      for (const seg of this.surfaces) {
        if (seg.kind !== 'hazard') continue;
        const ax = seg.x1 * W;
        const ay = seg.y1 * H;
        const bx = seg.x2 * W;
        const by = seg.y2 * H;
        const halfThick = Math.max(4, seg.thickness * H * 0.5);
        const hit = closestPointOnSegment(p.x, p.y, ax, ay, bx, by);
        const threshold = halfThick + Math.min(pw, ph) * 0.34;
        if (hit.distSq < threshold * threshold) {
          this.resetPlayerPosition(true);
          return true;
        }
      }
    }

    // 2. Solid & trampoline thick-line surfaces (walkable slopes + jump-through from below)
    if (p.vy < 0) return false;

    const curBottom = p.y + ph * 0.5;
    const horizSpeedStep = Math.abs(p.vx * dt);
    const maxStepUp = wasGrounded ? Math.max(22, horizSpeedStep * 2.6 + 12) : 14;
    const maxSnapDown = Math.max(16, horizSpeedStep * 2.4 + 8);

    let bestTouching: { surfaceTopY: number; seg: SurfaceSegment } | null = null;
    let bestSnapDown: { surfaceTopY: number; seg: SurfaceSegment } | null = null;

    for (const seg of this.surfaces) {
      if (seg.kind === 'hazard') continue;

      const x1 = seg.x1 * W;
      const y1 = seg.y1 * H;
      const x2 = seg.x2 * W;
      const y2 = seg.y2 * H;
      const halfThick = Math.max(4, seg.thickness * H * 0.5);

      const lx = x1 <= x2 ? x1 : x2;
      const ly = x1 <= x2 ? y1 : y2;
      const rx = x1 <= x2 ? x2 : x1;
      const ry = x1 <= x2 ? y2 : y1;

      const dx = rx - lx;
      const dy = ry - ly;
      const isNearlyVertical = dx < 1 || Math.abs(dy) / dx > 2.4;

      let surfaceTopY: number;
      if (isNearlyVertical) {
        // Steep/vertical stroke: landable on its top rounded cap
        const topX = ly <= ry ? lx : rx;
        const topY = Math.min(ly, ry);
        if (Math.abs(p.x - topX) > halfThick + pw * 0.36) continue;
        surfaceTopY = topY - halfThick;
      } else {
        const pad = halfThick + pw * 0.3;
        if (p.x < lx - pad || p.x > rx + pad) continue;
        const t = clamp((p.x - lx) / dx, 0, 1);
        const centerY = ly + t * dy;
        surfaceTopY = centerY - halfThick;
      }

      const wasAbove = prevBottom <= surfaceTopY + maxStepUp;
      if (!wasAbove) continue;

      const isTouching = curBottom >= surfaceTopY;
      if (isTouching) {
        // If already grounded on a higher object platform, only take a strictly higher surface
        if (p.grounded && surfaceTopY >= curBottom - 1) continue;
        if (!bestTouching || surfaceTopY < bestTouching.surfaceTopY) {
          bestTouching = { surfaceTopY, seg };
        }
      } else if (
        wasGrounded &&
        !jumpedThisFrame &&
        !p.grounded &&
        surfaceTopY - curBottom <= maxSnapDown
      ) {
        if (!bestSnapDown || surfaceTopY < bestSnapDown.surfaceTopY) {
          bestSnapDown = { surfaceTopY, seg };
        }
      }
    }

    const chosen = bestTouching ?? bestSnapDown;
    if (!chosen) return false;

    p.y = chosen.surfaceTopY - ph * 0.5;
    if (chosen.seg.kind === 'trampoline') {
      p.vy = -this.rules.jumpForce * clamp(this.rules.bounciness, 1.35, 2.8);
      p.grounded = false;
      p.jumpsRemaining = this.rules.maxJumps;
      p.scaleX = 0.68;
      p.scaleY = 1.42;
      this.sound.playBoing();
      this.triggerShake(0.12, 4);
      this.spawnBurst(p.x, chosen.surfaceTopY, '#34d399', 16, 200);
    } else {
      if (!wasGrounded && p.vy > 180) {
        p.scaleX = 1.28;
        p.scaleY = 0.74;
        this.spawnBurst(p.x, chosen.surfaceTopY, chosen.seg.color, 6, 80);
      }
      p.vy = 0;
      p.grounded = true;
    }

    return false;
  }

  private updateEnemies(dt: number): void {
    const p = this.player;
    const { w: pw, h: ph } = this.getPlayerDims();

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      e.phase += dt * 4.5;

      if (e.type === 'chaser') {
        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const dist = Math.hypot(dx, dy) || 1;
        e.vx += ((dx / dist) * e.speed - e.vx) * Math.min(1, dt * 3.5);
        e.vy += ((dy / dist) * e.speed - e.vy) * Math.min(1, dt * 3.5);
        e.x = clamp(e.x + e.vx * dt, e.radius + 8, this.worldW - e.radius - 8);
        e.y = clamp(e.y + e.vy * dt, e.radius + 8, this.worldH - e.radius - 28);
      } else if (e.type === 'patrol') {
        if (Math.abs(e.vx) < 20) e.vx = e.speed;
        e.x += e.vx * dt;
        e.y += Math.sin(e.phase) * 28 * dt;
        if (e.x < e.radius + 16 || e.x > this.worldW - e.radius - 16) {
          e.vx *= -1;
          e.x = clamp(e.x, e.radius + 16, this.worldW - e.radius - 16);
        }
      } else if (e.type === 'turret') {
        e.y += Math.sin(e.phase * 0.7) * 14 * dt;
        e.shootTimer -= dt;
        if (e.shootTimer <= 0) {
          e.shootTimer = 2.0;
          const angle = Math.atan2(p.y - e.y, p.x - e.x);
          this.lasers.push({
            x: e.x,
            y: e.y,
            vx: Math.cos(angle) * 330,
            vy: Math.sin(angle) * 330,
            color: '#fb923c',
            life: 3.4,
          });
          this.sound.playLaser();
        }
      }

      // Collision with player (stompable from above!)
      const dist = Math.hypot(p.x - e.x, p.y - e.y);
      if (dist < e.radius + Math.min(pw, ph) * 0.45) {
        const isStomp = p.vy > 40 && p.y < e.y - e.radius * 0.25;
        if (isStomp) {
          this.enemies.splice(i, 1);
          p.vy = -this.rules.jumpForce * 0.85;
          p.jumpsRemaining = this.rules.maxJumps;
          this.sound.playBoing();
          this.triggerShake(0.14, 5);
          this.spawnBurst(e.x, e.y, e.color, 20, 220);
        } else if (p.invulnTimer <= 0) {
          this.resetPlayerPosition(true);
          return;
        }
      }
    }
  }

  private updateLasers(dt: number): void {
    const p = this.player;
    const { w: pw, h: ph } = this.getPlayerDims();

    for (let i = this.lasers.length - 1; i >= 0; i--) {
      const bolt = this.lasers[i];
      bolt.x += bolt.vx * dt;
      bolt.y += bolt.vy * dt;
      bolt.life -= dt;

      if (
        bolt.life <= 0 ||
        bolt.x < -20 ||
        bolt.x > this.worldW + 20 ||
        bolt.y < -20 ||
        bolt.y > this.worldH + 20
      ) {
        this.lasers.splice(i, 1);
        continue;
      }

      if (
        p.invulnTimer <= 0 &&
        Math.abs(bolt.x - p.x) < pw * 0.45 + 6 &&
        Math.abs(bolt.y - p.y) < ph * 0.45 + 6
      ) {
        this.lasers.splice(i, 1);
        this.resetPlayerPosition(true);
        return;
      }
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += pt.gravity * dt;
      pt.life -= dt;
      if (pt.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= dt;
      const progress = 1 - sw.life / sw.maxLife;
      sw.radius = 12 + (sw.maxRadius - 12) * progress;
      if (sw.life <= 0) this.shockwaves.splice(i, 1);
    }
  }

  private updateWeather(dt: number): void {
    const w = this.visualFX.weather;
    if (w === 'none') return;

    for (const drop of this.weatherDrops) {
      if (w === 'neon_rain') {
        drop.x -= 95 * dt;
        drop.y += 520 * dt;
      } else if (w === 'snow') {
        drop.x += Math.sin(this.time * 2 + drop.y * 0.02) * 35 * dt;
        drop.y += 72 * dt;
      } else if (w === 'embers') {
        drop.x += Math.sin(this.time * 3 + drop.x * 0.03) * 45 * dt;
        drop.y -= 115 * dt;
      } else if (w === 'matrix') {
        drop.y += 170 * dt;
        if (Math.random() < 0.04) {
          drop.char = MATRIX_CHARS[Math.floor(Math.random() * MATRIX_CHARS.length)];
        }
      }

      if (drop.y > this.worldH + 14) {
        drop.y = -12;
        drop.x = Math.random() * this.worldW;
      } else if (drop.y < -14) {
        drop.y = this.worldH + 10;
        drop.x = Math.random() * this.worldW;
      }
      if (drop.x < -14) drop.x = this.worldW + 10;
      if (drop.x > this.worldW + 14) drop.x = -10;
    }
  }

  public getSnapshot(): EngineSnapshot {
    return {
      score: this.score,
      totalCollectibles: this.totalCollectibles,
      deaths: this.deaths,
      won: this.won,
      activeEnemies: this.enemies.length,
      rules: { ...this.rules },
      visualFX: { ...this.visualFX },
    };
  }
}
