import type { DoodleStroke, SurfaceSegment } from '../../../shared/types';
import type { RuntimeObject, SnapPlayEngine } from './gameEngine';

export interface RenderOptions {
  showLabels: boolean;
  bgImage: HTMLImageElement | null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function renderGameFrame(
  ctx: CanvasRenderingContext2D,
  engine: SnapPlayEngine,
  options: RenderOptions,
): void {
  const { worldW: W, worldH: H, visualFX, rules } = engine;
  const glow = visualFX.glowIntensity;

  ctx.save();

  // Camera shake
  if (engine.shakeTime > 0) {
    const intensity = engine.shakeMagnitude * (engine.shakeTime / 0.28);
    ctx.translate((Math.random() - 0.5) * intensity * 2, (Math.random() - 0.5) * intensity * 2);
  }

  const isDoodleGeometry =
    engine.blueprint.geometryMode === 'doodle' &&
    (engine.strokes.length > 0 || engine.surfaces.some((s) => s.source === 'stroke'));

  // 1. Background + stylization filter
  ctx.fillStyle = isDoodleGeometry && visualFX.filterMode === 'original' ? '#0f172a' : '#070a14';
  ctx.fillRect(0, 0, W, H);

  if (isDoodleGeometry) {
    // Render crisp drafting/arcade backdrop so drawn strokes shine as the playable world itself
    if (visualFX.filterMode === 'neon_blueprint') {
      ctx.fillStyle = '#071a38';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    } else if (visualFX.filterMode === 'original') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
    } else {
      const grad = ctx.createRadialGradient(W * 0.5, H * 0.45, H * 0.1, W * 0.5, H * 0.5, W * 0.72);
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.92)');
      grad.addColorStop(1, 'rgba(4, 7, 16, 1)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    }

    ctx.lineWidth = 1;
    const step = 32;
    ctx.beginPath();
    for (let gx = 0; gx < W; gx += step) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, H);
    }
    for (let gy = 0; gy < H; gy += step) {
      ctx.moveTo(0, gy);
      ctx.lineTo(W, gy);
    }
    ctx.stroke();
  } else if (options.bgImage && options.bgImage.complete && options.bgImage.naturalWidth > 0) {
    ctx.save();
    if (visualFX.filterMode === 'neon_blueprint') {
      ctx.filter = 'saturate(0.3) contrast(1.25) brightness(0.65)';
    } else if (visualFX.filterMode === 'arcade_dim') {
      ctx.filter = 'saturate(0.88) contrast(1.08) brightness(0.58)';
    } else {
      ctx.filter = 'none';
    }
    ctx.drawImage(options.bgImage, 0, 0, W, H);
    ctx.restore();
  }

  // Stylization overlay layer (for photo / sample modes)
  if (!isDoodleGeometry) {
    if (visualFX.filterMode === 'neon_blueprint') {
      ctx.fillStyle = 'rgba(7, 26, 56, 0.55)';
      ctx.fillRect(0, 0, W, H);

      // Subtle blueprint grid
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1;
      const step = 32;
      ctx.beginPath();
      for (let gx = 0; gx < W; gx += step) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
      }
      for (let gy = 0; gy < H; gy += step) {
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
      }
      ctx.stroke();
    } else if (visualFX.filterMode === 'arcade_dim') {
      const grad = ctx.createRadialGradient(W * 0.5, H * 0.45, H * 0.15, W * 0.5, H * 0.5, W * 0.72);
      grad.addColorStop(0, 'rgba(6, 10, 24, 0.12)');
      grad.addColorStop(1, 'rgba(4, 7, 16, 0.62)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    } else {
      // Original photo: very subtle bottom & edge vignette so labels stay readable
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, 'rgba(5, 8, 18, 0.16)');
      grad.addColorStop(0.5, 'rgba(5, 8, 18, 0.04)');
      grad.addColorStop(1, 'rgba(5, 8, 18, 0.28)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }
  }

  if (visualFX.screenTint && visualFX.screenTint !== 'none') {
    ctx.fillStyle = visualFX.screenTint;
    ctx.fillRect(0, 0, W, H);
  }

  // 2. Weather layer (behind entities)
  renderWeather(ctx, engine);

  // 2.5 Drawn doodle strokes & extracted photo contour geometry (glowing playable world!)
  if (isDoodleGeometry && engine.strokes.length > 0) {
    renderDoodleStrokes(ctx, engine, engine.strokes, glow);
    // Also render any non-stroke surfaces (e.g. reachability helper ledges if needed)
    const extraSurfaces = engine.surfaces.filter((s) => s.source !== 'stroke');
    if (extraSurfaces.length > 0) {
      renderSurfaceSegments(ctx, engine, extraSurfaces, glow);
    }
  } else if (engine.surfaces.length > 0) {
    renderSurfaceSegments(ctx, engine, engine.surfaces, glow);
  }

  // 3. Spawn & Goal Beacons
  renderSpawnBeacon(ctx, engine);
  renderGoalBeacon(ctx, engine);

  // 4. Mapped objects with glowing arcade overlays
  for (const obj of engine.objects) {
    renderObject(ctx, engine, obj, glow, options.showLabels, isDoodleGeometry);
  }

  // 5. Lava floor if active
  if (rules.floorIsLava) {
    renderLavaFloor(ctx, engine);
  }

  // 6. Enemies & Lasers
  renderEnemies(ctx, engine, glow);
  renderLasers(ctx, engine, glow);

  // 7. Player character
  renderPlayer(ctx, engine, glow);

  // 8. Particles & Mutation Shockwaves
  renderParticlesAndShockwaves(ctx, engine);

  // 9. Floating Arcade Announcer Callout
  if (engine.announcerTimer > 0 && engine.announcerText) {
    renderAnnouncer(ctx, engine);
  }

  ctx.restore();
}

