import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Eraser,
  FlipHorizontal2,
  Gamepad2,
  Layers,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  CaptureMode,
  DoodleStroke,
  GameFilters,
  HealthResponse,
  LevelBlueprint,
  Point2D,
} from '../../../shared/types';
import { applyPhotoContoursAndReachability } from '../../../shared/guardrails';
import { strokesToSurfaces } from '../../../shared/geometry';
import { SAMPLE_SCENES, type SampleScene } from '../data/sampleScenes';
import { extractPhotoContours } from '../engine/imageContours';
import { analyzeSceneApi, normalizeImageToDataUrl } from '../lib/api';
import { FilterPanel } from './FilterPanel';

type InputTab = 'webcam' | 'upload' | 'doodle';

interface CaptureStageProps {
  health: HealthResponse | null;
  appMode: 'arcade' | 'classic';
  onModeChange: (mode: 'arcade' | 'classic') => void;
  filters: GameFilters;
  onFiltersChange: (next: GameFilters) => void;
  arcadeGenerating?: boolean;
  arcadeError?: string | null;
  onGenerateArcadeGame: (rawDataUrl: string, sceneHint?: string, alreadySized?: boolean) => void;
  onStartPlay: (imageDataUrl: string, blueprint: LevelBlueprint, sceneName?: string) => void;
}

const DOODLE_BRUSHES = [
  { id: 'platform', label: 'Cyan Ink', classicLabel: 'Platform', color: '#22d3ee', width: 14 },
  { id: 'trampoline', label: 'Green Ink', classicLabel: 'Spring', color: '#34d399', width: 12 },
  { id: 'hazard', label: 'Red Ink', classicLabel: 'Hazard', color: '#fb7185', width: 10 },
  { id: 'portal', label: 'Purple Ink', classicLabel: 'Portal', color: '#c084fc', width: 10 },
  { id: 'collectible', label: 'Gold Ink', classicLabel: 'Star / Coin', color: '#fbbf24', width: 10 },
  { id: 'eraser', label: 'Eraser', classicLabel: 'Eraser', color: '#0f172a', width: 26 },
] as const;

