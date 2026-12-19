import type { GameConcept } from '../../shared/types.js';
import { buildTemplateHtmlDocument } from './sharedRuntime.js';

export function buildOneTapFlyerHtml(concept: GameConcept): string {
  const gameBodyJs = `
    var player = { x: 220, y: H * 0.48, vy: 0, w: 54, h: 48 };
    var GRAVITY = 1080;
    var FLAP_V = -375;
    var scrollX = 0;
    var gateTimer = 0.8;
    var powerTimer = 11;

    var gates = [];
    for (var i = 0; i < 12; i++) {
      gates.push({ active: false, x: 0, gapY: H * 0.5, gapH: 175, w: 72, passed: false, name: '' });
    }
    var pickups = [];
    for (var j = 0; j < 14; j++) {
      pickups.push({ active: false, kind: 'collectible', x: 0, y: 0, r: 17, name: '' });
    }

    function currentSpeed() {
      var base = Math.max(180, DIFF.startSpeed || 235);
      var ramp = Math.max(8, DIFF.speedRampPer10s || 22);
      return Math.min(540, base + (elapsed / 10) * ramp);
    }

    function spawnGate() {
      for (var i = 0; i < gates.length; i++) {
        if (!gates[i].active) {
          var g = gates[i];
          var gapH = Math.max(132, 186 - elapsed * 0.7);
          g.active = true;
          g.x = W + 60;
          g.gapH = gapH;
          g.gapY = 110 + Math.random() * (H - 220);
          g.w = 70;
          g.passed = false;
          var obs = CONCEPT.obstacles[Math.floor(Math.random() * CONCEPT.obstacles.length)];
          g.name = obs ? obs.name : 'Sky Pillar';

          // Spawn collectible inside or near the gap
          for (var j = 0; j < pickups.length; j++) {
            if (!pickups[j].active) {
              pickups[j].active = true;
              pickups[j].kind = powerTimer <= 0 ? 'powerUp' : 'collectible';
              if (powerTimer <= 0) powerTimer = 13 + Math.random() * 5;
              pickups[j].x = g.x + g.w * 0.5;
              pickups[j].y = g.gapY + (Math.random() - 0.5) * 32;
              pickups[j].r = pickups[j].kind === 'powerUp' ? 20 : 16;
              var col = pickups[j].kind === 'powerUp' ? CONCEPT.powerUps[0] : CONCEPT.collectibles[0];
              pickups[j].name = col ? col.name : 'Bonus';
              break;
            }
          }
          return;
        }
      }
    }

    function resetGame() {
      player.x = 220;
      player.y = H * 0.48;
      player.vy = -160;
      scrollX = 0;
      gateTimer = 0.6;
      powerTimer = 10;
      for (var i = 0; i < gates.length; i++) gates[i].active = false;
      for (var j = 0; j < pickups.length; j++) pickups[j].active = false;
    }

    function flap() {
      player.vy = FLAP_V;
      SFX.jump();
      spawnBurst(player.x - 18, player.y + 8, PAL[1], 8);
    }

    function onGameKeyDown(code) {
      if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') flap();
    }
    function onGamePointerDown() { flap(); }

    function updateGame(dt) {
      var spd = currentSpeed();
      scrollX += spd * dt;
      powerTimer -= dt;
      score += (CONCEPT.scoring.pointsPerSecond || 14) * dt;

      player.vy += GRAVITY * dt;
      player.y += player.vy * dt;

      if (player.y < 24) {
        player.y = 24;
        player.vy = Math.max(0, player.vy);
      }
      if (player.y > H - 24) {
        player.y = H - 24;
        player.vy = -240;
        applyDamage('the Ground');
      }

      gateTimer -= dt;
      if (gateTimer <= 0) {
        var spacing = Math.max(1.05, 1.85 - elapsed * 0.008);
        gateTimer = spacing;
        spawnGate();
      }

      var hitW = player.w * 0.38;
      var hitH = player.h * 0.38;

      for (var i = 0; i < gates.length; i++) {
        var g = gates[i];
        if (!g.active) continue;
        g.x -= spd * dt;
        if (g.x + g.w < -40) { g.active = false; continue; }

        if (!g.passed && g.x + g.w < player.x) {
          g.passed = true;
          var passPts = 25 * combo;
          score += passPts;
          addPopup(player.x, player.y - 34, '+' + passPts, PAL[1]);
        }

        var withinX = player.x + hitW > g.x && player.x - hitW < g.x + g.w;
        if (withinX) {
          var topLimit = g.gapY - g.gapH * 0.5;
          var botLimit = g.gapY + g.gapH * 0.5;
          if (player.y - hitH < topLimit || player.y + hitH > botLimit) {
            spawnBurst(player.x, player.y, PAL[2], 20);
            applyDamage(g.name);
            player.vy = -220;
          }
        }
      }

      for (var j = 0; j < pickups.length; j++) {
        var pk = pickups[j];
        if (!pk.active) continue;
        pk.x -= spd * dt;
        if (pk.x < -40) { pk.active = false; continue; }

        var dist = Math.hypot(pk.x - player.x, pk.y - player.y);
        if (dist < pk.r + hitW) {
          pk.active = false;
          if (pk.kind === 'powerUp') {
            shieldTimer = 7;
            score += 120;
            SFX.powerup();
            spawnBurst(pk.x, pk.y, PAL[1], 18);
            showAnnouncer(pk.name.toUpperCase() + ' ACTIVE!');
          } else {
            combo = Math.min(4, combo + 1);
            comboTimer = 4.5;
            var pts = (CONCEPT.scoring.pickupPoints || 50) * combo;
            score += pts;
            SFX.pickup();
            spawnBurst(pk.x, pk.y, PAL[3], 12);
            addPopup(pk.x, pk.y - 16, '+' + pts, PAL[3]);
            if (combo >= 3 && Math.random() < 0.45) nextAnnouncerLine();
          }
        }
      }
    }

    function renderGame() {
      drawSnapBackground(scrollX);

      // Parallax horizon stripes
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (var sx = -(scrollX * 0.4 % 160); sx < W + 160; sx += 160) {
        ctx.fillRect(sx, H - 36, 90, 36);
      }
      ctx.restore();

      for (var i = 0; i < gates.length; i++) {
        var g = gates[i];
        if (!g.active) continue;
        var topH = Math.max(10, g.gapY - g.gapH * 0.5);
        var botY = g.gapY + g.gapH * 0.5;
        var botH = Math.max(10, H - botY);
        drawSpriteEntity('obstacle', g.x + g.w * 0.5, topH * 0.5, g.w, topH, PAL[2], 0, g.name);
        drawSpriteEntity('obstacle', g.x + g.w * 0.5, botY + botH * 0.5, g.w, botH, PAL[2], 0, g.name);
      }

      for (var j = 0; j < pickups.length; j++) {
        var pk = pickups[j];
        if (!pk.active) continue;
        ctx.save();
        ctx.translate(pk.x, pk.y + Math.sin(elapsed * 5 + j) * 5);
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

      var blink = invulnTimer > 0 && Math.floor(invulnTimer * 14) % 2 === 0;
      if (!blink) {
        var angle = Math.max(-0.55, Math.min(0.7, player.vy / 580));
        drawSpriteEntity('player', player.x, player.y, player.w, player.h, PAL[1], angle, CONCEPT.player.name);
      }
      if (shieldTimer > 0) {
        ctx.save();
        ctx.strokeStyle = PAL[1];
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(player.x, player.y, 40, 0, Math.PI * 2);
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
