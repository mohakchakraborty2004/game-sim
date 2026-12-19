import {
  applyObjectMutations,
  applyRulesPatch,
  clamp,
  normalizeEnemySpeed,
} from './rules';
import {
  DEFAULT_GAME_RULES,
  type CompactObjectSummary,
  type EnemyType,
  type EngineInput,
  type EngineSnapshot,
  type EngineSoundEvent,
  type EngineStats,
  type GameRules,
  type LevelBlueprint,
  type MutateRulesResponse,
  type RuntimeEnemy,
  type RuntimeObject,
  type RuntimeParticle,
  type RuntimeProjectile,
} from './types';

export interface PlatformerEngineOptions {
  worldWidth?: number;
  worldHeight?: number;
  onSound?: (event: EngineSoundEvent) => void;
  rng?: () => number;
}

const COYOTE_TIME_SEC = 0.11;
const JUMP_BUFFER_SEC = 0.12;
const MAX_PARTICLES = 140;
const MAX_ENEMIES = 12;

export class PlatformerEngine {
  readonly worldWidth: number;
  readonly worldHeight: number;

  private readonly originalBlueprint: LevelBlueprint;
  private readonly onSound?: (event: EngineSoundEvent) => void;
  private readonly rng: () => number;

  private rules: GameRules = { ...DEFAULT_GAME_RULES };
  private objects: RuntimeObject[] = [];
  private enemies: RuntimeEnemy[] = [];
  private projectiles: RuntimeProjectile[] = [];
  private particles: RuntimeParticle[] = [];

  private nextEnemyId = 1;
  private elapsed = 0;
  private deaths = 0;
  private won = false;
  private screenFlash = 0;
  private screenFlashColor = '#fb7185';

  private jumpQueuedTimer = 0;
  private prevJumpHeld = false;

  private player = {
    x: 100,
    y: 100,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: false,
    coyoteTimer: 0,
    jumpsRemaining: DEFAULT_GAME_RULES.maxJumps,
    scaleX: 1,
    scaleY: 1,
    portalCooldown: 0,
    invulnTimer: 0,
    standingOnId: null as string | null,
  };

  constructor(blueprint: LevelBlueprint, options: PlatformerEngineOptions = {}) {
    this.worldWidth = options.worldWidth ?? 960;
    this.worldHeight = options.worldHeight ?? 600;
    this.onSound = options.onSound;
    this.rng = options.rng ?? Math.random;
    this.originalBlueprint = JSON.parse(JSON.stringify(blueprint)) as LevelBlueprint;

    this.resetLevel(false);
  }

  private emitSound(event: EngineSoundEvent): void {
    this.onSound?.(event);
  }

  private getPlayerSize(): { w: number; h: number } {
    const base = Math.max(22, Math.min(34, this.worldHeight * 0.05));
    return {
      w: base * 0.85 * this.rules.playerScale,
      h: base * 1.12 * this.rules.playerScale,
    };
  }

  getRules(): GameRules {
    return { ...this.rules };
  }

  getCompactObjects(): CompactObjectSummary[] {
    return this.objects.map((o) => ({
      id: o.id,
      realLabel: o.realLabel,
      gameRole: o.gameRole,
    }));
  }

  getStats(): EngineStats {
    const collectibles = this.objects.filter((o) => o.gameRole === 'collectible');
    return {
      collected: collectibles.filter((o) => o.collected).length,
      totalCollectibles: collectibles.length,
      deaths: this.deaths,
      won: this.won,
      enemyCount: this.enemies.length,
    };
  }

  getSnapshot(): EngineSnapshot {
    const { w, h } = this.getPlayerSize();
    return {
      worldWidth: this.worldWidth,
      worldHeight: this.worldHeight,
      elapsed: this.elapsed,
      rules: { ...this.rules },
      player: {
        x: this.player.x,
        y: this.player.y,
        w,
        h,
        vx: this.player.vx,
        vy: this.player.vy,
        facing: this.player.facing,
        grounded: this.player.grounded,
        scaleX: this.player.scaleX,
        scaleY: this.player.scaleY,
        invulnTimer: this.player.invulnTimer,
        jumpsRemaining: this.player.jumpsRemaining,
      },
      goal: { ...this.originalBlueprint.goal },
      objects: this.objects,
      enemies: this.enemies,
      projectiles: this.projectiles,
      particles: this.particles,
      stats: this.getStats(),
      screenFlash: this.screenFlash,
      screenFlashColor: this.screenFlashColor,
    };
  }