export function CaptureStage({
  health,
  appMode,
  onModeChange,
  filters,
  onFiltersChange,
  arcadeGenerating = false,
  arcadeError = null,
  onGenerateArcadeGame,
  onStartPlay,
}: CaptureStageProps) {
  const isArcade = appMode === 'arcade';
  const [activeTab, setActiveTab] = useState<InputTab>('webcam');
  const [analyzing, setAnalyzing] = useState(false);
  const busy = analyzing || arcadeGenerating;
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [analyzingLabel, setAnalyzingLabel] = useState('Sending capture to Claude API…');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Webcam state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [mirrorCam, setMirrorCam] = useState(true);

  // Upload state
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Doodle pad state (vector polylines + undo history)
  const doodleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const strokesRef = useRef<DoodleStroke[]>([]);
  const activeStrokeRef = useRef<DoodleStroke | null>(null);
  const strokeCounterRef = useRef(0);
  const undoStackRef = useRef<DoodleStroke[][]>([]);
  const [brushId, setBrushId] = useState<(typeof DOODLE_BRUSHES)[number]['id']>('platform');
  const [hasDoodleStrokes, setHasDoodleStrokes] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  // Manage webcam lifecycle cleanly
  useEffect(() => {
    if (activeTab !== 'webcam') {
      stopCamera();
      return;
    }

    let cancelled = false;
    setCameraError(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Webcam API is unavailable here. Try Upload Photo, Doodle Pad, or a Sample Scene below.');
      return;
    }

    void navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError(
            'Camera permission was denied or no webcam was found. Use Upload, Doodle Pad, or Sample Scenes!',
          );
        }
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [activeTab, stopCamera]);

  // Repaint doodle canvas cleanly from vector strokes so PNG and collision geometry match 1:1
  const paintDoodleBackground = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number) => {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x < w; x += 32) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = 0; y < h; y += 32) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  }, []);

  const redrawDoodleCanvas = useCallback(
    (canvas: HTMLCanvasElement, strokes: DoodleStroke[]) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      paintDoodleBackground(ctx, w, h);

      for (const stroke of strokes) {
        if (stroke.points.length === 0) continue;
        const lineW = Math.max(4, stroke.width * h);
        ctx.save();
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = lineW;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = stroke.color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        const first = stroke.points[0];
        ctx.moveTo(first.x * w, first.y * h);
        if (stroke.points.length === 1) {
          ctx.lineTo(first.x * w + 0.1, first.y * h + 0.1);
        } else {
          for (let i = 1; i < stroke.points.length; i++) {
            ctx.lineTo(stroke.points[i].x * w, stroke.points[i].y * h);
          }
        }
        ctx.stroke();
        ctx.restore();
      }
    },
    [paintDoodleBackground],
  );

  useEffect(() => {
    if (activeTab !== 'doodle') return;
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;
    redrawDoodleCanvas(canvas, strokesRef.current);
  }, [activeTab, redrawDoodleCanvas]);

  // Abort any in-flight Claude Vision request on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runClaudeAnalysis = async (
    rawDataUrl: string,
    sceneHint?: string,
    sceneName?: string,
    alreadySized = false,
    extra?: { strokes?: DoodleStroke[]; captureMode?: CaptureMode },
  ) => {
    setErrorMsg(null);
    setCapturedPreview(rawDataUrl);
    setAnalyzing(true);
    setAnalyzingLabel(
      extra?.captureMode === 'doodle'
        ? 'Turning your drawing into a playable world with Claude…'
        : 'Extracting photo edges & analyzing scene with Claude…',
    );

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const payloadDataUrl = alreadySized
        ? rawDataUrl
        : await normalizeImageToDataUrl(rawDataUrl, 1568, 'image/jpeg');

      const shouldExtractPhotoContours =
        extra?.captureMode === 'webcam' || extra?.captureMode === 'upload';

      const [rawBlueprint, photoContours] = await Promise.all([
        analyzeSceneApi(payloadDataUrl, sceneHint, controller.signal, extra),
        shouldExtractPhotoContours
          ? extractPhotoContours(payloadDataUrl)
          : Promise.resolve([]),
      ]);

      let blueprint: LevelBlueprint = rawBlueprint;
      if (shouldExtractPhotoContours) {
        blueprint = applyPhotoContoursAndReachability(blueprint, photoContours);
      } else if (extra?.strokes && extra.strokes.length > 0) {
        // Defensively ensure captured doodle strokes & surfaces stay attached
        blueprint = {
          ...blueprint,
          strokes: blueprint.strokes && blueprint.strokes.length > 0 ? blueprint.strokes : extra.strokes,
          surfaces:
            blueprint.surfaces && blueprint.surfaces.length > 0
              ? blueprint.surfaces
              : strokesToSurfaces(extra.strokes),
          geometryMode: 'doodle',
        };
      }

      stopCamera();
      setCapturedPreview(null);
      onStartPlay(payloadDataUrl, blueprint, sceneName || blueprint.themeName);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      const msg = (err as Error).message || 'Failed to analyze scene.';
      setErrorMsg(msg);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSnapWebcam = () => {
    const video = videoRef.current;
    if (!video || !cameraReady) return;
    const rawW = video.videoWidth || 960;
    const rawH = video.videoHeight || 540;
    const scale = Math.max(rawW, rawH) > 1568 ? 1568 / Math.max(rawW, rawH) : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (mirrorCam) {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    if (isArcade) {
      stopCamera();
      onGenerateArcadeGame(dataUrl, 'Webcam snapshot of real-world environment', true);
      return;
    }
    void runClaudeAnalysis(
      dataUrl,
      'Webcam snapshot of real-world environment',
      undefined,
      true,
      { captureMode: 'webcam' },
    );
  };

  const handleFileSelected = (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select an image file (PNG, JPEG, or WebP).');
      return;
    }
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const dataUrl = reader.result;
        setUploadedPreview(dataUrl);
        if (!isArcade) {
          // Classic mode sends uploaded photo straight to Claude API immediately
          void runClaudeAnalysis(
            dataUrl,
            'Uploaded photo converted to 2D platformer',
            undefined,
            false,
            { captureMode: 'upload' },
          );
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const getNormalizedCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>): Point2D => {
    const canvas = doodleCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const rx = rect.width > 0 ? (e.clientX - rect.left) / rect.width : e.clientX / canvas.width;
    const ry = rect.height > 0 ? (e.clientY - rect.top) / rect.height : e.clientY / canvas.height;
    return {
      x: Math.min(0.995, Math.max(0.005, rx)),
      y: Math.min(0.995, Math.max(0.005, ry)),
    };
  };

  const eraseAtPoint = (pt: Point2D, eraserRadiusPx: number, canvas: HTMLCanvasElement) => {
    const radiusNormX = eraserRadiusPx / Math.max(1, canvas.width);
    const radiusNormY = eraserRadiusPx / Math.max(1, canvas.height);
    const nextStrokes: DoodleStroke[] = [];

    for (const stroke of strokesRef.current) {
      let currentRun: Point2D[] = [];
      let subIdx = 0;

      for (const p of stroke.points) {
        const dx = (p.x - pt.x) / radiusNormX;
        const dy = (p.y - pt.y) / radiusNormY;
        if (dx * dx + dy * dy <= 1) {
          if (currentRun.length > 0) {
            nextStrokes.push({
              ...stroke,
              id: subIdx === 0 ? stroke.id : `${stroke.id}_part_${subIdx}`,
              points: currentRun,
            });
            subIdx += 1;
            currentRun = [];
          }
        } else {
          currentRun.push(p);
        }
      }

      if (currentRun.length > 0) {
        nextStrokes.push({
          ...stroke,
          id: subIdx === 0 ? stroke.id : `${stroke.id}_part_${subIdx}`,
          points: currentRun,
        });
      }
    }

    strokesRef.current = nextStrokes;
    setHasDoodleStrokes(nextStrokes.length > 0);
  };

  const handleDoodlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;

    undoStackRef.current.push(structuredClone(strokesRef.current));
    if (undoStackRef.current.length > 25) undoStackRef.current.shift();

    canvas.setPointerCapture?.(e.pointerId);
    drawingRef.current = true;

    const brush = DOODLE_BRUSHES.find((b) => b.id === brushId) ?? DOODLE_BRUSHES[0];
    const pt = getNormalizedCanvasPoint(e);

    if (brush.id === 'eraser') {
      activeStrokeRef.current = null;
      eraseAtPoint(pt, brush.width * 0.75, canvas);
      redrawDoodleCanvas(canvas, strokesRef.current);
      return;
    }

    const newStroke: DoodleStroke = {
      id: `stroke_${++strokeCounterRef.current}`,
      points: [pt],
      color: brush.color,
      width: brush.width / canvas.height,
      role: brush.id,
    };
    activeStrokeRef.current = newStroke;
    strokesRef.current = [...strokesRef.current, newStroke];
    setHasDoodleStrokes(true);
    redrawDoodleCanvas(canvas, strokesRef.current);
  };

  const handleDoodlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;
    const pt = getNormalizedCanvasPoint(e);

    if (brushId === 'eraser') {
      const brush = DOODLE_BRUSHES.find((b) => b.id === 'eraser')!;
      eraseAtPoint(pt, brush.width * 0.75, canvas);
      redrawDoodleCanvas(canvas, strokesRef.current);
      return;
    }

    const active = activeStrokeRef.current;
    if (!active) return;
    const last = active.points[active.points.length - 1];
    if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return;

    active.points.push(pt);
    redrawDoodleCanvas(canvas, strokesRef.current);
  };

  const handleDoodlePointerUp = () => {
    drawingRef.current = false;
    activeStrokeRef.current = null;
    setHasDoodleStrokes(strokesRef.current.length > 0);
  };

  const handleDoodleUndo = () => {
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;
    const prev = undoStackRef.current.pop();
    if (prev) {
      strokesRef.current = prev;
      setHasDoodleStrokes(prev.length > 0);
      redrawDoodleCanvas(canvas, strokesRef.current);
    }
  };

  const handleDoodleClear = () => {
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;
    undoStackRef.current = [];
    strokesRef.current = [];
    activeStrokeRef.current = null;
    redrawDoodleCanvas(canvas, []);
    setHasDoodleStrokes(false);
  };

  const handlePlayDoodle = () => {
    const canvas = doodleCanvasRef.current;
    if (!canvas || strokesRef.current.length === 0) return;
    redrawDoodleCanvas(canvas, strokesRef.current);
    // Capture BOTH the 960x540 PNG screenshot AND raw normalized vector strokes
    const dataUrl = canvas.toDataURL('image/png');
    if (isArcade) {
      stopCamera();
      onGenerateArcadeGame(dataUrl, 'Hand-drawn doodle sketch', true);
      return;
    }
    const capturedStrokes = structuredClone(strokesRef.current);
    void runClaudeAnalysis(
      dataUrl,
      'Hand-drawn doodle level: identify what was drawn and anchor game elements directly onto the drawn strokes (cyan=solid, green=trampolines, red=hazards, purple=portals, gold=collectibles)',
      undefined,
      true,
      { strokes: capturedStrokes, captureMode: 'doodle' },
    );
  };

  const handlePlaySampleInstant = (scene: SampleScene) => {
    stopCamera();
    onStartPlay(scene.imageDataUrl, scene.blueprint, scene.name);
  };

  const handleGenerateSampleArcade = (scene: SampleScene) => {
    stopCamera();
    onGenerateArcadeGame(
      scene.imageDataUrl,
      `Sample scene: ${scene.name} (${scene.subtitle})`,
      false,
    );
  };

  const handleAnalyzeSampleWithClaude = (scene: SampleScene) => {
    void runClaudeAnalysis(
      scene.imageDataUrl,
      `Sample scene: ${scene.name} (${scene.subtitle})`,
      scene.name,
      false,
      { captureMode: 'upload' },
    );
  };

  const activeError = arcadeError || errorMsg;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-12 pt-2">
      {/* Hero Header */}
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-300">
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              {isArcade
                ? 'Claude Game Director + Builder · Photo or Doodle → Endless Arcade Game'
                : 'Classic Level Mode · Claude Vision Platformer + Live Voice Mutations'}
            </span>
          </div>
          <h1 className="bg-gradient-to-r from-white via-cyan-200 to-fuchsia-300 bg-clip-text text-3xl font-black tracking-tight text-transparent sm:text-4xl">
            Snap &amp; Play
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            {isArcade
              ? 'Snap anything, upload a photo, or sketch a 5-second doodle. Claude studies what you drew, invents a fitting endless arcade game (racer, flyer, runner, jumper, brainrot chaos), and builds a playable HTML5 game live.'
              : 'Classic Level Mode: Claude Vision maps your photo or doodle directly into 2D platformer geometry, and Claude Haiku mutates physics & hazards live as you speak.'}
          </p>
        </div>

        {/* Mode Switcher & Live API Status */}
        <div className="flex flex-col items-start gap-2 sm:items-end">
          <div
            role="tablist"
            aria-label="Game mode"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950/85 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isArcade}
              onClick={() => onModeChange('arcade')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                isArcade
                  ? 'bg-gradient-to-r from-cyan-400 to-fuchsia-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Gamepad2 className="h-3.5 w-3.5" />
              Endless Arcade
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isArcade}
              onClick={() => onModeChange('classic')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                !isArcade
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Classic Level
            </button>
          </div>

          {health && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                title={`Director / Vision model: ${health.visionModel}`}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
                  health.claudeConfigured
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-slate-700 bg-slate-900/80 text-slate-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    health.claudeConfigured ? 'bg-emerald-400' : 'bg-slate-500'
                  }`}
                />
                {health.visionModel}{' '}
                {health.mockApis ? '(Mock)' : health.anthropicKeySet ? 'Ready' : 'No Key'}
              </span>
              {isArcade && health.builderModel && health.builderModel !== health.visionModel && (
                <span
                  title={`Builder model: ${health.builderModel}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 font-medium text-cyan-300"
                >
                  Builder: {health.builderModel}
                </span>
              )}
              {!isArcade && (
                <span
                  title={`Mutation model: ${health.mutationModel}`}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
                    health.claudeConfigured
                      ? 'border-fuchsia-500/35 bg-fuchsia-500/10 text-fuchsia-300'
                      : 'border-slate-700 bg-slate-900/80 text-slate-400'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      health.claudeConfigured ? 'bg-fuchsia-400' : 'bg-slate-500'
                    }`}
                  />
                  {health.mutationModel}{' '}
                  {health.mockApis ? '(Mock)' : health.anthropicKeySet ? 'Ready' : 'No Key'}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Capture Studio Card */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-950/75 shadow-2xl backdrop-blur-xl">
        {/* Input Mode Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 px-4 py-3">
          <div className="flex items-center gap-1.5 rounded-xl bg-slate-900/90 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('webcam')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === 'webcam'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              Webcam Snapshot
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('upload')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === 'upload'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Photo
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('doodle')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                activeTab === 'doodle'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Pencil className="h-3.5 w-3.5" />
              Quick Doodle Pad
            </button>
          </div>

          <span className="text-xs text-slate-500">
            No camera? Pick an instant Sample Scene below!
          </span>
        </div>

        {/* Tab Panel Body */}
        <div className="space-y-4 p-5">
          {activeError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200"
            >
              <strong className="font-semibold">
                {isArcade ? 'Game Generation Error: ' : 'Scene Analysis Error: '}
              </strong>
              {activeError}
            </div>
          )}

          {/* TAB 1: WEBCAM SNAPSHOT */}
          {activeTab === 'webcam' && (
            <div className="space-y-4">
              <div className="relative mx-auto aspect-video max-h-[410px] w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-900/80">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${mirrorCam ? '-scale-x-100' : ''}`}
                />
                {!cameraReady && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
                    <Camera className="h-9 w-9 text-slate-500" />
                    <p className="max-w-md text-sm text-slate-300">
                      {cameraError || 'Requesting live webcam preview…'}
                    </p>
                  </div>
                )}
              </div>

              {isArcade && (
                <FilterPanel filters={filters} onChange={onFiltersChange} disabled={busy} />
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setMirrorCam((m) => !m)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  Mirror: {mirrorCam ? 'On' : 'Off'}
                </button>

                <button
                  type="button"
                  disabled={!cameraReady || busy}
                  onClick={handleSnapWebcam}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Camera className="h-4 w-4" />
                  {isArcade ? 'Snap & Generate Game' : 'Snap & Generate Level'}
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: UPLOAD / DRAG-AND-DROP */}
          {activeTab === 'upload' && (
            <div className="space-y-4">
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleFileSelected(e.dataTransfer.files?.[0]);
                }}
                className={`relative flex min-h-[280px] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition ${
                  isDragging
                    ? 'border-cyan-400 bg-cyan-500/10'
                    : 'border-slate-700 bg-slate-900/50 hover:border-slate-500'
                }`}
              >
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => handleFileSelected(e.target.files?.[0])}
                />
                {uploadedPreview ? (
                  <img
                    src={uploadedPreview}
                    alt="Uploaded level preview"
                    className="max-h-[380px] w-full object-contain"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 p-8 text-center">
                    <div className="rounded-full bg-slate-800/90 p-3 text-cyan-400">
                      <Upload className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-semibold text-slate-200">
                      Drag &amp; drop any photo or click to upload
                    </p>
                    <p className="text-xs text-slate-500">
                      Desk photos, whiteboards, notebooks, cars, pets — PNG, JPG, or WebP
                    </p>
                  </div>
                )}
              </label>

              {isArcade && (
                <FilterPanel filters={filters} onChange={onFiltersChange} disabled={busy} />
              )}

              <div className="flex flex-wrap items-center justify-end gap-3">
                {uploadedPreview && (
                  <button
                    type="button"
                    onClick={() => setUploadedPreview(null)}
                    className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  >
                    Clear Photo
                  </button>
                )}
                <button
                  type="button"
                  disabled={!uploadedPreview || busy}
                  onClick={() => {
                    if (!uploadedPreview) return;
                    if (isArcade) {
                      onGenerateArcadeGame(uploadedPreview, 'Uploaded photo', false);
                    } else {
                      void runClaudeAnalysis(
                        uploadedPreview,
                        'Uploaded photo converted to 2D platformer',
                        undefined,
                        false,
                        { captureMode: 'upload' },
                      );
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Sparkles className="h-4 w-4" />
                  {isArcade ? 'Generate Game' : 'Send to Claude & Play'}
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: QUICK DOODLE PAD */}
          {activeTab === 'doodle' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {DOODLE_BRUSHES.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setBrushId(b.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                        brushId === b.id
                          ? 'border-white bg-slate-800 text-white'
                          : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {b.id === 'eraser' ? (
                        <Eraser className="h-3.5 w-3.5" />
                      ) : (
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: b.color }}
                        />
                      )}
                      {isArcade ? b.label : b.classicLabel}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDoodleUndo}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={handleDoodleClear}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                </div>
              </div>

              <canvas
                ref={doodleCanvasRef}
                width={960}
                height={540}
                onPointerDown={handleDoodlePointerDown}
                onPointerMove={handleDoodlePointerMove}
                onPointerUp={handleDoodlePointerUp}
                onPointerLeave={handleDoodlePointerUp}
                className="aspect-video w-full cursor-crosshair touch-none rounded-xl border border-slate-700 bg-slate-950"
              />

              {isArcade && (
                <FilterPanel filters={filters} onChange={onFiltersChange} disabled={busy} />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">
                  {isArcade
                    ? 'Tip: Sketch a car on a road, a bird in the clouds, a stick figure, or pure chaos — Claude turns your drawing into an endless arcade game!'
                    : 'Tip: Draw anything (a truck, castle, hills, ramps) — every stroke becomes a solid walkable surface!'}
                </p>
                <button
                  type="button"
                  disabled={!hasDoodleStrokes || busy}
                  onClick={handlePlayDoodle}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Sparkles className="h-4 w-4" />
                  {isArcade ? 'Generate Game' : 'Capture Doodle & Send to Claude'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Clean Sending Overlay showing the captured screenshot being sent straight to Claude */}
        {analyzing && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/90 p-6 backdrop-blur-md">
            {capturedPreview && (
              <img
                src={capturedPreview}
                alt="Captured frame being sent to Claude"
                className="mb-4 max-h-[240px] rounded-xl border border-slate-700/80 object-contain shadow-xl"
              />
            )}
            <div className="inline-flex items-center gap-2.5 rounded-full border border-cyan-500/40 bg-slate-900/90 px-4 py-2">
              <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
              <span className="text-sm font-semibold text-white">{analyzingLabel}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setAnalyzing(false);
              }}
              className="mt-3 text-xs text-slate-400 underline underline-offset-2 transition hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {/* Built-In Instant Sample Scenes */}
      <div className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">
              Instant Sample Scenes
            </h2>
            <p className="text-xs text-slate-400">
              Launch right away with zero setup — or re-analyze any sample live through Claude Vision.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {SAMPLE_SCENES.map((scene) => (
            <div
              key={scene.id}
              data-testid={`sample-card-${scene.id}`}
              className="group overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/80 transition hover:border-cyan-500/50 hover:shadow-[0_0_24px_rgba(34,211,238,0.12)]"
            >
              <div className="relative aspect-video overflow-hidden bg-slate-900">
                <img
                  src={scene.imageDataUrl}
                  alt={scene.name}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                />
                <span className="absolute right-2 top-2 rounded-full bg-slate-950/85 px-2.5 py-0.5 text-[11px] font-semibold text-cyan-300 backdrop-blur">
                  {scene.blueprint.objects.length} objects
                </span>
              </div>
              <div className="p-3.5">
                <h3 className="text-sm font-bold text-white">{scene.name}</h3>
                <p className="mt-0.5 line-clamp-1 text-xs text-slate-400">{scene.subtitle}</p>
                <div className="mt-3 flex items-center gap-2">
                  {isArcade ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleGenerateSampleArcade(scene)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:brightness-110 disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Generate Game
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePlaySampleInstant(scene)}
                        title="Play this sample in Classic Platformer mode"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-cyan-500/60 hover:text-cyan-200"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        Classic
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handlePlaySampleInstant(scene)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Play Instant
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleAnalyzeSampleWithClaude(scene)}
                        title="Send this sample image to /api/analyze-scene with Claude Vision"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-fuchsia-500/60 hover:text-fuchsia-200 disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Claude
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
