import type { GameConcept } from '../../shared/types.js';
import { buildTemplateHtmlDocument } from './sharedRuntime.js';

export function buildLaneRunnerHtml(concept: GameConcept): string {
  const gameBodyJs = `
    var LANE_COUNT = 3;
    var ROAD_LEFT = 210;
    var ROAD_RIGHT = W - 210;
    var LANE_W = (ROAD_RIGHT - ROAD_LEFT) / LANE_COUNT;
    function laneX(idx) { return ROAD_LEFT + LANE_W * (idx + 0.5); }

    var player = {
      lane: 1,
      x: laneX(1),
      y: H - 96,
      w: 66,
      h: 72,
      jumpZ: 0,
      jumpVz: 0,
      jumpBuffer: 0,
      coyote: 0
    };

    var roadScroll = 0;
    var spawnTimer = 0.6;
    var pickupTimer = 1.2;
    var powerTimer = 9.0;
    var items = [];
    for (var i = 0; i < 42; i++) {
      items.push({ active: false, kind: 'obstacle', lane: 0, x: 0, y: 0, w: 56, h: 56, name: '', color: PAL[2] });
    }

    function spawnItem(kind, lane, name, color, w, h) {
      for (var i = 0; i < items.length; i++) {
        if (!items[i].active) {
          var it = items[i];
          it.active = true;
          it.kind = kind;
          it.lane = lane;
          it.x = laneX(lane);
          it.y = -60;
          it.w = w;
          it.h = h;
          it.name = name;
          it.color = color;
          return;
        }
      }
    }

    function currentSpeed() {
      var base = Math.max(180, DIFF.startSpeed || 240);
      var ramp = Math.max(8, DIFF.speedRampPer10s || 26);
      return Math.min(760, base + (elapsed / 10) * ramp);
    }

    function resetGame() {
      player.lane = 1;
      player.x = laneX(1);
      player.jumpZ = 0;
      player.jumpVz = 0;
      player.jumpBuffer = 0;
      player.coyote = 0.12;
      roadScroll = 0;
      spawnTimer = 0.55;
      pickupTimer = 1.0;
      powerTimer = 10;
      for (var i = 0; i < items.length; i++) items[i].active = false;
    }

    function moveLane(dir) {
      var next = Math.max(0, Math.min(LANE_COUNT - 1, player.lane + dir));
      if (next !== player.lane) {
        player.lane = next;
        SFX.move();
        spawnBurst(player.x, player.y + 24, PAL[1], 6);
      }
    }

    function requestJump() {
      player.jumpBuffer = 0.14;
    }

    function onGameKeyDown(code) {
      if (code === 'ArrowLeft' || code === 'KeyA') moveLane(-1);
      else if (code === 'ArrowRight' || code === 'KeyD') moveLane(1);
      else if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') requestJump();
    }

    var dragStart = null;
    function onGamePointerDown(pt) {
      dragStart = pt;
      if (pt.y < H * 0.35) {
        requestJump();
      } else if (pt.x < W * 0.45) {
        moveLane(-1);
      } else if (pt.x > W * 0.55) {
        moveLane(1);
      } else {
        requestJump();
      }
    }
    function onGamePointerMove(pt) {
      if (!dragStart) return;
      var dx = pt.x - dragStart.x;
      var dy = pt.y - dragStart.y;
      if (Math.abs(dx) > 46) {
        moveLane(dx > 0 ? 1 : -1);
        dragStart = pt;
      } else if (dy < -42) {
        requestJump();
        dragStart = pt;
      }
    }
    function onGamePointerUp() { dragStart = null; }

    function updateGame(dt) {
      var spd = currentSpeed();
      roadScroll = (roadScroll + spd * dt) % 80;
      score += (CONCEPT.scoring.pointsPerSecond || 18) * dt * (1 + (spd - 200) / 500) * (1 + (combo - 1) * 0.25);

      var targetX = laneX(player.lane);
      player.x += (targetX - player.x) * Math.min(1, dt * 16);

      if (player.jumpZ <= 0.01) player.coyote = 0.1;
      else player.coyote = Math.max(0, player.coyote - dt);
      if (player.jumpBuffer > 0) player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
      if (player.jumpBuffer > 0 && player.coyote > 0) {
        player.jumpVz = 470;
        player.jumpBuffer = 0;
        player.coyote = 0;
        SFX.jump();
        spawnBurst(player.x, player.y + 20, PAL[3], 10);
      }
      if (player.jumpZ > 0 || player.jumpVz > 0) {
        player.jumpZ += player.jumpVz * dt;
        player.jumpVz -= 1350 * dt;
        if (player.jumpZ <= 0) {
          player.jumpZ = 0;
          player.jumpVz = 0;
        }
      }

      var spawnRate = Math.min(DIFF.maxSpawnRate || 3.0, (DIFF.startSpawnRate || 1.0) + elapsed * 0.035);
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnTimer = 1 / Math.max(0.5, spawnRate);
        var lane = Math.floor(Math.random() * LANE_COUNT);
        var obsList = CONCEPT.obstacles;
        var obs = obsList[Math.floor(Math.random() * obsList.length)];
        spawnItem('obstacle', lane, obs.name, PAL[2], 62, 56);
        if (elapsed > 22 && Math.random() < 0.35) {
          var lane2 = (lane + 1 + Math.floor(Math.random() * (LANE_COUNT - 1))) % LANE_COUNT;
          spawnItem('obstacle', lane2, obs.name, PAL[2], 60, 54);
        }
      }

      pickupTimer -= dt;
      if (pickupTimer <= 0) {
        pickupTimer = 1.15 + Math.random() * 0.7;
        var cLane = Math.floor(Math.random() * LANE_COUNT);
        var col = CONCEPT.collectibles[0];
        spawnItem('collectible', cLane, col ? col.name : 'Bonus', PAL[3], 34, 34);
      }

      powerTimer -= dt;
      if (powerTimer <= 0) {
        powerTimer = 12 + Math.random() * 6;
        var pLane = Math.floor(Math.random() * LANE_COUNT);
        var pw = CONCEPT.powerUps[0];
        spawnItem('powerUp', pLane, pw ? pw.name : 'Shield', PAL[1], 40, 40);
      }

      // Forgiving 80% hitbox
      var pHalfW = player.w * 0.4;
      var pHalfH = player.h * 0.4;
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it.active) continue;
        it.y += spd * 1.15 * dt;
        if (it.y > H + 80) { it.active = false; continue; }

        var hitX = Math.abs(it.x - player.x) < (pHalfW + it.w * 0.38);
        var hitY = Math.abs(it.y - player.y) < (pHalfH + it.h * 0.38);
        if (hitX && hitY) {
          if (it.kind === 'obstacle') {
            if (player.jumpZ > 36) continue; // cleared by jumping!
            it.active = false;
            spawnBurst(player.x, player.y, PAL[2], 22);
            applyDamage(it.name);
          } else if (it.kind === 'collectible') {
            it.active = false;
            combo = Math.min(4, combo + 1);
            comboTimer = 4.2;
            var pts = (CONCEPT.scoring.pickupPoints || 50) * combo;
            score += pts;
            SFX.pickup();
            spawnBurst(it.x, it.y, PAL[3], 14);
            addPopup(it.x, it.y - 16, '+' + pts, PAL[3]);
            if (combo >= 3 && Math.random() < 0.5) nextAnnouncerLine();
          } else if (it.kind === 'powerUp') {
            it.active = false;
            shieldTimer = 7.0;
            score += 100;
            SFX.powerup();
            spawnBurst(it.x, it.y, PAL[1], 20);
            addPopup(it.x, it.y - 16, it.name.toUpperCase() + '!', PAL[1]);
            showAnnouncer(it.name.toUpperCase() + ' ONLINE!');
          }
        }
      }
    }

    function renderGame() {
      drawSnapBackground(roadScroll);

      // Draw scrolling 3-lane track / highway
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.fillRect(ROAD_LEFT - 14, 0, ROAD_RIGHT - ROAD_LEFT + 28, H);
      ctx.strokeStyle = PAL[1];
      ctx.lineWidth = 4;
      ctx.strokeRect(ROAD_LEFT - 14, -4, ROAD_RIGHT - ROAD_LEFT + 28, H + 8);

      // Lane dividers
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 3;
      ctx.setLineDash([28, 24]);
      ctx.lineDashOffset = -roadScroll;
      for (var l = 1; l < LANE_COUNT; l++) {
        var lx = ROAD_LEFT + LANE_W * l;
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, H);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();

      // Draw items
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it.active) continue;
        if (it.kind === 'obstacle') {
          drawSpriteEntity('obstacle', it.x, it.y, it.w, it.h, it.color, 0, it.name);
        } else if (it.kind === 'collectible') {
          ctx.save();
          ctx.translate(it.x, it.y);
          ctx.rotate(elapsed * 3.5);
          ctx.fillStyle = PAL[3];
          ctx.shadowColor = PAL[3];
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(0, 0, it.w * 0.45, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = PAL[0];
          ctx.font = 'bold 14px ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('★', 0, 1);
          ctx.restore();
        } else {
          ctx.save();
          ctx.translate(it.x, it.y);
          ctx.strokeStyle = PAL[1];
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(0, 0, 20 + Math.sin(elapsed * 8) * 3, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = PAL[4];
          ctx.font = 'bold 12px ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('⚡', 0, 1);
          ctx.restore();
        }
      }

      // Draw player shadow + hero sprite
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      var shadowScale = Math.max(0.55, 1 - player.jumpZ / 180);
      ctx.beginPath();
      ctx.ellipse(player.x, player.y + 30, player.w * 0.42 * shadowScale, 12 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      var blink = invulnTimer > 0 && Math.floor(invulnTimer * 14) % 2 === 0;
      if (!blink) {
        var scale = 1 + player.jumpZ / 220;
        var tilt = (laneX(player.lane) - player.x) * 0.0025;
        drawSpriteEntity(
          'player',
          player.x,
          player.y - player.jumpZ * 0.75,
          player.w * scale,
          player.h * scale,
          PAL[1],
          tilt,
          CONCEPT.player.name
        );
      }

      if (shieldTimer > 0) {
        ctx.save();
        ctx.strokeStyle = PAL[1];
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(player.x, player.y - player.jumpZ * 0.75, 48, 0, Math.PI * 2);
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