  resetLevel(keepRules = true): void {
    if (!keepRules) {
      this.rules = { ...DEFAULT_GAME_RULES };
    }
    this.objects = this.originalBlueprint.objects.map((o, idx) => ({
      ...o,
      baseX: o.x,
      baseY: o.y,
      phase: idx * 1.15,
      dx: 0,
      dy: 0,
      collected: false,
      dissolved: false,
      dissolveTimer: 0,
      flashTimer: 0,
      bounceAnim: 0,
      laserCooldown: 1.5 + (idx % 3) * 0.5,
    }));
    this.enemies = [];
    this.projectiles = [];
    this.particles = [];
    this.won = false;
    this.deaths = 0;
    this.screenFlash = 0;
    this.respawnPlayer(false);
  }

  respawnPlayer(countDeath = true): void {
    const { w, h } = this.getPlayerSize();
    this.player.x = this.originalBlueprint.spawn.x * this.worldWidth - w / 2;
    this.player.y = this.originalBlueprint.spawn.y * this.worldHeight - h / 2;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.grounded = false;
    this.player.coyoteTimer = 0;
    this.player.jumpsRemaining = this.rules.maxJumps;
    this.player.scaleX = 1.22;
    this.player.scaleY = 0.78;
    this.player.portalCooldown = 0.4;
    this.player.invulnTimer = countDeath ? 0.65 : 0.2;
    this.player.standingOnId = null;

    if (countDeath) {
      this.deaths++;
      this.screenFlash = 0.24;
      this.screenFlashColor = '#fb7185';
      this.emitSound('hurt');
      this.spawnParticles(this.player.x + w / 2, this.player.y + h / 2, '#fb7185', 14, 190);
    }
  }

  applyMutation(mutation: MutateRulesResponse): boolean {
    if (mutation.ignored) return false;

    if (mutation.resetAll) {
      this.rules = { ...DEFAULT_GAME_RULES };
      this.objects = this.originalBlueprint.objects.map((o, idx) => ({
        ...o,
        baseX: o.x,
        baseY: o.y,
        phase: idx * 1.15,
        dx: 0,
        dy: 0,
        collected: false,
        dissolved: false,
        dissolveTimer: 0,
        flashTimer: 0.55,
        bounceAnim: 0,
        laserCooldown: 1.5 + (idx % 3) * 0.5,
      }));
      this.enemies = [];
      this.projectiles = [];
      this.player.jumpsRemaining = Math.min(this.player.jumpsRemaining, this.rules.maxJumps);
      this.emitSound('mutate');
      return true;
    }

    let changed = false;

    if (mutation.rulesPatch) {
      const prevMaxJumps = this.rules.maxJumps;
      this.rules = applyRulesPatch(this.rules, mutation.rulesPatch);
      if (this.rules.maxJumps > prevMaxJumps) {
        this.player.jumpsRemaining += this.rules.maxJumps - prevMaxJumps;
      } else {
        this.player.jumpsRemaining = Math.min(this.player.jumpsRemaining, this.rules.maxJumps);
      }
      changed = true;
    }

    if (mutation.objectMutations && mutation.objectMutations.length > 0) {
      const mutatedObjs = applyObjectMutations(this.objects, mutation.objectMutations);
      for (const obj of mutatedObjs) {
        this.spawnParticles(
          (obj.x + obj.w / 2) * this.worldWidth,
          (obj.y + obj.h / 2) * this.worldHeight,
          obj.color,
          10,
          140
        );
      }
      if (mutatedObjs.length > 0) changed = true;
    }

    if (mutation.spawnEnemies && mutation.spawnEnemies.length > 0) {
      for (const spec of mutation.spawnEnemies) {
        const count = Math.round(clamp(spec.count ?? 1, 1, 5));
        const speedPx = normalizeEnemySpeed(spec.speed ?? 165);
        for (let i = 0; i < count; i++) {
          if (this.enemies.length >= MAX_ENEMIES) break;
          this.spawnEnemy(spec.type, speedPx);
          changed = true;
        }
      }
    }

    if (changed) {
      this.emitSound('mutate');
    }
    return changed;
  }

