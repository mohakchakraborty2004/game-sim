import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Svg, {
  Circle,
  Ellipse,
  G,
  Line,
  Polygon,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import type { EngineSnapshot, RuntimeObject } from '../core/types';

interface GameOverlayProps {
  imageDataUrl: string;
  snapshot: EngineSnapshot;
  showLabels: boolean;
}

function starPoints(cx: number, cy: number, outerR: number, innerR: number, rotRad: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI / 5) * i - Math.PI / 2 + rotRad;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(1)},${(cy + Math.sin(angle) * r).toFixed(1)}`);
  }
  return pts.join(' ');
}

function renderObject(obj: RuntimeObject, W: number, H: number, elapsed: number, showLabels: boolean) {
  if (obj.dissolved || (obj.gameRole === 'collectible' && obj.collected)) {
    return null;
  }

  const x = obj.x * W;
  const y = obj.y * H;
  const w = obj.w * W;
  const h = obj.h * H;
  const labelText = `${obj.realLabel} · ${obj.gameRole.replace('_', ' ')}`;
  const pillW = Math.min(220, labelText.length * 6.3 + 14);
  const pillX = Math.max(4, Math.min(W - pillW - 4, x + w / 2 - pillW / 2));
  const pillY = Math.max(4, y - 22);

  let shape: React.ReactNode = null;

  if (obj.gameRole === 'collectible') {
    const bob = Math.sin(elapsed * 4.5 + obj.phase) * 5;
    const cx = x + w / 2;
    const cy = y + h / 2 + bob;
    const r = Math.min(w, h) * 0.44;
    const pts = `${cx},${cy - r} ${cx + r * 0.85},${cy} ${cx},${cy + r} ${cx - r * 0.85},${cy}`;
    shape = <Polygon points={pts} fill={obj.color} stroke="#fef3c7" strokeWidth={1.5} />;
  } else if (obj.gameRole === 'portal') {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = Math.max(10, w * 0.42);
    const ry = Math.max(14, h * 0.46);
    shape = (
      <G>
        <Ellipse
          cx={cx}
          cy={cy}
          rx={rx}
          ry={ry}
          fill="rgba(56, 189, 248, 0.25)"
          stroke={obj.color}
          strokeWidth={3.5}
        />
        <Circle
          cx={cx}
          cy={cy}
          r={Math.min(rx, ry) * (0.45 + 0.14 * Math.sin(elapsed * 6))}
          fill="rgba(224, 242, 254, 0.55)"
        />
      </G>
    );
  } else {
    const bounceOffset = obj.bounceAnim > 0 ? Math.sin(obj.bounceAnim * Math.PI) * 5 : 0;
    const dy = y + bounceOffset;
    const fillOpacity = obj.flashTimer > 0 ? 0.52 : 0.28;
    const strokeColor = obj.flashTimer > 0 ? '#ffffff' : obj.color;

    shape = (
      <G>
        <Rect
          x={x}
          y={dy}
          width={w}
          height={h}
          rx={6}
          fill={obj.color}
          fillOpacity={fillOpacity}
          stroke={strokeColor}
          strokeWidth={obj.flashTimer > 0 ? 3 : 2}
        />
        {(obj.gameRole === 'platform' || obj.gameRole === 'moving_platform') && (
          <Rect x={x + 3} y={dy + 1} width={Math.max(0, w - 6)} height={4} rx={2} fill={obj.color} />
        )}
        {obj.gameRole === 'trampoline' && (
          <Line
            x1={x + 6}
            y1={dy + 4}
            x2={x + w - 6}
            y2={dy + 4}
            stroke="#f5d0fe"
            strokeWidth={3}
            strokeLinecap="round"
          />
        )}
        {obj.gameRole === 'hazard' && (
          <G>
            {Array.from({ length: Math.max(3, Math.floor(w / 18)) }).map((_, sIdx, arr) => {
              const sw = w / arr.length;
              const sx = x + sIdx * sw;
              return (
                <Polygon
                  key={sIdx}
                  points={`${sx},${dy + 3} ${sx + sw / 2},${dy - 6} ${sx + sw},${dy + 3}`}
                  fill={obj.color}
                />
              );
            })}
          </G>
        )}
      </G>
    );
  }

  return (
    <G key={obj.id}>
      {shape}
      {showLabels && (
        <G>
          <Rect
            x={pillX}
            y={pillY}
            width={pillW}
            height={18}
            rx={9}
            fill="rgba(9, 9, 11, 0.8)"
            stroke={obj.color}
            strokeOpacity={0.75}
            strokeWidth={1}
          />
          <SvgText
            x={pillX + pillW / 2}
            y={pillY + 12.5}
            fill="#f4f4f5"
            fontSize={10.5}
            fontWeight="600"
            textAnchor="middle"
          >
            {labelText}
          </SvgText>
        </G>
      )}
    </G>
  );
}

export function GameOverlay({ imageDataUrl, snapshot, showLabels }: GameOverlayProps) {
  const { worldWidth: W, worldHeight: H, player, goal, objects, enemies, projectiles, particles, rules, elapsed } =
    snapshot;

  const gx = goal.x * W;
  const gy = goal.y * H;
  const goalPulse = 1 + Math.sin(elapsed * 5) * 0.12;
  const goalR = Math.max(16, H * 0.032) * goalPulse;
  const goalLabel = `★ ${goal.label}`;
  const goalPillW = Math.min(200, goalLabel.length * 7 + 16);
  const goalPillX = Math.max(4, Math.min(W - goalPillW - 4, gx - goalPillW / 2));
  const goalPillY = Math.max(4, gy - goalR - 24);

  const playerCenterX = player.x + player.w / 2;
  const playerBottomY = player.y + player.h;
  const playerOpacity =
    player.invulnTimer > 0 && Math.floor(elapsed * 20) % 2 === 0 ? 0.45 : 1;
  const eyeOffsetX = player.facing * (player.w * 0.14);
  const eyeY = -player.h * 0.62;
  const eyeR = Math.max(2, player.w * 0.1);

  return (
    <View style={[styles.root, { aspectRatio: W / H }]}>
      <Image source={{ uri: imageDataUrl }} style={styles.bgImage} resizeMode="stretch" />
      <View pointerEvents="none" style={styles.scrim} />

      <Svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${W} ${H}`}
        style={StyleSheet.absoluteFill}
      >
        {/* Lava floor */}
        {rules.floorIsLava && (
          <G>
            <Rect x={0} y={H - 20} width={W} height={20} fill="#ef4444" fillOpacity={0.88} />
            <Rect x={0} y={H - 20} width={W} height={4} fill="#fde047" fillOpacity={0.95} />
          </G>
        )}

        {/* Scene objects */}
        {objects.map((obj) => renderObject(obj, W, H, elapsed, showLabels))}

        {/* Goal beacon */}
        <G>
          <Circle
            cx={gx}
            cy={gy}
            r={goalR * 1.25}
            fill="rgba(251, 191, 36, 0.14)"
            stroke="#fbbf24"
            strokeWidth={2.5}
          />
          <Polygon
            points={starPoints(gx, gy, goalR * 0.92, goalR * 0.42, elapsed * 0.9)}
            fill="#fde047"
          />
          <Rect
            x={goalPillX}
            y={goalPillY}
            width={goalPillW}
            height={18}
            rx={9}
            fill="rgba(9, 9, 11, 0.82)"
            stroke="#fbbf24"
            strokeWidth={1}
          />
          <SvgText
            x={goalPillX + goalPillW / 2}
            y={goalPillY + 12.5}
            fill="#fde047"
            fontSize={10.5}
            fontWeight="700"
            textAnchor="middle"
          >
            {goalLabel}
          </SvgText>
        </G>

        {/* Enemies */}
        {enemies.map((e) => {
          const color =
            e.type === 'chaser' ? '#f43f5e' : e.type === 'turret' ? '#fb923c' : '#e879f9';
          const ex = e.x + e.w / 2 + e.facing * 3;
          const ey = e.y + e.h * 0.4;
          return (
            <G key={e.id}>
              <Rect
                x={e.x}
                y={e.y}
                width={e.w}
                height={e.h}
                rx={6}
                fill={color}
                stroke="#ffffff"
                strokeWidth={1.6}
              />
              <Circle cx={ex - 4} cy={ey} r={2.3} fill="#09090b" />
              <Circle cx={ex + 4} cy={ey} r={2.3} fill="#09090b" />
            </G>
          );
        })}

        {/* Projectiles */}
        {projectiles.map((p, idx) => (
          <Circle key={idx} cx={p.x} cy={p.y} r={p.r} fill={p.color} stroke="#fef3c7" strokeWidth={1} />
        ))}

        {/* Player with squash & stretch */}
        <G
          opacity={playerOpacity}
          transform={`translate(${playerCenterX.toFixed(1)}, ${playerBottomY.toFixed(1)}) scale(${player.scaleX.toFixed(3)}, ${player.scaleY.toFixed(3)})`}
        >
          <Rect
            x={-player.w / 2}
            y={-player.h}
            width={player.w}
            height={player.h}
            rx={Math.min(8, player.w * 0.32)}
            fill="#f59e0b"
            stroke="#fef3c7"
            strokeWidth={2}
          />
          <Circle cx={eyeOffsetX - player.w * 0.12} cy={eyeY} r={eyeR} fill="#18181b" />
          <Circle cx={eyeOffsetX + player.w * 0.14} cy={eyeY} r={eyeR} fill="#18181b" />
        </G>

        {/* Particles */}
        {particles.map((p, idx) => {
          const alpha = Math.max(0, p.life / p.maxLife);
          return (
            <Circle
              key={idx}
              cx={p.x}
              cy={p.y}
              r={p.size * alpha + 1}
              fill={p.color}
              fillOpacity={alpha}
            />
          );
        })}

        {/* Hit flash */}
        {snapshot.screenFlash > 0 && (
          <Rect
            x={0}
            y={0}
            width={W}
            height={H}
            fill={snapshot.screenFlashColor}
            fillOpacity={snapshot.screenFlash * 0.65}
          />
        )}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    backgroundColor: '#09090b',
    overflow: 'hidden',
    position: 'relative',
  },
  bgImage: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(9, 9, 11, 0.22)',
  },
});
