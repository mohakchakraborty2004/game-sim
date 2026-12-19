import type { GameConcept } from '../../shared/types.js';

function safeJsonEmbed(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\//g, '\\u002f')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export interface TemplateGameShellParams {
  concept: GameConcept;
  logicalWidth: number;
  logicalHeight: number;
  gameBodyJs: string;
}

/**
 * Wraps a template game's update/render/input logic in a complete, self-contained
 * HTML5 Canvas document that honors every Stage 2 hard requirement and host protocol.
 */
export function buildTemplateHtmlDocument({
  concept,
  logicalWidth,
  logicalHeight,
  gameBodyJs,
}: TemplateGameShellParams): string {
  const escapedTitle = concept.title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const conceptJson = safeJsonEmbed(concept);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<title>${escapedTitle}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: ${concept.artDirection.palette[0]};
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    touch-action: none;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
</head>
<body>
<canvas id="game" aria-label="${escapedTitle}"></canvas>
<script>
(function() {
  'use strict';

  function reportError(err) {
    try {
      parent.postMessage({
        type: 'snap:error',
        message: err && err.message ? String(err.message) : String(err || 'Game error'),
        stack: err && err.stack ? String(err.stack) : ''
      }, '*');
    } catch (_) {}
  }

  try {
    var CONCEPT = ${conceptJson};
    var PAL = CONCEPT.artDirection.palette || ['#0b1020', '#22d3ee', '#f472b6', '#facc15', '#f8fafc'];
    var STYLE = CONCEPT.artDirection.graphicsStyle || 'neon_vector';
    var GRADE = CONCEPT.artDirection.colorGrading || 'auto';
    var DIFF = CONCEPT.difficultyCurve;
    var W = ${logicalWidth};
    var H = ${logicalHeight};

    var canvas = document.getElementById('game');
    var ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    var viewScale = 1;
    var viewOffX = 0;
    var viewOffY = 0;
    var dpr = 1;

    function resize() {
      var cw = Math.max(320, window.innerWidth || W);
      var ch = Math.max(240, window.innerHeight || H);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      if (STYLE === 'pixel_art_8bit') {
        dpr = 0.5;
      }
      canvas.width = Math.max(1, Math.floor(cw * dpr));
      canvas.height = Math.max(1, Math.floor(ch * dpr));
      viewScale = Math.min(cw / W, ch / H);
      viewOffX = (cw - W * viewScale) * 0.5;
      viewOffY = (ch - H * viewScale) * 0.5;
    }
    resize();
    window.addEventListener('resize', resize);

    function clientToWorld(clientX, clientY) {
      var rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
      return {
        x: (clientX - rect.left - viewOffX) / Math.max(0.001, viewScale),
        y: (clientY - rect.top - viewOffY) / Math.max(0.001, viewScale)
      };
    }

    // Load user photo/doodle from window.SNAP_IMAGE
    var snapImg = null;
    var snapImgReady = false;
    if (typeof window.SNAP_IMAGE === 'string' && window.SNAP_IMAGE.indexOf('data:image/') === 0) {
      try {
        var img = new Image();
        img.onload = function() {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            snapImg = img;
            snapImgReady = true;
          }
        };
        img.src = window.SNAP_IMAGE;
      } catch (_) {}
    }

    function findCrop(role) {
      var crops = CONCEPT.artDirection.imageCrops || [];
      for (var i = 0; i < crops.length; i++) {
        if (crops[i].role === role) return crops[i].box;
      }
      if (role === 'player' && CONCEPT.player && CONCEPT.player.cropBox) return CONCEPT.player.cropBox;
      return { x: 0.18, y: 0.18, w: 0.64, h: 0.64 };
    }

    // Lightweight synthesized WebAudio SFX (starts cleanly on first user input)
    var audioCtx = null;
    function unlockAudio() {
      if (audioCtx) {
        if (audioCtx.state === 'suspended' && audioCtx.resume) {
          try { audioCtx.resume(); } catch (_) {}
        }
        return;
      }
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { audioCtx = new AC(); } catch (_) { audioCtx = null; }
    }

    function playTone(freq, endFreq, dur, type, vol) {
      if (!audioCtx) return;
      try {
        var now = audioCtx.currentTime;
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = type || 'square';
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq && endFreq !== freq) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + dur);
        }
        gain.gain.setValueAtTime(vol || 0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + dur + 0.01);
      } catch (_) {}
    }

    var SFX = {
      start: function() { playTone(320, 640, 0.14, 'triangle', 0.09); },
      jump: function() { playTone(260, 560, 0.12, 'sine', 0.08); },
      move: function() { playTone(420, 520, 0.06, 'triangle', 0.05); },
      pickup: function() { playTone(580, 980, 0.11, 'sine', 0.09); },
      powerup: function() { playTone(440, 1180, 0.22, 'triangle', 0.11); },
      shoot: function() { playTone(760, 280, 0.07, 'square', 0.05); },
      hit: function() { playTone(180, 55, 0.25, 'sawtooth', 0.12); }
    };

    // Pooled particle & popup system (fixed capacity, zero hot-path allocations)
    var MAX_PARTICLES = 110;
    var particles = [];
    for (var pi = 0; pi < MAX_PARTICLES; pi++) {
      particles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 4, color: PAL[1] });
    }
    function spawnBurst(x, y, color, count) {
      var n = Math.min(count || 12, 28);
      var spawned = 0;
      for (var i = 0; i < MAX_PARTICLES && spawned < n; i++) {
        if (!particles[i].active) {
          var a = (Math.PI * 2 * spawned) / n + (Math.random() - 0.5) * 0.4;
          var sp = 60 + Math.random() * 190;
          var p = particles[i];
          p.active = true;
          p.x = x;
          p.y = y;
          p.vx = Math.cos(a) * sp;
          p.vy = Math.sin(a) * sp;
          p.life = 0.28 + Math.random() * 0.34;
          p.maxLife = p.life;
          p.size = 3 + Math.random() * 5;
          p.color = color || PAL[1];
          spawned++;
        }
      }
    }
    function updateParticles(dt) {
      for (var i = 0; i < MAX_PARTICLES; i++) {
        var p = particles[i];
        if (!p.active) continue;
        p.life -= dt;
        if (p.life <= 0) { p.active = false; continue; }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.96;
        p.vy *= 0.96;
      }
    }
    function drawParticles() {
      for (var i = 0; i < MAX_PARTICLES; i++) {
        var p = particles[i];
        if (!p.active) continue;
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
        ctx.restore();
      }
    }

    var popups = [];
    for (var qi = 0; qi < 16; qi++) {
      popups.push({ active: false, x: 0, y: 0, text: '', color: PAL[3], life: 0, maxLife: 0.9 });
    }
    function addPopup(x, y, text, color) {
      for (var i = 0; i < popups.length; i++) {
        if (!popups[i].active) {
          popups[i].active = true;
          popups[i].x = x;
          popups[i].y = y;
          popups[i].text = text;
          popups[i].color = color || PAL[3];
          popups[i].life = 0.85;
          popups[i].maxLife = 0.85;
          return;
        }
      }
    }
    function updatePopups(dt) {
      for (var i = 0; i < popups.length; i++) {
        var q = popups[i];
        if (!q.active) continue;
        q.life -= dt;
        q.y -= 42 * dt;
        if (q.life <= 0) q.active = false;
      }
    }
    function drawPopups() {
      ctx.save();
      ctx.font = 'bold 18px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (var i = 0; i < popups.length; i++) {
        var q = popups[i];
        if (!q.active) continue;
        ctx.globalAlpha = Math.max(0, q.life / q.maxLife);
        ctx.fillStyle = '#000000';
        ctx.fillText(q.text, q.x + 1.5, q.y + 1.5);
        ctx.fillStyle = q.color;
        ctx.fillText(q.text, q.x, q.y);
      }
      ctx.restore();
    }

    // Shared game state & host messaging
    var state = 'title'; // 'title' | 'playing' | 'paused' | 'gameover'
    var score = 0;
    var bestScore = 0;
    var lastReportedScore = -1;
    var elapsed = 0;
    var combo = 1;
    var comboTimer = 0;
    var lives = Math.max(1, DIFF.lives || 1);
    var invulnTimer = 0;
    var shieldTimer = 0;
    var shakeTime = 0;
    var shakeAmp = 0;
    var shakeMult = CONCEPT.artDirection.screenShake === 'max' ? 1.8
      : CONCEPT.artDirection.screenShake === 'high' ? 1.35
      : CONCEPT.artDirection.screenShake === 'low' ? 0.5 : 1.0;

    var announcerText = '';
    var announcerTimer = 0;
    var announcerIdx = 0;
    var lastMilestoneIdx = -1;
    var causeOfDeath = CONCEPT.gameOverText || 'WIPEOUT!';
    var readySent = false;

    function triggerShake(amp, dur) {
      shakeAmp = Math.max(shakeAmp, (amp || 8) * shakeMult);
      shakeTime = Math.max(shakeTime, dur || 0.22);
    }

    function showAnnouncer(text) {
      announcerText = text;
      announcerTimer = 1.9;
    }

    function nextAnnouncerLine() {
      var lines = CONCEPT.announcerLines || ['NICE MOVE!'];
      var line = lines[announcerIdx % lines.length];
      announcerIdx++;
      showAnnouncer(line);
    }

    function reportScoreIfChanged(force) {
      var rounded = Math.floor(score);
      if (rounded > bestScore) bestScore = rounded;
      if (force || Math.abs(rounded - lastReportedScore) >= 5) {
        lastReportedScore = rounded;
        try {
          parent.postMessage({ type: 'snap:score', score: rounded, best: bestScore }, '*');
        } catch (_) {}
      }
    }

    function getDeathLine(obstacleName) {
      if (CONCEPT.deathLines && obstacleName && CONCEPT.deathLines[obstacleName]) {
        return CONCEPT.deathLines[obstacleName];
      }
      if (obstacleName) return 'Taken out by ' + obstacleName + '!';
      return CONCEPT.gameOverText || 'WIPEOUT!';
    }

    function drawSnapBackground(scrollOffset) {
      ctx.fillStyle = PAL[0];
      ctx.fillRect(0, 0, W, H);
      if (snapImgReady && snapImg) {
        ctx.save();
        ctx.globalAlpha = STYLE === 'your_doodle' ? 0.28 : 0.22;
        var sx = Math.sin(scrollOffset * 0.002) * 16;
        ctx.drawImage(snapImg, sx - 20, -20, W + 40, H + 40);
        ctx.restore();
      }
      if (STYLE === 'your_doodle') {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        for (var gx = 0; gx < W; gx += 32) {
          ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
        }
        for (var gy = 0; gy < H; gy += 32) {
          ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
        }
        ctx.restore();
      }
    }

    function drawSpriteEntity(role, x, y, w, h, color, angle, label) {
      var wobble = STYLE === 'your_doodle' ? Math.sin(Math.floor(elapsed * 8) * 3.1 + x) * 2.2 : 0;
      ctx.save();
      ctx.translate(x + wobble * 0.3, y);
      if (angle) ctx.rotate(angle);

      if (STYLE === 'paper_cutout') {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(-w * 0.5 + 5, -h * 0.5 + 6, w, h);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-w * 0.5 - 4, -h * 0.5 - 4, w + 8, h + 8);
      } else if (STYLE === 'neon_vector') {
        ctx.shadowColor = color;
        ctx.shadowBlur = 14;
      }

      var crop = findCrop(role);
      if (snapImgReady && snapImg && (role === 'player' || role === 'obstacle' || STYLE === 'your_doodle')) {
        var sx = Math.floor(crop.x * snapImg.naturalWidth);
        var sy = Math.floor(crop.y * snapImg.naturalHeight);
        var sw = Math.max(8, Math.floor(crop.w * snapImg.naturalWidth));
        var sh = Math.max(8, Math.floor(crop.h * snapImg.naturalHeight));
        ctx.save();
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(-w * 0.5, -h * 0.5, w, h, 8) : ctx.rect(-w * 0.5, -h * 0.5, w, h);
        ctx.clip();
        ctx.drawImage(snapImg, sx, sy, sw, sh, -w * 0.5, -h * 0.5, w, h);
        ctx.restore();
        ctx.strokeStyle = GRADE === 'high_contrast_comic' ? '#111111' : color;
        ctx.lineWidth = GRADE === 'high_contrast_comic' ? 4 : 2.5;
        ctx.strokeRect(-w * 0.5 + wobble * 0.25, -h * 0.5, w, h);
      } else {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(-w * 0.5, -h * 0.5, w, h, 9) : ctx.rect(-w * 0.5, -h * 0.5, w, h);
        ctx.fill();
        ctx.strokeStyle = GRADE === 'high_contrast_comic' ? '#111111' : PAL[4];
        ctx.lineWidth = GRADE === 'high_contrast_comic' ? 3.5 : 2;
        ctx.stroke();
        if (label) {
          ctx.fillStyle = PAL[0];
          ctx.font = 'bold 11px ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label.slice(0, 8), 0, 0);
        }
      }
      ctx.restore();
    }

    function drawColorGradeOverlay() {
      ctx.save();
      if (STYLE === 'retro_crt_arcade' || GRADE === 'synthwave') {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
        for (var sy = 0; sy < H; sy += 4) {
          ctx.fillRect(0, sy, W, 1.5);
        }
      }
      if (GRADE === 'synthwave') {
        var sg = ctx.createLinearGradient(0, 0, W, H);
        sg.addColorStop(0, 'rgba(255, 42, 133, 0.12)');
        sg.addColorStop(1, 'rgba(0, 240, 255, 0.12)');
        ctx.fillStyle = sg;
        ctx.fillRect(0, 0, W, H);
      } else if (GRADE === 'game_boy_green') {
        ctx.fillStyle = 'rgba(139, 172, 15, 0.16)';
        ctx.fillRect(0, 0, W, H);
      } else if (GRADE === 'pastel_dream') {
        ctx.fillStyle = 'rgba(255, 175, 204, 0.08)';
        ctx.fillRect(0, 0, W, H);
      } else if (GRADE === 'noir_mono') {
        ctx.fillStyle = 'rgba(10, 10, 12, 0.22)';
        ctx.fillRect(0, 0, W, H);
      } else if (GRADE === 'vaporwave_acid') {
        ctx.strokeStyle = 'rgba(57, 255, 20, 0.45)';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, W - 6, H - 6);
      } else if (GRADE === 'high_contrast_comic') {
        ctx.strokeStyle = '#111111';
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, W - 8, H - 8);
      }
      ctx.restore();
    }

    function drawHud() {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(14, 12, 230, 52);
      ctx.strokeStyle = PAL[1];
      ctx.lineWidth = 1.5;
      ctx.strokeRect(14, 12, 230, 52);

      ctx.fillStyle = PAL[4];
      ctx.font = 'bold 20px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('SCORE ' + Math.floor(score), 26, 36);

      ctx.fillStyle = PAL[3];
      ctx.font = 'bold 12px ui-monospace, SFMono-Regular, monospace';
      var meta = 'BEST ' + bestScore + '  x' + combo + (shieldTimer > 0 ? '  SHIELD' : '') + (lives > 1 ? '  HP:' + lives : '');
      ctx.fillText(meta, 26, 54);

      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText('P: Pause', W - 18, 28);

      if (announcerTimer > 0 && announcerText) {
        var alpha = Math.min(1, announcerTimer * 1.4);
        ctx.globalAlpha = alpha;
        ctx.textAlign = 'center';
        ctx.font = '900 22px ui-sans-serif, system-ui, sans-serif';
        ctx.fillStyle = '#000000';
        ctx.fillText(announcerText, W * 0.5 + 2, 92);
        ctx.fillStyle = PAL[3];
        ctx.fillText(announcerText, W * 0.5, 90);
      }
      ctx.restore();
    }

    function drawOverlayScreens() {
      if (state === 'playing') return;
      ctx.save();
      ctx.fillStyle = 'rgba(6, 10, 22, 0.78)';
      ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center';

      if (state === 'title') {
        ctx.fillStyle = PAL[1];
        ctx.font = '900 38px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(CONCEPT.title, W * 0.5, H * 0.34);

        ctx.fillStyle = PAL[4];
        ctx.font = '16px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(CONCEPT.tagline, W * 0.5, H * 0.43);

        ctx.fillStyle = PAL[3];
        ctx.font = 'bold 14px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText('Controls: ' + CONCEPT.controls.summary, W * 0.5, H * 0.53);

        ctx.fillStyle = 'rgba(255,255,255,0.72)';
        ctx.font = '13px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(CONCEPT.controls.keyboard, W * 0.5, H * 0.60);

        var pulse = 0.7 + 0.3 * Math.sin(performance.now() * 0.006);
        ctx.globalAlpha = pulse;
        ctx.fillStyle = PAL[2];
        ctx.font = 'bold 20px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText('Press Space / Tap to start', W * 0.5, H * 0.74);
      } else if (state === 'paused') {
        ctx.fillStyle = PAL[1];
        ctx.font = '900 36px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText('PAUSED', W * 0.5, H * 0.45);
        ctx.fillStyle = PAL[4];
        ctx.font = '16px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText('Press P or Tap to resume', W * 0.5, H * 0.55);
      } else if (state === 'gameover') {
        ctx.fillStyle = PAL[2];
        ctx.font = '900 36px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText('GAME OVER', W * 0.5, H * 0.30);

        ctx.fillStyle = PAL[3];
        ctx.font = 'bold 18px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(causeOfDeath, W * 0.5, H * 0.40);

        ctx.fillStyle = PAL[4];
        ctx.font = 'bold 24px ui-monospace, SFMono-Regular, monospace';
        ctx.fillText('SCORE: ' + Math.floor(score) + '   BEST: ' + bestScore, W * 0.5, H * 0.53);

        ctx.fillStyle = PAL[1];
        ctx.font = 'bold 20px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText('Press R / Space / Tap to restart', W * 0.5, H * 0.70);
      }
      ctx.restore();
    }

    function applyDamage(obstacleName) {
      if (invulnTimer > 0) return;
      if (shieldTimer > 0) {
        shieldTimer = 0;
        invulnTimer = 0.8;
        SFX.powerup();
        triggerShake(9, 0.25);
        showAnnouncer('SHIELD SAVED YOU!');
        return;
      }
      lives -= 1;
      SFX.hit();
      triggerShake(14, 0.35);
      if (lives <= 0) {
        causeOfDeath = getDeathLine(obstacleName);
        state = 'gameover';
        reportScoreIfChanged(true);
      } else {
        invulnTimer = 1.25;
        showAnnouncer('CAREFUL! ' + lives + ' LIVES LEFT');
      }
    }

    function checkMilestones() {
      var ms = CONCEPT.scoring.milestones || [];
      for (var i = lastMilestoneIdx + 1; i < ms.length; i++) {
        if (score >= ms[i].score) {
          lastMilestoneIdx = i;
          showAnnouncer(ms[i].callout);
          SFX.powerup();
        }
      }
    }

    function resetSharedState() {
      score = 0;
      elapsed = 0;
      combo = 1;
      comboTimer = 0;
      lives = Math.max(1, DIFF.lives || 1);
      invulnTimer = 0;
      shieldTimer = 0;
      shakeTime = 0;
      shakeAmp = 0;
      lastMilestoneIdx = -1;
      causeOfDeath = CONCEPT.gameOverText || 'WIPEOUT!';
      for (var i = 0; i < MAX_PARTICLES; i++) particles[i].active = false;
      for (var j = 0; j < popups.length; j++) popups[j].active = false;
      nextAnnouncerLine();
      reportScoreIfChanged(true);
    }

    // --- TEMPLATE GAME MODULE ---
    ${gameBodyJs}
    // --- END TEMPLATE GAME MODULE ---

    function startOrRestart() {
      unlockAudio();
      resetSharedState();
      resetGame();
      state = 'playing';
      SFX.start();
    }

    window.addEventListener('keydown', function(e) {
      var code = e.code || e.key;
      if (code === 'Space' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight') {
        e.preventDefault();
      }
      unlockAudio();
      if (code === 'KeyP' || e.key === 'p' || e.key === 'P') {
        if (state === 'playing') state = 'paused';
        else if (state === 'paused') state = 'playing';
        return;
      }
      if (state === 'title' && (code === 'Space' || code === 'Enter')) {
        startOrRestart();
        return;
      }
      if (state === 'gameover' && (code === 'KeyR' || code === 'Space' || code === 'Enter' || e.key === 'r' || e.key === 'R')) {
        startOrRestart();
        return;
      }
      if (state === 'playing' && typeof onGameKeyDown === 'function') {
        onGameKeyDown(code, e);
      }
    });

    window.addEventListener('keyup', function(e) {
      if (typeof onGameKeyUp === 'function') onGameKeyUp(e.code || e.key, e);
    });

    canvas.addEventListener('pointerdown', function(e) {
      e.preventDefault();
      unlockAudio();
      if (state === 'title' || state === 'gameover') {
        startOrRestart();
        return;
      }
      if (state === 'paused') {
        state = 'playing';
        return;
      }
      if (typeof onGamePointerDown === 'function') {
        onGamePointerDown(clientToWorld(e.clientX, e.clientY), e);
      }
    });

    canvas.addEventListener('pointermove', function(e) {
      if (state === 'playing' && typeof onGamePointerMove === 'function') {
        onGamePointerMove(clientToWorld(e.clientX, e.clientY), e);
      }
    });

    canvas.addEventListener('pointerup', function(e) {
      if (typeof onGamePointerUp === 'function') {
        onGamePointerUp(clientToWorld(e.clientX, e.clientY), e);
      }
    });

    resetGame();

    var lastTs = performance.now();
    var accumulator = 0;
    var FIXED_DT = 1 / 60;

    function frame(ts) {
      try {
        var rawDt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
        lastTs = ts;

        if (state === 'playing') {
          accumulator += rawDt;
          while (accumulator >= FIXED_DT) {
            elapsed += FIXED_DT;
            if (invulnTimer > 0) invulnTimer = Math.max(0, invulnTimer - FIXED_DT);
            if (shieldTimer > 0) shieldTimer = Math.max(0, shieldTimer - FIXED_DT);
            if (announcerTimer > 0) announcerTimer = Math.max(0, announcerTimer - FIXED_DT);
            if (comboTimer > 0) {
              comboTimer -= FIXED_DT;
              if (comboTimer <= 0) combo = 1;
            }
            if (shakeTime > 0) {
              shakeTime = Math.max(0, shakeTime - FIXED_DT);
              if (shakeTime === 0) shakeAmp = 0;
            }
            updateGame(FIXED_DT);
            updateParticles(FIXED_DT);
            updatePopups(FIXED_DT);
            checkMilestones();
            reportScoreIfChanged(false);
            accumulator -= FIXED_DT;
          }
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (STYLE === 'pixel_art_8bit') {
          ctx.imageSmoothingEnabled = false;
        }
        ctx.fillStyle = PAL[0];
        ctx.fillRect(0, 0, canvas.width / dpr, canvas.height / dpr);

        var sx = shakeTime > 0 ? (Math.random() - 0.5) * 2 * shakeAmp : 0;
        var sy = shakeTime > 0 ? (Math.random() - 0.5) * 2 * shakeAmp : 0;
        ctx.translate(viewOffX + sx, viewOffY + sy);
        ctx.scale(viewScale, viewScale);

        renderGame();
        drawParticles();
        drawPopups();
        drawColorGradeOverlay();
        drawHud();
        drawOverlayScreens();
        ctx.restore();

        if (!readySent) {
          readySent = true;
          try { parent.postMessage({ type: 'snap:ready' }, '*'); } catch (_) {}
        }

        requestAnimationFrame(frame);
      } catch (err) {
        reportError(err);
      }
    }

    requestAnimationFrame(frame);
  } catch (err) {
    reportError(err);
  }
})();
</script>
</body>
</html>`;
}