  private spawnEnemy(type: EnemyType, speedPx: number): void {
    const size = Math.max(22, Math.min(30, this.worldHeight * 0.045));
    const walkables = this.objects.filter(
      (o) => !o.dissolved && (o.gameRole === 'platform' || o.gameRole === 'moving_platform')
    );

    let spawnX = this.worldWidth * (0.22 + this.rng() * 0.65);
    let spawnY = this.worldHeight * 0.25;

    if (walkables.length > 0) {
      const sorted = [...walkables].sort((a, b) => {
        const da = Math.abs((a.x + a.w / 2) * this.worldWidth - this.player.x);
        const db = Math.abs((b.x + b.w / 2) * this.worldWidth - this.player.x);
        return db - da;
      });
      const pick = sorted[Math.floor(this.rng() * Math.min(3, sorted.length))];
      spawnX = (pick.x + pick.w * (0.25 + this.rng() * 0.5)) * this.worldWidth;
      spawnY = pick.y * this.worldHeight - size - 2;
    }

    const enemy: RuntimeEnemy = {
      id: this.nextEnemyId++,
      type,
      x: spawnX,
      y: spawnY,
      vx: (this.rng() > 0.5 ? 1 : -1) * speedPx * 0.72,
      vy: 0,
      w: size,
      h: size,
      speed: speedPx,
      facing: 1,
      fireCooldown: 1.0 + this.rng() * 1.1,
      hopCooldown: 0.6 + this.rng() * 0.7,
    };

    this.enemies.push(enemy);
    this.spawnParticles(spawnX + size / 2, spawnY + size / 2, '#fb7185', 10, 150);
  }

