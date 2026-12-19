import type { GameConcept } from '../../shared/types.js';
import { buildTemplateHtmlDocument } from './sharedRuntime.js';

export function buildDodgerHtml(concept: GameConcept): string {
  const gameBodyJs = `
    var isShooter = CONCEPT.genre === 'shoot_em_up';
    var isCatcher = CONCEPT.genre === 'catch_collect';

    var player = { x: W * 0.5, y: isCatcher ? H - 72 : H * 0.72, w: 58, h: 58, vx: 0, vy: 0 };
    var keys = {};
    var pointerTarget = null;
    var scrollBg = 0;
    var spawnTimer = 0.5;
    var pickupTimer = 0.9;
    var powerTimer = 11;
    var fireTimer = 0;

    var hazards = [];
    for (var i = 0; i < 40; i++) {
      hazards.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, w: 46, h: 46, name: '', rot: 0, vrot: 0 });
    }
    var pickups = [];
    for (var j = 0; j < 24; j++) {
      pickups.push({ active: false, kind: 'collectible', x: 0, y: 0, vx: 0, vy: 0, r: 17, name: '' });
    }
    var bullets = [];
    for (var b = 0; b < 32; b++) {
      bullets.push({ active: false, x: 0, y: 0, vy: -640 });
    }

    function currentSpeed() {
      var base = Math.max(165, DIFF.startSpeed || 225);
      var ramp = Math.max(8, DIFF.speedRampPer10s || 24);
      return Math.min(580, base + (elapsed / 10) * ramp);
    }

    function spawnHazard() {
      for (var i = 0; i < hazards.length; i++) {
        if (!hazards[i].active) {
          var h = hazards[i];
          var spd = currentSpeed();
          var obsList = CONCEPT.obstacles;
          var obs = obsList[Math.floor(Math.random() * obsList.length)];
          h.active = true;
          h.w = 44 + Math.random() * 18;
          h.h = 44 + Math.random() * 18;
          h.name = obs ? obs.name : 'Hazard';
          h.rot = 0;
          h.vrot = (Math.random() - 0.5) * 4;
          if (isShooter || isCatcher) {
            h.x = 50 + Math.random() * (W - 100);
            h.y = -40;
            h.vx = (Math.random() - 0.5) * 70;
            h.vy = spd * (0.75 + Math.random() * 0.45);
          } else {
            var side = Math.floor(Math.random() * 4);
            if (side === 0) { h.x = Math.random() * W; h.y = -40; }
            else if (side === 1) { h.x = W + 40; h.y = Math.random() * H; }
            else if (side === 2) { h.x = Math.random() * W; h.y = H + 40; }
            else { h.x = -40; h.y = Math.random() * H; }
            var ang = Math.atan2(player.y - h.y, player.x - h.x) + (Math.random() - 0.5) * 0.45;
            h.vx = Math.cos(ang) * spd * 0.85;
            h.vy = Math.sin(ang) * spd * 0.85;
          }
          return;
        }
      }
    }

    function spawnPickup(kind) {
      for (var j = 0; j < pickups.length; j++) {
        if (!pickups[j].active) {
          var pk = pickups[j];
          pk.active = true;
          pk.kind = kind;
          pk.r = kind === 'powerUp' ? 20 : 16;
          var ref = kind === 'powerUp' ? CONCEPT.powerUps[0] : CONCEPT.collectibles[0];
          pk.name = ref ? ref.name : 'Bonus';
          if (isCatcher || isShooter) {
            pk.x = 60 + Math.random() * (W - 120);
            pk.y = -30;
            pk.vx = 0;
            pk.vy = 180 + Math.random() * 110;
          } else {
            pk.x = 80 + Math.random() * (W - 160);
            pk.y = 80 + Math.random() * (H - 160);
            pk.vx = (Math.random() - 0.5) * 35;
            pk.vy = (Math.random() - 0.5) * 35;
          }
          return;
        }
      }
    }

    function fireBullet() {
      for (var b = 0; b < bullets.length; b++) {
        if (!bullets[b].active) {
          bullets[b].active = true;
          bullets[b].x = player.x;
          bullets[b].y = player.y - player.h * 0.5;
          bullets[b].vy = -660;
          SFX.shoot();
          return;
        }
      }
    }

    function resetGame() {
      player.x = W * 0.5;
      player.y = isCatcher ? H - 72 : H * 0.72;
      player.vx = 0;
      player.vy = 0;
      keys = {};
      pointerTarget = null;
      spawnTimer = 0.45;
      pickupTimer = 0.65;
      powerTimer = 10;
      fireTimer = 0;
      for (var i = 0; i < hazards.length; i++) hazards[i].active = false;
      for (var j = 0; j < pickups.length; j++) pickups[j].active = false;
      for (var b = 0; b < bullets.length; b++) bullets[b].active = false;
    }

    function onGameKeyDown(code) {
      keys[code] = true;
      if (isShooter && code === 'Space') fireBullet();
    }
    function onGameKeyUp(code) { keys[code] = false; }
    function onGamePointerDown(pt) { pointerTarget = pt; }
    function onGamePointerMove(pt) { if (pointerTarget) pointerTarget = pt; }
    function onGamePointerUp() { pointerTarget = null; }

    function updateGame(dt) {
      scrollBg += currentSpeed() * 0.5 * dt;
      score += (CONCEPT.scoring.pointsPerSecond || 15) * dt * (1 + (combo - 1) * 0.2);

      var moveSpd = 380;
      var dx = (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0);
      var dy = isCatcher ? 0 : (keys.ArrowDown || keys.KeyS ? 1 : 0) - (keys.ArrowUp || keys.KeyW ? 1 : 0);
      if (dx !== 0 || dy !== 0) {
        var len = Math.hypot(dx, dy) || 1;
        player.x += (dx / len) * moveSpd * dt;
        player.y += (dy / len) * moveSpd * dt;
      } else if (pointerTarget) {
        player.x += (pointerTarget.x - player.x) * Math.min(1, dt * 12);
        if (!isCatcher) {
          player.y += (pointerTarget.y - player.y) * Math.min(1, dt * 12);
        }
      }
      player.x = Math.max(36, Math.min(W - 36, player.x));
      player.y = isCatcher ? H - 72 : Math.max(42, Math.min(H - 42, player.y));

      if (isShooter) {
        fireTimer -= dt;
        if (fireTimer <= 0) {
          fireTimer = 0.22;
          fireBullet();
        }
      }

      var spawnRate = Math.min(DIFF.maxSpawnRate || 3.4, (DIFF.startSpawnRate || 1.1) + elapsed * 0.045);
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnTimer = 1 / Math.max(0.5, spawnRate);
        spawnHazard();
      }

      pickupTimer -= dt;
      if (pickupTimer <= 0) {
        pickupTimer = isCatcher ? 0.85 : 2.1;
        spawnPickup('collectible');
      }

      powerTimer -= dt;
      if (powerTimer <= 0) {
        powerTimer = 13 + Math.random() * 5;
        spawnPickup('powerUp');
      }

      // Update bullets
      for (var b = 0; b < bullets.length; b++) {
        var bl = bullets[b];
        if (!bl.active) continue;
        bl.y += bl.vy * dt;
        if (bl.y < -20) { bl.active = false; continue; }
        for (var i = 0; i < hazards.length; i++) {
          var hz = hazards[i];
          if (!hz.active) continue;
          if (Math.abs(bl.x - hz.x) < hz.w * 0.55 && Math.abs(bl.y - hz.y) < hz.h * 0.55) {
            bl.active = false;
            hz.active = false;
            var pts = 40 * combo;
            score += pts;
            SFX.pickup();
            spawnBurst(hz.x, hz.y, PAL[2], 14);
            addPopup(hz.x, hz.y - 10, '+' + pts, PAL[3]);
            break;
          }
        }
      }

      var pR = player.w * 0.36;
      for (var i2 = 0; i2 < hazards.length; i2++) {
        var h = hazards[i2];
        if (!h.active) continue;
        h.x += h.vx * dt;
        h.y += h.vy * dt;
        h.rot += h.vrot * dt;
        if (h.x < -90 || h.x > W + 90 || h.y < -90 || h.y > H + 90) {
          h.active = false;
          continue;
        }
        if (Math.hypot(h.x - player.x, h.y - player.y) < pR + h.w * 0.36) {
          h.active = false;
          spawnBurst(player.x, player.y, PAL[2], 20);
          applyDamage(h.name);
        }
      }

      for (var j2 = 0; j2 < pickups.length; j2++) {
        var pk = pickups[j2];
        if (!pk.active) continue;
        pk.x += pk.vx * dt;
        pk.y += pk.vy * dt;
        if (pk.x < 24 || pk.x > W - 24) pk.vx = -pk.vx;
        if (!isCatcher && !isShooter && (pk.y < 24 || pk.y > H - 24)) pk.vy = -pk.vy;
        if (pk.y > H + 40) { pk.active = false; continue; }

        if (Math.hypot(pk.x - player.x, pk.y - player.y) < pR + pk.r + 6) {
          pk.active = false;
          if (pk.kind === 'powerUp') {
            shieldTimer = 7.5;
            score += 120;
            SFX.powerup();
            spawnBurst(pk.x, pk.y, PAL[1], 18);
            showAnnouncer(pk.name.toUpperCase() + ' ACTIVATED!');
          } else {
            combo = Math.min(4, combo + 1);
            comboTimer = 4.2;
            var cPts = (CONCEPT.scoring.pickupPoints || 55) * combo;
            score += cPts;
            SFX.pickup();
            spawnBurst(pk.x, pk.y, PAL[3], 12);
            addPopup(pk.x, pk.y - 16, '+' + cPts, PAL[3]);
            if (combo >= 3 && Math.random() < 0.45) nextAnnouncerLine();
          }
        }
      }
    }

    function renderGame() {
      drawSnapBackground(scrollBg);

      // Subtle arena grid
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      var step = 64;
      var offY = (scrollBg * 0.6) % step;
      for (var gx = 0; gx < W; gx += step) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
      }
      for (var gy = offY; gy < H; gy += step) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
      }
      ctx.restore();

      // Bullets
      ctx.save();
      ctx.fillStyle = PAL[1];
      for (var b = 0; b < bullets.length; b++) {
        var bl = bullets[b];
        if (!bl.active) continue;
        ctx.fillRect(bl.x - 3, bl.y - 10, 6, 18);
      }
      ctx.restore();

      for (var j = 0; j < pickups.length; j++) {
        var pk = pickups[j];
        if (!pk.active) continue;
        ctx.save();
        ctx.translate(pk.x, pk.y);
        ctx.fillStyle = pk.kind === 'powerUp' ? PAL[1] : PAL[3];
        ctx.beginPath();
        ctx.arc(0, 0, pk.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = PAL[0];
        ctx.font = 'bold 14px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pk.kind === 'powerUp' ? '⚡' : '★', 0, 1);
        ctx.restore();
      }

      for (var i = 0; i < hazards.length; i++) {
        var h = hazards[i];
        if (!h.active) continue;
        drawSpriteEntity('obstacle', h.x, h.y, h.w, h.h, PAL[2], h.rot, h.name);
      }

      var blink = invulnTimer > 0 && Math.floor(invulnTimer * 14) % 2 === 0;
      if (!blink) {
        drawSpriteEntity('player', player.x, player.y, player.w, player.h, PAL[1], 0, CONCEPT.player.name);
      }
      if (shieldTimer > 0) {
        ctx.save();
        ctx.strokeStyle = PAL[1];
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(player.x, player.y, 44, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  `;

  return buildTemplateHtmlDocument({
    concept,
    logicalWidth: 960,
    logicalHeight: 540,
    gameBodyJs,
  });
}