function renderWeather(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine): void {
  const weather = engine.visualFX.weather;
  if (weather === 'none') return;

  ctx.save();
  for (const drop of engine.weatherDrops) {
    if (weather === 'neon_rain') {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(drop.x, drop.y);
      ctx.lineTo(drop.x + 5, drop.y - 16);
      ctx.stroke();
    } else if (weather === 'snow') {
      ctx.fillStyle = 'rgba(241, 245, 249, 0.8)';
      ctx.beginPath();
      ctx.arc(drop.x, drop.y, drop.size * 0.85, 0, Math.PI * 2);
      ctx.fill();
    } else if (weather === 'embers') {
      ctx.fillStyle = 'rgba(251, 146, 60, 0.85)';
      ctx.shadowColor = '#f97316';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(drop.x, drop.y, drop.size * 0.75, 0, Math.PI * 2);
      ctx.fill();
    } else if (weather === 'matrix') {
      ctx.fillStyle = 'rgba(52, 211, 153, 0.72)';
      ctx.font = 'bold 13px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(drop.char || '1', drop.x, drop.y);
    }
  }
  ctx.restore();
}

function renderSpawnBeacon(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine): void {
  const sx = engine.blueprint.spawn.x * engine.worldW;
  const sy = engine.blueprint.spawn.y * engine.worldH;

  ctx.save();
  const pulse = 0.65 + Math.sin(engine.time * 4) * 0.25;
  ctx.strokeStyle = `rgba(34, 211, 238, ${pulse * 0.55})`;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.arc(sx, sy, 20, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(34, 211, 238, 0.85)';
  ctx.font = '700 9px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SPAWN', sx, sy + 30);
  ctx.restore();
}

function renderGoalBeacon(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine): void {
  const gx = engine.blueprint.goal.x * engine.worldW;
  const gy = engine.blueprint.goal.y * engine.worldH;
  const bob = Math.sin(engine.time * 3.4) * 5;

  ctx.save();
  ctx.shadowColor = '#fbbf24';
  ctx.shadowBlur = 20 * engine.visualFX.glowIntensity;

  // Outer rotating diamond ring
  ctx.translate(gx, gy + bob);
  ctx.rotate(engine.time * 1.2);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(-16, -16, 32, 32);

  // Inner bright star core
  ctx.rotate(-engine.time * 2.4);
  ctx.fillStyle = '#fef08a';
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? 13 : 5.5;
    const a = (i * Math.PI) / 4;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Label pill
  ctx.save();
  const label = `★ ${engine.blueprint.goal.label}`;
  ctx.font = '700 11px system-ui, -apple-system, sans-serif';
  const tw = ctx.measureText(label).width;
  drawRoundedRect(ctx, gx - tw * 0.5 - 8, gy - 38 + bob, tw + 16, 20, 10);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.8)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#fde68a';
  ctx.textAlign = 'center';
  ctx.fillText(label, gx, gy - 24 + bob);
  ctx.restore();
}

