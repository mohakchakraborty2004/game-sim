import type { GameConcept } from '../../shared/types.js';
import { buildTemplateHtmlDocument } from './sharedRuntime.js';

export function buildVerticalJumperHtml(concept: GameConcept): string {
  const gameBodyJs = `
    var GRAVITY = 1220;
    var BOUNCE_V = -620;
    var SPRING_V = -920;

    var player = { x: W * 0.5, y: H - 140, vx: 0, vy: -320, w: 54, h: 54 };
    var keys = {};
    var pointerX = null;
    var cameraY = 0;
    var maxClimb = 0;

    var platforms = [];
    var pickups = [];
    var hazards = [];
    for (var i = 0; i < 18; i++) {
      platforms.push({ x: 0, y: 0, w: 112, h: 18, kind: 'normal', dir: 1, broken: false });
    }
    for (var j = 0; j < 10; j++) {
      pickups.push({ active: false, kind: 'collectible', x: 0, y: 0, r: 16, name: '' });
    }
    for (var k = 0; k < 6; k++) {
      hazards.push({ active: false, x: 0, y: 0, vx: 80, w: 46, h: 42, name: '' });
    }

    function populatePlatform(p, yPos, idx) {
      p.w = Math.max(78, 118 - Math.min(34, elapsed * 0.35));
      p.h = 18;
      p.x = 56 + Math.random() * (W - 112 - p.w);
      p.y = yPos;
      p.broken = false;
      p.dir = Math.random() < 0.5 ? -1 : 1;
      var roll = Math.random();
      if (idx === 0) {
        p.kind = 'normal';
        p.x = W * 0.5 - p.w * 0.5;
      } else if (roll < 0.16) {
        p.kind = 'spring';
      } else if (roll < 0.38) {
        p.kind = 'moving';
      } else {
        p.kind = 'normal';
      }

      if (idx > 2 && Math.random() < 0.32) {
        for (var j = 0; j < pickups.length; j++) {
          if (!pickups[j].active) {
            pickups[j].active = true;
            pickups[j].kind = Math.random() < 0.15 ? 'powerUp' : 'collectible';
            pickups[j].x = p.x + p.w * 0.5;
            pickups[j].y = p.y - 30;
            pickups[j].r = pickups[j].kind === 'powerUp' ? 19 : 15;
            var ref = pickups[j].kind === 'powerUp' ? CONCEPT.powerUps[0] : CONCEPT.collectibles[0];
            pickups[j].name = ref ? ref.name : 'Bonus';
            break;
          }
        }
      }

      if (idx > 5 && Math.random() < 0.18) {
        for (var k = 0; k < hazards.length; k++) {
          if (!hazards[k].active) {
            hazards[k].active = true;
            hazards[k].x = 80 + Math.random() * (W - 160);
            hazards[k].y = p.y - 46;
            hazards[k].vx = (Math.random() < 0.5 ? -1 : 1) * (85 + Math.min(140, elapsed * 2));
            var obs = CONCEPT.obstacles[Math.floor(Math.random() * CONCEPT.obstacles.length)];
            hazards[k].name = obs ? obs.name : 'Sky Hazard';
            break;
          }
        }
      }
    }

    function resetGame() {
      cameraY = 0;
      maxClimb = 0;
      player.x = W * 0.5;
      player.y = H - 140;
      player.vx = 0;
      player.vy = BOUNCE_V;
      keys = {};
      pointerX = null;
      for (var j = 0; j < pickups.length; j++) pickups[j].active = false;
      for (var k = 0; k < hazards.length; k++) hazards[k].active = false;

      var spacing = H / 11;
      for (var i = 0; i < platforms.length; i++) {
        populatePlatform(platforms[i], H - 64 - i * spacing, i);
      }
    }

    function onGameKeyDown(code) { keys[code] = true; }
    function onGameKeyUp(code) { keys[code] = false; }
    function onGamePointerDown(pt) { pointerX = pt.x; }
    function onGamePointerMove(pt) { if (pointerX !== null) pointerX = pt.x; }
    function onGamePointerUp() { pointerX = null; }

    function updateGame(dt) {
      var steer = (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0);
      if (steer !== 0) {
        player.vx += steer * 1550 * dt;
      } else if (pointerX !== null) {
        player.vx = (pointerX - player.x) * 7;
      } else {
        player.vx *= Math.pow(0.08, dt);
      }
      player.vx = Math.max(-440, Math.min(440, player.vx));

      var prevBottom = player.y + player.h * 0.5;
      player.vy += GRAVITY * dt;
      player.x += player.vx * dt;
      player.y += player.vy * dt;

      // Wrap horizontally like Doodle Jump
      if (player.x < -20) player.x = W + 20;
      if (player.x > W + 20) player.x = -20;

      // Scroll camera upward as player climbs
      if (player.y < cameraY + H * 0.42) {
        cameraY = player.y - H * 0.42;
        var climb = Math.max(0, -cameraY);
        if (climb > maxClimb) {
          score += (climb - maxClimb) * 0.28 * (1 + (combo - 1) * 0.2);
          maxClimb = climb;
        }
      }

      // Platform updates & landing check (only when falling)
      var highestY = cameraY;
      for (var m = 0; m < platforms.length; m++) {
        if (platforms[m].y < highestY) highestY = platforms[m].y;
      }
      for (var i = 0; i < platforms.length; i++) {
        var p = platforms[i];
        if (p.kind === 'moving') {
          p.x += p.dir * (95 + Math.min(120, elapsed * 2.2)) * dt;
          if (p.x < 20) { p.x = 20; p.dir = 1; }
          if (p.x + p.w > W - 20) { p.x = W - 20 - p.w; p.dir = -1; }
        }

        if (player.vy > 0) {
          var newBottom = player.y + player.h * 0.5;
          var withinX = player.x + player.w * 0.36 > p.x && player.x - player.w * 0.36 < p.x + p.w;
          if (withinX && prevBottom <= p.y + 12 && newBottom >= p.y) {
            player.y = p.y - player.h * 0.5;
            if (p.kind === 'spring') {
              player.vy = SPRING_V;
              SFX.powerup();
              spawnBurst(player.x, p.y, PAL[3], 16);
              addPopup(player.x, p.y - 24, 'BOOST!', PAL[3]);
              nextAnnouncerLine();
            } else {
              player.vy = BOUNCE_V;
              SFX.jump();
              spawnBurst(player.x, p.y, PAL[1], 8);
            }
          }
        }

        // Recycle platforms scrolled below screen
        if (p.y > cameraY + H + 40) {
          highestY -= 58 + Math.random() * 28;
          populatePlatform(p, highestY, 10);
        }
      }

      // Pickups
      for (var j = 0; j < pickups.length; j++) {
        var pk = pickups[j];
        if (!pk.active) continue;
        if (pk.y > cameraY + H + 50) { pk.active = false; continue; }
        if (Math.hypot(pk.x - player.x, pk.y - player.y) < pk.r + player.w * 0.42) {
          pk.active = false;
          if (pk.kind === 'powerUp') {
            shieldTimer = 7;
            player.vy = SPRING_V;
            score += 120;
            SFX.powerup();
            spawnBurst(pk.x, pk.y, PAL[1], 18);
            showAnnouncer(pk.name.toUpperCase() + ' BOOST!');
          } else {
            combo = Math.min(4, combo + 1);
            comboTimer = 4.5;
            var pts = (CONCEPT.scoring.pickupPoints || 50) * combo;
            score += pts;
            SFX.pickup();
            spawnBurst(pk.x, pk.y, PAL[3], 12);
            addPopup(pk.x, pk.y - 16, '+' + pts, PAL[3]);
          }
        }
      }

      // Hazards
      for (var k = 0; k < hazards.length; k++) {
        var hz = hazards[k];
        if (!hz.active) continue;
        hz.x += hz.vx * dt;
        if (hz.x < 34 || hz.x > W - 34) hz.vx = -hz.vx;
        if (hz.y > cameraY + H + 60) { hz.active = false; continue; }
        if (Math.hypot(hz.x - player.x, hz.y - player.y) < player.w * 0.36 + hz.w * 0.36) {
          if (player.vy > 0 && player.y < hz.y - 10) {
            // Stomp from above!
            hz.active = false;
            player.vy = BOUNCE_V * 1.1;
            score += 90;
            SFX.powerup();
            spawnBurst(hz.x, hz.y, PAL[2], 16);
            addPopup(hz.x, hz.y - 12, 'STOMP +90', PAL[3]);
          } else {
            hz.active = false;
            spawnBurst(player.x, player.y, PAL[2], 20);
            applyDamage(hz.name);
          }
        }
      }

      // Fell below bottom of camera
      if (player.y - player.h > cameraY + H + 40) {
        if (lives > 1) {
          player.y = cameraY + H * 0.5;
          player.vy = SPRING_V;
          applyDamage('the Endless Abyss');
        } else {
          lives = 0;
          causeOfDeath = 'Fell into the Endless Abyss!';
          SFX.hit();
          state = 'gameover';
          reportScoreIfChanged(true);
        }
      }
    }

    function renderGame() {
      drawSnapBackground(-cameraY * 0.3);

      ctx.save();
      ctx.translate(0, -cameraY);

      for (var i = 0; i < platforms.length; i++) {
        var p = platforms[i];
        ctx.save();
        ctx.fillStyle = p.kind === 'spring' ? PAL[3] : p.kind === 'moving' ? PAL[2] : PAL[1];
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(p.x, p.y, p.w, p.h, 7) : ctx.rect(p.x, p.y, p.w, p.h);
        ctx.fill();
        ctx.strokeStyle = PAL[4];
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }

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
        ctx.font = 'bold 13px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pk.kind === 'powerUp' ? '⚡' : '★', 0, 1);
        ctx.restore();
      }

      for (var k = 0; k < hazards.length; k++) {
        var hz = hazards[k];
        if (!hz.active) continue;
        drawSpriteEntity('obstacle', hz.x, hz.y, hz.w, hz.h, PAL[2], 0, hz.name);
      }

      var blink = invulnTimer > 0 && Math.floor(invulnTimer * 14) % 2 === 0;
      if (!blink) {
        drawSpriteEntity('player', player.x, player.y, player.w, player.h, PAL[1], player.vx * 0.0005, CONCEPT.player.name);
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
      ctx.restore();
    }
  `;

  return buildTemplateHtmlDocument({
    concept,
    logicalWidth: 640,
    logicalHeight: 720,
    gameBodyJs,
  });
}
