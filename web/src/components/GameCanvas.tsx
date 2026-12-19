import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  DEFAULT_GAME_RULES,
  type CompactObjectSummary,
  type FilterMode,
  type GameRules,
  type LevelBlueprint,
  type MutationResponse,
} from '../../../shared/types';
import { SnapPlayEngine, type EngineSnapshot, type InputState } from '../engine/gameEngine';
import { renderGameFrame } from '../engine/renderer';
import { ArcadeSoundEngine } from '../engine/sound';

export interface GameCanvasHandle {
  applyMutation: (mutation: MutationResponse) => boolean;
  resetLevel: (keepMutations?: boolean) => void;
  getCurrentRules: () => GameRules;
  getCompactObjects: () => CompactObjectSummary[];
}

interface GameCanvasProps {
  imageDataUrl: string;
  blueprint: LevelBlueprint;
  filterMode: FilterMode;
  showLabels: boolean;
  muted: boolean;
  onSnapshot?: (snapshot: EngineSnapshot) => void;
}

const LOGICAL_HEIGHT = 540;

export const GameCanvas = forwardRef<GameCanvasHandle, GameCanvasProps>(function GameCanvas(
  { imageDataUrl, blueprint, filterMode, showLabels, muted, onSnapshot },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<SnapPlayEngine | null>(null);
  const soundRef = useRef<ArcadeSoundEngine | null>(null);
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const showLabelsRef = useRef(showLabels);
  showLabelsRef.current = showLabels;
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;

  const [aspectSize, setAspectSize] = useState<{ w: number; h: number }>({ w: 960, h: LOGICAL_HEIGHT });

  // Sync mute state
  useEffect(() => {
    soundRef.current?.setMuted(muted);
  }, [muted]);

  // Sync filter mode from HUD toolbar
  useEffect(() => {
    engineRef.current?.setFilterMode(filterMode);
  }, [filterMode]);

  // Load background photo/doodle and match logical aspect ratio for 1:1 hitbox alignment
  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      bgImageRef.current = img;
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const ratio = Math.max(1.15, Math.min(2.1, img.naturalWidth / img.naturalHeight));
        const nextW = Math.round(LOGICAL_HEIGHT * ratio);
        setAspectSize({ w: nextW, h: LOGICAL_HEIGHT });
        engineRef.current?.setWorldSize(nextW, LOGICAL_HEIGHT);
      }
    };
    img.src = imageDataUrl;
    return () => {
      cancelled = true;
      bgImageRef.current = null;
    };
  }, [imageDataUrl]);

  // Initialize engine, procedural audio, keyboard controls, and 60fps rAF loop — clean up everything on unmount
  useEffect(() => {
    const sound = new ArcadeSoundEngine();
    sound.setMuted(muted);
    soundRef.current = sound;

    const engine = new SnapPlayEngine(blueprint, sound, aspectSize.w, aspectSize.h);
    engine.setFilterMode(filterMode);
    engineRef.current = engine;
    onSnapshotRef.current?.(engine.getSnapshot());

    const input: InputState = {
      left: false,
      right: false,
      jumpHeld: false,
      jumpPressed: false,
    };

    const isEditableTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      sound.unlock();

      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        input.left = true;
        e.preventDefault();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        input.right = true;
        e.preventDefault();
      } else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
        if (!input.jumpHeld) {
          input.jumpPressed = true;
        }
        input.jumpHeld = true;
        e.preventDefault();
      } else if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey) {
        engine.resetPlayerPosition(false);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
        input.left = false;
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
        input.right = false;
      } else if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
        input.jumpHeld = false;
      }
    };

    const onBlur = () => {
      input.left = false;
      input.right = false;
      input.jumpHeld = false;
      input.jumpPressed = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    let rafId = 0;
    let lastTime = performance.now();
    let hudSyncAcc = 0;

    const frame = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      engine.step(dt, input);
      input.jumpPressed = false;

      const canvas = canvasRef.current;
      if (canvas) {
        if (canvas.width !== engine.worldW || canvas.height !== engine.worldH) {
          canvas.width = engine.worldW;
          canvas.height = engine.worldH;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          renderGameFrame(ctx, engine, {
            showLabels: showLabelsRef.current,
            bgImage: bgImageRef.current,
          });
        }
      }

      hudSyncAcc += dt;
      if (hudSyncAcc >= 0.14) {
        hudSyncAcc = 0;
        onSnapshotRef.current?.(engine.getSnapshot());
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      sound.dispose();
      soundRef.current = null;
      engineRef.current = null;
    };
    // Re-create engine only when blueprint changes; worldW/H and filter updates happen live without reset
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blueprint]);

  useImperativeHandle(
    ref,
    () => ({
      applyMutation(mutation: MutationResponse) {
        const engine = engineRef.current;
        if (!engine) return false;
        soundRef.current?.unlock();
        const applied = engine.applyMutation(mutation);
        if (applied) {
          onSnapshotRef.current?.(engine.getSnapshot());
        }
        return applied;
      },
      resetLevel(keepMutations = false) {
        const engine = engineRef.current;
        if (!engine) return;
        engine.resetLevel(keepMutations);
        onSnapshotRef.current?.(engine.getSnapshot());
      },
      getCurrentRules() {
        return engineRef.current ? { ...engineRef.current.rules } : { ...DEFAULT_GAME_RULES };
      },
      getCompactObjects() {
        const engine = engineRef.current;
        if (!engine) {
          return blueprint.objects.map((o) => ({
            id: o.id,
            realLabel: o.realLabel,
            gameRole: o.gameRole,
          }));
        }
        return engine.objects.map((o) => ({
          id: o.id,
          realLabel: o.realLabel,
          gameRole: o.gameRole,
        }));
      },
    }),
    [blueprint],
  );

  return (
    <canvas
      ref={canvasRef}
      width={aspectSize.w}
      height={aspectSize.h}
      aria-label="Snap & Play interactive 2D platformer canvas"
      className="block h-auto max-h-[70vh] w-full rounded-2xl border border-slate-700/70 bg-[#070a14] shadow-[0_20px_60px_rgba(0,0,0,0.65)]"
      style={{ aspectRatio: `${aspectSize.w} / ${aspectSize.h}` }}
    />
  );
});