function traceStrokePath(
  ctx: CanvasRenderingContext2D,
  pts: DoodleStroke['points'],
  W: number,
  H: number,
): void {
  ctx.beginPath();
  if (pts.length === 1) {
    const px = pts[0].x * W;
    const py = pts[0].y * H;
    ctx.moveTo(px - 10, py);
    ctx.lineTo(px + 10, py);
    return;
  }
  ctx.moveTo(pts[0].x * W, pts[0].y * H);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x * W, pts[i].y * H);
  }
}

function renderDoodleStrokes(
  ctx: CanvasRenderingContext2D,
  engine: SnapPlayEngine,
  strokes: DoodleStroke[],
  glow: number,
): void {
  const { worldW: W, worldH: H, visualFX } = engine;
  const isBlueprint = visualFX.filterMode === 'neon_blueprint';

  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    const thick = Math.max(8, stroke.width * H);
    const pulse =
      stroke.role === 'hazard'
        ? 0.8 + Math.sin(engine.time * 8) * 0.2
        : stroke.role === 'trampoline'
          ? 0.85 + Math.sin(engine.time * 5) * 0.15
          : 1;
    const strokeColor = isBlueprint && stroke.role !== 'hazard' ? '#38bdf8' : stroke.color;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer neon bloom
    traceStrokePath(ctx, stroke.points, W, H);
    ctx.strokeStyle = strokeColor;
    ctx.globalAlpha = 0.28 * pulse;
    ctx.lineWidth = thick + 10;
    ctx.shadowColor = strokeColor;
    ctx.shadowBlur = 22 * glow * pulse;
    ctx.stroke();

    // Solid glowing neon stroke body
    traceStrokePath(ctx, stroke.points, W, H);
    ctx.globalAlpha = 0.96;
    ctx.lineWidth = thick;
    ctx.shadowBlur = 12 * glow;
    ctx.stroke();

    // Bright inner core highlight so walkable geometry pops cleanly
    traceStrokePath(ctx, stroke.points, W, H);
    ctx.globalAlpha = stroke.role === 'hazard' ? 0.65 : 0.58;
    ctx.strokeStyle = stroke.role === 'hazard' ? '#ffe4e6' : '#f0f9ff';
    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(2, thick * 0.26);
    ctx.stroke();

    ctx.restore();
  }
}