  private spawnParticles(
    x: number,
    y: number,
    color: string,
    count: number,
    speed = 150
  ): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) {
        this.particles.shift();
      }
      const angle = this.rng() * Math.PI * 2;
      const mag = speed * (0.35 + this.rng() * 0.75);
      const maxLife = 0.26 + this.rng() * 0.34;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * mag,
        vy: Math.sin(angle) * mag - 40,
        size: 2.5 + this.rng() * 3.5,
        color,
        life: maxLife,
        maxLife,
        gravity: 420,
      });
    }
  }

  step(rawDtSec: number, input: EngineInput): void {
    const clampedRawDt = Math.min(0.05, Math.max(0.001, rawDtSec));
    const dt = clampedRawDt * this.rules.timeScale;
    this.elapsed += dt;

    if (this.screenFlash > 0) {
      this.screenFlash = Math.max(0, this.screenFlash - clampedRawDt);
    }

    // Jump input edge / release detection
    if (input.jumpPressed) {
      this.jumpQueuedTimer = JUMP_BUFFER_SEC;
    }
    if (this.prevJumpHeld && !input.jumpHeld && this.player.vy < -180) {
      this.player.vy *= 0.58;
    }
    this.prevJumpHeld = input.jumpHeld;

    // 1. Update objects (moving platforms, dissolving timers, laser emitters)
    const { w: pw, h: ph } = this.getPlayerSize();
    const pcxBefore = this.player.x + pw / 2;
    const pcyBefore = this.player.y + ph / 2;

    for (const obj of this.objects) {
      const prevX = obj.x;
      const prevY = obj.y;

      if (obj.dissolveTimer > 0) {
        obj.dissolveTimer = Math.max(0, obj.dissolveTimer - dt);
        if (obj.dissolveTimer === 0 && obj.dissolved) {
          obj.dissolved = false;
          obj.flashTimer = 0.35;
        }
      }

      if (!obj.dissolved && (obj.gameRole === 'moving_platform' || obj.moving)) {
        const speed = obj.moveSpeed ?? 1.0;
        const amp = Math.min(0.1, obj.baseX - 0.02, 0.98 - (obj.baseX + obj.w));
        const offset = Math.sin(this.elapsed * 1.45 * speed + obj.phase) * Math.max(0.035, amp);
        obj.x = clamp(obj.baseX + offset, 0.02, 0.98 - obj.w);
      }

      obj.dx = (obj.x - prevX) * this.worldWidth;
      obj.dy = (obj.y - prevY) * this.worldHeight;

      if (obj.flashTimer > 0) obj.flashTimer = Math.max(0, obj.flashTimer - clampedRawDt);
      if (obj.bounceAnim > 0) obj.bounceAnim = Math.max(0, obj.bounceAnim - clampedRawDt * 4);

      if (!obj.dissolved && obj.shootsLasers) {
        obj.laserCooldown -= dt;
        if (obj.laserCooldown <= 0) {
          obj.laserCooldown = 2.4;
          const ox = (obj.x + obj.w / 2) * this.worldWidth;
          const oy = (obj.y + obj.h / 2) * this.worldHeight;
          const angle = Math.atan2(pcyBefore - oy, pcxBefore - ox);
          this.projectiles.push({
            x: ox,
            y: oy,
            vx: Math.cos(angle) * 210,
            vy: Math.sin(angle) * 210,
            r: 5,
            life: 3.5,
            color: '#f43f5e',
          });
        }
      }
    }

    // Carry player on moving platform
    if (this.player.grounded && this.player.standingOnId) {
      const standObj = this.objects.find((o) => o.id === this.player.standingOnId);
      if (standObj && !standObj.dissolved) {
        this.player.x += standObj.dx;
        this.player.y += standObj.dy;
      }
    }

    // 2. Horizontal movement
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const maxSpeed = this.rules.moveSpeed;
    const accel = this.player.grounded
      ? maxSpeed * (4.5 + this.rules.friction * 11)
      : maxSpeed * 6.5;

    if (dir !== 0) {
      this.player.vx = clamp(this.player.vx + dir * accel * dt, -maxSpeed, maxSpeed);
      this.player.facing = dir;
    } else {
      const damping = this.player.grounded
        ? Math.pow(Math.max(0.01, 1 - this.rules.friction * 0.92), dt * 16)
        : Math.pow(0.84, dt * 10);
      this.player.vx *= damping;
      if (Math.abs(this.player.vx) < 4) this.player.vx = 0;
    }

    // 3. Coyote time & jump buffer
    if (this.player.grounded) {
      this.player.coyoteTimer = COYOTE_TIME_SEC;
      this.player.jumpsRemaining = this.rules.maxJumps;
    } else {
      this.player.coyoteTimer = Math.max(0, this.player.coyoteTimer - dt);
    }

    if (this.jumpQueuedTimer > 0) {
      this.jumpQueuedTimer = Math.max(0, this.jumpQueuedTimer - clampedRawDt);
    }
    if (this.player.portalCooldown > 0) {
      this.player.portalCooldown = Math.max(0, this.player.portalCooldown - clampedRawDt);
    }
    if (this.player.invulnTimer > 0) {
      this.player.invulnTimer = Math.max(0, this.player.invulnTimer - clampedRawDt);
    }

    if (this.jumpQueuedTimer > 0) {
      const canGroundJump = this.player.coyoteTimer > 0;
      const canAirJump = !canGroundJump && this.player.jumpsRemaining > 0;
      if (canGroundJump || canAirJump) {
        this.player.vy = -this.rules.jumpForce;
        this.player.grounded = false;
        this.player.standingOnId = null;
        this.player.coyoteTimer = 0;
        this.player.jumpsRemaining = Math.max(
          0,
          canGroundJump ? this.rules.maxJumps - 1 : this.player.jumpsRemaining - 1
        );
        this.jumpQueuedTimer = 0;
        this.player.scaleX = 0.72;
        this.player.scaleY = 1.34;
        this.emitSound('jump');
        this.spawnParticles(
          this.player.x + pw / 2,
          this.player.y + ph,
          canGroundJump ? '#e4e4e7' : '#38bdf8',
          7,
          100
        );
      }
    }

    // 4. Gravity & integration
    const effectiveGravity = this.rules.lowGravityFloat
      ? this.rules.gravity * 0.45
      : this.rules.gravity;
    this.player.vy = Math.min(this.worldHeight * 1.7, this.player.vy + effectiveGravity * dt);

    const wasGrounded = this.player.grounded;
    const prevVy = this.player.vy;

    // Move X + solid X collisions
    this.player.x += this.player.vx * dt;
    if (this.player.x < 4) {
      this.player.x = 4;
      this.player.vx = 0;
    } else if (this.player.x + pw > this.worldWidth - 4) {
      this.player.x = this.worldWidth - 4 - pw;
      this.player.vx = 0;
    }

    for (const obj of this.objects) {
      if (obj.dissolved || !this.isSolid(obj.gameRole)) continue;
      const ox = obj.x * this.worldWidth;
      const oy = obj.y * this.worldHeight;
      const ow = obj.w * this.worldWidth;
      const oh = obj.h * this.worldHeight;

      if (this.aabb(this.player.x, this.player.y, pw, ph, ox, oy, ow, oh)) {
        if (this.player.vx > 0) {
          this.player.x = ox - pw;
          this.player.vx = 0;
        } else if (this.player.vx < 0) {
          this.player.x = ox + ow;
          this.player.vx = 0;
        }
      }
    }

    // Move Y + solid Y collisions
    this.player.y += this.player.vy * dt;
    this.player.grounded = false;
    this.player.standingOnId = null;

    const floorBounceFactor = this.rules.bounciness > 1.8 ? Math.min(0.92, (this.rules.bounciness - 1.4) * 0.65) : 0;

    for (const obj of this.objects) {
      if (obj.dissolved || !this.isSolid(obj.gameRole)) continue;
      const ox = obj.x * this.worldWidth;
      const oy = obj.y * this.worldHeight;
      const ow = obj.w * this.worldWidth;
      const oh = obj.h * this.worldHeight;

      if (this.aabb(this.player.x, this.player.y, pw, ph, ox, oy, ow, oh)) {
        if (this.player.vy >= 0) {
          this.player.y = oy - ph;
          if (obj.gameRole === 'trampoline') {
            const mult = (obj.bouncyMultiplier ?? 1.0) * Math.max(1.25, this.rules.bounciness);
            this.player.vy = -this.rules.jumpForce * clamp(mult, 1.25, 2.5);
            this.player.grounded = false;
            this.player.jumpsRemaining = this.rules.maxJumps;
            this.player.scaleX = 0.64;
            this.player.scaleY = 1.44;
            obj.bounceAnim = 1.0;
            this.emitSound('bounce');
            this.spawnParticles(this.player.x + pw / 2, oy, obj.color, 12, 180);
          } else if (floorBounceFactor > 0.08 && prevVy > 220) {
            this.player.vy = -Math.min(this.rules.jumpForce * 1.35, prevVy * floorBounceFactor);
            this.player.grounded = false;
            this.player.scaleX = 1.28;
            this.player.scaleY = 0.74;
            this.emitSound('bounce');
          } else {
            this.player.vy = 0;
            this.player.grounded = true;
            this.player.standingOnId = obj.id;
            if (!wasGrounded && prevVy > 150) {
              this.player.scaleX = 1.28;
              this.player.scaleY = 0.74;
              this.emitSound('land');
              this.spawnParticles(this.player.x + pw / 2, oy, '#e4e4e7', 6, 85);
            }
            if (obj.dissolveOnTouch && obj.dissolveTimer === 0) {
              obj.dissolved = true;
              obj.dissolveTimer = 2.6;
              this.spawnParticles(ox + ow / 2, oy + oh / 2, obj.color, 10, 120);
            }
          }
        } else if (this.player.vy < 0) {
          this.player.y = oy + oh;
          this.player.vy = 0;
        }
      }
    }

    // Ceiling & floor
    if (this.player.y < 4) {
      this.player.y = 4;
      if (this.player.vy < 0) this.player.vy = 0;
    }

    const lavaLine = this.worldHeight - (this.rules.floorIsLava ? 18 : 6);
    if (this.player.y + ph >= lavaLine) {
      if (this.rules.floorIsLava) {
        if (this.player.invulnTimer <= 0) {
          this.respawnPlayer(true);
        }
      } else {
        this.player.y = lavaLine - ph;
        if (floorBounceFactor > 0.08 && prevVy > 220) {
          this.player.vy = -Math.min(this.rules.jumpForce * 1.35, prevVy * floorBounceFactor);
          this.player.scaleX = 1.26;
          this.player.scaleY = 0.76;
          this.emitSound('bounce');
        } else {
          this.player.vy = 0;
          this.player.grounded = true;
          if (!wasGrounded && prevVy > 150) {
            this.player.scaleX = 1.26;
            this.player.scaleY = 0.76;
            this.emitSound('land');
          }
        }
      }
    }

    // 5. Interact with collectibles, hazards, portals
    const portals = this.objects.filter((o) => !o.dissolved && o.gameRole === 'portal');
    for (const obj of this.objects) {
      if (obj.dissolved) continue;
      const ox = obj.x * this.worldWidth;
      const oy = obj.y * this.worldHeight;
      const ow = obj.w * this.worldWidth;
      const oh = obj.h * this.worldHeight;

      if (!this.aabb(this.player.x, this.player.y, pw, ph, ox, oy, ow, oh)) continue;

      if (obj.gameRole === 'collectible' && !obj.collected) {
        obj.collected = true;
        this.emitSound('collect');
        this.spawnParticles(ox + ow / 2, oy + oh / 2, '#fbbf24', 12, 165);
      } else if (obj.gameRole === 'hazard' && this.player.invulnTimer <= 0) {
        this.respawnPlayer(true);
        break;
      } else if (
        obj.gameRole === 'portal' &&
        this.player.portalCooldown <= 0 &&
        portals.length >= 2
      ) {
        const dest = portals.find((p) => p.id !== obj.id);
        if (dest) {
          this.spawnParticles(ox + ow / 2, oy + oh / 2, '#38bdf8', 12, 150);
          this.player.x = (dest.x + dest.w / 2) * this.worldWidth - pw / 2;
          this.player.y = (dest.y + dest.h / 2) * this.worldHeight - ph / 2;
          this.player.portalCooldown = 0.85;
          this.emitSound('portal');
          this.spawnParticles(
            (dest.x + dest.w / 2) * this.worldWidth,
            (dest.y + dest.h / 2) * this.worldHeight,
            '#38bdf8',
            12,
            150
          );
          break;
        }
      }
    }

    // 6. Goal check
    const gx = this.originalBlueprint.goal.x * this.worldWidth;
    const gy = this.originalBlueprint.goal.y * this.worldHeight;
    const goalRadius = Math.max(22, this.worldHeight * 0.042);
    const pcx = this.player.x + pw / 2;
    const pcy = this.player.y + ph / 2;
    if (!this.won && Math.hypot(pcx - gx, pcy - gy) < goalRadius + Math.max(pw, ph) * 0.45) {
      this.won = true;
      this.emitSound('win');
      for (const color of ['#fbbf24', '#34d399', '#38bdf8', '#f472b6']) {
        this.spawnParticles(gx, gy, color, 10, 220);
      }
    }

    // 7. Enemies & Projectiles
    this.updateEnemies(dt, effectiveGravity, pw, ph);
    this.updateProjectiles(dt, pw, ph);

    // 8. Spring squash-and-stretch back to (1, 1)
    const spring = Math.min(1, clampedRawDt * 13);
    this.player.scaleX += (1 - this.player.scaleX) * spring;
    this.player.scaleY += (1 - this.player.scaleY) * spring;

    // 9. Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= clampedRawDt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * clampedRawDt;
      p.x += p.vx * clampedRawDt;
      p.y += p.vy * clampedRawDt;
    }
  }

  private updateEnemies(dt: number, gravityPx: number, pw: number, ph: number): void {
    const pcx = this.player.x + pw / 2;
    const pcy = this.player.y + ph / 2;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];

      if (e.type === 'patrol') {
        e.vy += gravityPx * dt;
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        if (e.x < 6) {
          e.x = 6;
          e.vx = Math.abs(e.vx);
        } else if (e.x + e.w > this.worldWidth - 6) {
          e.x = this.worldWidth - 6 - e.w;
          e.vx = -Math.abs(e.vx);
        }
        e.facing = e.vx >= 0 ? 1 : -1;
      } else if (e.type === 'chaser') {
        const dx = pcx - (e.x + e.w / 2);
        const targetVx = Math.sign(dx) * e.speed * 0.85;
        e.vx += (targetVx - e.vx) * Math.min(1, dt * 4);
        e.vy += gravityPx * dt;
        e.hopCooldown -= dt;
        if (e.hopCooldown <= 0 && Math.abs(e.vy) < 15) {
          e.vy = -this.rules.jumpForce * 0.65;
          e.hopCooldown = 0.85 + this.rng() * 0.6;
        }
        e.x = clamp(e.x + e.vx * dt, 6, this.worldWidth - 6 - e.w);
        e.y += e.vy * dt;
        e.facing = e.vx >= 0 ? 1 : -1;
      } else if (e.type === 'turret') {
        e.vy += gravityPx * dt;
        e.y += e.vy * dt;
        e.facing = pcx >= e.x + e.w / 2 ? 1 : -1;
        e.fireCooldown -= dt;
        if (e.fireCooldown <= 0) {
          e.fireCooldown = clamp(320 / Math.max(80, e.speed), 1.1, 2.5);
          const angle = Math.atan2(pcy - (e.y + e.h / 2), pcx - (e.x + e.w / 2));
          const pSpeed = Math.max(150, e.speed * 1.15);
          this.projectiles.push({
            x: e.x + e.w / 2,
            y: e.y + e.h / 2,
            vx: Math.cos(angle) * pSpeed,
            vy: Math.sin(angle) * pSpeed,
            r: 5.5,
            life: 4.0,
            color: '#fb923c',
          });
        }
      }

      for (const obj of this.objects) {
        if (obj.dissolved || !this.isSolid(obj.gameRole)) continue;
        const ox = obj.x * this.worldWidth;
        const oy = obj.y * this.worldHeight;
        const ow = obj.w * this.worldWidth;
        const oh = obj.h * this.worldHeight;
        if (this.aabb(e.x, e.y, e.w, e.h, ox, oy, ow, oh) && e.vy >= 0) {
          e.y = oy - e.h;
          e.vy = 0;
          if (e.type === 'patrol') {
            if (e.x <= ox + 2) e.vx = Math.abs(e.vx);
            if (e.x + e.w >= ox + ow - 2) e.vx = -Math.abs(e.vx);
          }
        }
      }

      if (e.y + e.h >= this.worldHeight - 6) {
        e.y = this.worldHeight - 6 - e.h;
        e.vy = 0;
      }

      if (this.aabb(this.player.x, this.player.y, pw, ph, e.x, e.y, e.w, e.h)) {
        const stompThreshold = e.y + e.h * 0.55;
        if (this.player.vy > 0 && this.player.y + ph - this.player.vy * dt <= stompThreshold + 6) {
          this.enemies.splice(i, 1);
          this.player.vy = -this.rules.jumpForce * 0.85;
          this.player.scaleX = 1.25;
          this.player.scaleY = 0.78;
          this.emitSound('stomp');
          this.spawnParticles(e.x + e.w / 2, e.y + e.h / 2, '#fb7185', 12, 175);
        } else if (this.player.invulnTimer <= 0) {
          this.respawnPlayer(true);
          break;
        }
      }
    }
  }

  private updateProjectiles(dt: number, pw: number, ph: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (
        p.life <= 0 ||
        p.x < -12 ||
        p.x > this.worldWidth + 12 ||
        p.y < -12 ||
        p.y > this.worldHeight + 12
      ) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (
        this.player.invulnTimer <= 0 &&
        this.aabb(
          this.player.x,
          this.player.y,
          pw,
          ph,
          p.x - p.r,
          p.y - p.r,
          p.r * 2,
          p.r * 2
        )
      ) {
        this.projectiles.splice(i, 1);
        this.respawnPlayer(true);
      }
    }
  }

  private isSolid(role: RuntimeObject['gameRole']): boolean {
    return role === 'platform' || role === 'moving_platform' || role === 'trampoline';
  }

  private aabb(
    ax: number,
    ay: number,
    aw: number,
    ah: number,
    bx: number,
    by: number,
    bw: number,
    bh: number
  ): boolean {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }
}