function renderSurfaceSegments(
  ctx: CanvasRenderingContext2D,
  engine: SnapPlayEngine,
  surfaces: SurfaceSegment[],
  glow: number,
): void {
  const { worldW: W, worldH: H } = engine;

  for (const seg of surfaces) {
    const x1 = seg.x1 * W;
    const y1 = seg.y1 * H;
    const x2 = seg.x2 * W;
    const y2 = seg.y2 * H;
    const thick = Math.max(6, seg.thickness * H);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (seg.source === 'helper') {
      // Subtle translucent holographic stepping ledge (only shown when reachability fallback triggered)
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = seg.color;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = Math.max(5, thick * 0.75);
      ctx.shadowColor = seg.color;
      ctx.shadowBlur = 10 * glow;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (seg.source === 'contour') {
      // Extracted photo contour surface: crisp glowing neon ledge hugging real photo edges
      ctx.strokeStyle = seg.color;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = thick + 6;
      ctx.shadowColor = seg.color;
      ctx.shadowBlur = 14 * glow;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.globalAlpha = 0.92;
      ctx.lineWidth = Math.max(4, thick * 0.65);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.78;
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1 - 1.5);
      ctx.lineTo(x2, y2 - 1.5);
      ctx.stroke();
    } else {
      // Fallback stroke segment rendering
      ctx.strokeStyle = seg.color;
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = thick;
      ctx.shadowColor = seg.color;
      ctx.shadowBlur = 14 * glow;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = Math.max(2, thick * 0.25);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.restore();
  }
}

function renderObject(
  ctx: CanvasRenderingContext2D,
  engine: SnapPlayEngine,
  obj: RuntimeObject,
  glow: number,
  showLabels: boolean,
  isDoodleGeometry = false,
): void {
  if (obj.dissolveState === 'gone') return;
  if (obj.gameRole === 'collectible' && obj.collected) return;

  let ox = obj.curX * engine.worldW;
  let oy = obj.curY * engine.worldH;
  const ow = obj.w * engine.worldW;
  const oh = obj.h * engine.worldH;

  if (obj.dissolveState === 'shaking') {
    ox += (Math.random() - 0.5) * 6;
    oy += (Math.random() - 0.5) * 4;
  }

  ctx.save();
  const color = obj.color;
  ctx.shadowColor = obj.pulseFlash > 0 ? '#f472b6' : color;
  ctx.shadowBlur = (12 + obj.pulseFlash * 20) * glow;

  if (obj.gameRole === 'collectible') {
    const cx = ox + ow * 0.5;
    const cy = oy + oh * 0.5 + Math.sin(engine.time * 4.5 + obj.movePhase) * 5;
    const r = Math.min(ow, oh) * 0.36;

    ctx.fillStyle = 'rgba(251, 191, 36, 0.24)';
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(10, r), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#78350f';
    ctx.font = '800 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✦', cx, cy + 0.5);
  } else if (obj.gameRole === 'portal') {
    const cx = ox + ow * 0.5;
    const cy = oy + oh * 0.5;
    const rx = Math.max(16, ow * 0.44);
    const ry = Math.max(22, oh * 0.46);

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#f5d0fe';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.68, ry * 0.68, engine.time * 2.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
    grad.addColorStop(0, 'rgba(232, 121, 249, 0.7)');
    grad.addColorStop(1, 'rgba(168, 85, 247, 0.08)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (obj.gameRole === 'hazard') {
    drawRoundedRect(ctx, ox, oy, ow, oh, 6);
    ctx.fillStyle = 'rgba(251, 113, 133, 0.24)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Animated spikes along top edge
    const spikeCount = Math.max(3, Math.floor(ow / 14));
    const sw = ow / spikeCount;
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    for (let i = 0; i < spikeCount; i++) {
      const sx = ox + i * sw;
      ctx.moveTo(sx + 1, oy + 4);
      ctx.lineTo(sx + sw * 0.5, oy - 7 - Math.sin(engine.time * 8 + i) * 1.5);
      ctx.lineTo(sx + sw - 1, oy + 4);
    }
    ctx.closePath();
    ctx.fill();
  } else if (obj.gameRole === 'trampoline') {
    const squeeze = obj.bounceAnim * 6;
    drawRoundedRect(ctx, ox, oy + squeeze, ow, Math.max(10, oh - squeeze), 8);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.22)';
    ctx.fill();
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Top glowing bounce pad bar
    drawRoundedRect(ctx, ox + 2, oy + squeeze, ow - 4, 7, 4);
    ctx.fillStyle = '#6ee7b7';
    ctx.fill();

    // Upward spring chevron
    const cx = ox + ow * 0.5;
    const cy = oy + oh * 0.58;
    ctx.strokeStyle = '#a7f3d0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy + 3);
    ctx.lineTo(cx, cy - 5);
    ctx.lineTo(cx + 8, cy + 3);
    ctx.stroke();
  } else if (isDoodleGeometry && obj.gameRole === 'platform' && !obj.moving) {
    // In doodle mode, drawn strokes already provide the glowing solid geometry;
    // render named platform parts as subtle holographic brackets so they don't cover the drawing.
    const corner = Math.min(12, ow * 0.22, oh * 0.4);
    ctx.strokeStyle = obj.pulseFlash > 0 ? '#f472b6' : color;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 2;
    ctx.beginPath();
    // Top-left & top-right subtle highlight brackets
    ctx.moveTo(ox, oy + corner);
    ctx.lineTo(ox, oy);
    ctx.lineTo(ox + corner, oy);
    ctx.moveTo(ox + ow - corner, oy);
    ctx.lineTo(ox + ow, oy);
    ctx.lineTo(ox + ow, oy + corner);
    ctx.stroke();
  } else {
    // Platform & Moving Platform
    drawRoundedRect(ctx, ox, oy, ow, oh, 7);
    ctx.fillStyle =
      obj.gameRole === 'moving_platform' || obj.moving
        ? 'rgba(96, 165, 250, 0.2)'
        : 'rgba(34, 211, 238, 0.16)';
    ctx.fill();
    ctx.strokeStyle = obj.pulseFlash > 0 ? '#f472b6' : color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Bright top landing ledge highlight
    drawRoundedRect(ctx, ox + 3, oy + 1, ow - 6, 5, 3);
    ctx.fillStyle = obj.dissolveOnTouch ? '#fcd34d' : color;
    ctx.fill();

    if (obj.gameRole === 'moving_platform' || obj.moving) {
      ctx.fillStyle = '#93c5fd';
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('◂  ▸', ox + ow * 0.5, oy + oh * 0.68);
    }
  }

  // Laser turret emitter attachment if mutated to shoot lasers
  if (obj.shootsLasers) {
    const cx = ox + ow * 0.5;
    const cy = oy + oh * 0.5;
    const angle = Math.atan2(engine.player.y - cy, engine.player.x - cx);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.fillStyle = '#1e1b4b';
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cannon barrel
    ctx.fillStyle = '#fb7185';
    ctx.fillRect(6, -3.5, 13, 7);

    // Charge telegraph glow
    if (obj.laserCharge > 0.25) {
      ctx.fillStyle = `rgba(251, 113, 133, ${obj.laserCharge})`;
      ctx.beginPath();
      ctx.arc(19, 0, 3 + obj.laserCharge * 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.restore();

  // Floating sleek arcade label pill
  if (showLabels) {
    ctx.save();
    const text = obj.gameTagline;
    ctx.font = '600 10px system-ui, -apple-system, sans-serif';
    const tw = ctx.measureText(text).width;
    const pillW = tw + 12;
    const pillH = 17;
    const px = Math.max(6, Math.min(engine.worldW - pillW - 6, ox + ow * 0.5 - pillW * 0.5));
    const py = oy > 26 ? oy - pillH - 5 : oy + oh + 5;

    drawRoundedRect(ctx, px, py, pillW, pillH, 8);
    ctx.fillStyle = 'rgba(7, 10, 22, 0.84)';
    ctx.fill();
    ctx.strokeStyle = obj.shootsLasers ? 'rgba(251, 113, 133, 0.8)' : `${color}aa`;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#f1f5f9';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, px + 6, py + pillH * 0.5 + 0.5);
    ctx.restore();
  }
}

function renderLavaFloor(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine): void {
  const { worldW: W, worldH: H } = engine;
  const lavaTop = H - 22;

  ctx.save();
  const grad = ctx.createLinearGradient(0, lavaTop - 6, 0, H);
  grad.addColorStop(0, '#fde047');
  grad.addColorStop(0.35, '#f97316');
  grad.addColorStop(1, '#dc2626');

  ctx.shadowColor = '#f97316';
  ctx.shadowBlur = 18;
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 24) {
    const wave = Math.sin(x * 0.03 + engine.time * 6) * 4;
    ctx.lineTo(x, lavaTop + wave);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function renderEnemies(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine, glow: number): void {
  for (const e of engine.enemies) {
    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.shadowColor = e.color;
    ctx.shadowBlur = 14 * glow;

    if (e.type === 'chaser') {
      // Spiky floating cyber-orb with angry eyes
      ctx.fillStyle = '#1e1b4b';
      ctx.strokeStyle = e.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fda4af';
      ctx.beginPath();
      ctx.arc(-5, -2, 3, 0, Math.PI * 2);
      ctx.arc(5, -2, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (e.type === 'patrol') {
      drawRoundedRect(ctx, -e.radius, -e.radius * 0.85, e.radius * 2, e.radius * 1.7, 7);
      ctx.fillStyle = '#1c1917';
      ctx.fill();
      ctx.strokeStyle = e.color;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#fde047';
      ctx.fillRect(-7, -3, 5, 4);
      ctx.fillRect(2, -3, 5, 4);
    } else {
      // Floating turret diamond
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#27272a';
      ctx.strokeStyle = e.color;
      ctx.lineWidth = 2.5;
      ctx.fillRect(-12, -12, 24, 24);
      ctx.strokeRect(-12, -12, 24, 24);
      ctx.rotate(-Math.PI / 4);
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function renderLasers(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine, glow: number): void {
  ctx.save();
  for (const bolt of engine.lasers) {
    const angle = Math.atan2(bolt.vy, bolt.vx);
    ctx.save();
    ctx.translate(bolt.x, bolt.y);
    ctx.rotate(angle);
    ctx.shadowColor = bolt.color;
    ctx.shadowBlur = 12 * glow;
    ctx.fillStyle = '#fff1f2';
    ctx.strokeStyle = bolt.color;
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, -10, -3, 20, 6, 3);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function renderPlayer(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine, glow: number): void {
  const p = engine.player;
  const { w, h } = engine.getPlayerDims();

  // Trail afterimages
  for (const t of p.trail) {
    ctx.save();
    ctx.globalAlpha = t.alpha * 0.45;
    ctx.fillStyle = '#22d3ee';
    drawRoundedRect(ctx, t.x - w * 0.45, t.y - h * 0.45, w * 0.9, h * 0.9, 8);
    ctx.fill();
    ctx.restore();
  }

  // Invulnerability flicker
  if (p.invulnTimer > 0 && Math.floor(engine.time * 18) % 2 === 0) {
    return;
  }

  ctx.save();
  ctx.translate(p.x, p.y + h * 0.5);
  ctx.scale(p.scaleX, p.scaleY);
  ctx.translate(0, -h * 0.5);

  ctx.shadowColor = '#22d3ee';
  ctx.shadowBlur = 16 * glow;

  // Body capsule with vibrant gradient
  const grad = ctx.createLinearGradient(-w * 0.5, -h * 0.5, w * 0.5, h * 0.5);
  grad.addColorStop(0, '#67e8f9');
  grad.addColorStop(0.55, '#06b6d4');
  grad.addColorStop(1, '#6366f1');

  drawRoundedRect(ctx, -w * 0.5, -h * 0.5, w, h, 9);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#ecfeff';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Visor face plate
  const eyeOffsetX = p.facing * 3.5;
  const lookY = Math.max(-2.5, Math.min(2.5, p.vy * 0.006));
  const visorW = w * 0.72;
  const visorH = h * 0.34;

  drawRoundedRect(ctx, -visorW * 0.5 + eyeOffsetX * 0.4, -h * 0.28, visorW, visorH, 5);
  ctx.fillStyle = '#0f172a';
  ctx.fill();

  // Expressive eyes (blink periodically!)
  const isBlinking = p.blinkTimer < 0;
  ctx.fillStyle = '#ffffff';
  const eyeSpacing = w * 0.18;
  const eyeY = -h * 0.11 + lookY;

  if (isBlinking) {
    ctx.fillRect(-eyeSpacing + eyeOffsetX - 3, eyeY, 6, 1.8);
    ctx.fillRect(eyeSpacing + eyeOffsetX - 3, eyeY, 6, 1.8);
  } else {
    ctx.beginPath();
    ctx.arc(-eyeSpacing + eyeOffsetX, eyeY, Math.max(2.3, w * 0.095), 0, Math.PI * 2);
    ctx.arc(eyeSpacing + eyeOffsetX, eyeY, Math.max(2.3, w * 0.095), 0, Math.PI * 2);
    ctx.fill();

    // Pupils
    ctx.fillStyle = '#083344';
    ctx.beginPath();
    ctx.arc(-eyeSpacing + eyeOffsetX + p.facing * 1.1, eyeY + lookY * 0.25, 1.3, 0, Math.PI * 2);
    ctx.arc(eyeSpacing + eyeOffsetX + p.facing * 1.1, eyeY + lookY * 0.25, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function renderParticlesAndShockwaves(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine): void {
  ctx.save();
  for (const sw of engine.shockwaves) {
    const alpha = Math.max(0, sw.life / sw.maxLife);
    ctx.strokeStyle = sw.color;
    ctx.globalAlpha = alpha * 0.75;
    ctx.lineWidth = 3 + alpha * 4;
    ctx.beginPath();
    ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  for (const pt of engine.particles) {
    const alpha = Math.max(0, pt.life / pt.maxLife);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
  }
  ctx.restore();
}

function renderAnnouncer(ctx: CanvasRenderingContext2D, engine: SnapPlayEngine): void {
  const alpha = Math.min(1, engine.announcerTimer / 0.45);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = '800 15px system-ui, -apple-system, sans-serif';
  const text = `⚡ ${engine.announcerText}`;
  const tw = ctx.measureText(text).width;
  const bw = Math.min(engine.worldW - 40, tw + 32);
  const bx = (engine.worldW - bw) * 0.5;
  const by = 18;

  drawRoundedRect(ctx, bx, by, bw, 36, 18);
  ctx.fillStyle = 'rgba(7, 10, 22, 0.9)';
  ctx.fill();
  ctx.strokeStyle = engine.announcerAccent;
  ctx.lineWidth = 2;
  ctx.shadowColor = engine.announcerAccent;
  ctx.shadowBlur = 16;
  ctx.stroke();

  ctx.shadowBlur = 0;
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, engine.worldW * 0.5, by + 18.5, bw - 20);
  ctx.restore();
}
