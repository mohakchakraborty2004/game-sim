import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Eraser,
  FlipHorizontal2,
  Loader2,
  Pencil,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { HealthResponse, LevelBlueprint } from '../../../shared/types';
import { SAMPLE_SCENES, type SampleScene } from '../data/sampleScenes';
import { analyzeSceneApi, normalizeImageToDataUrl } from '../lib/api';

type InputTab = 'webcam' | 'upload' | 'doodle';

interface CaptureStageProps {
  health: HealthResponse | null;
  onStartPlay: (imageDataUrl: string, blueprint: LevelBlueprint, sceneName?: string) => void;
}

const DOODLE_BRUSHES = [
  { id: 'platform', label: 'Platform', color: '#22d3ee', width: 14 },
  { id: 'trampoline', label: 'Spring', color: '#34d399', width: 12 },
  { id: 'hazard', label: 'Hazard', color: '#fb7185', width: 10 },
  { id: 'portal', label: 'Portal', color: '#c084fc', width: 10 },
  { id: 'collectible', label: 'Star / Coin', color: '#fbbf24', width: 10 },
  { id: 'eraser', label: 'Eraser', color: '#0f172a', width: 26 },
] as const;

export function CaptureStage({ health, onStartPlay }: CaptureStageProps) {
  const [activeTab, setActiveTab] = useState<InputTab>('webcam');
  const [analyzing, setAnalyzing] = useState(false);
  const analyzingRef = useRef(false);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [analyzingLabel, setAnalyzingLabel] = useState('Sending image directly to Claude API…');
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

  // Doodle pad state
  const doodleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const undoStackRef = useRef<ImageData[]>([]);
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

  // Initialize doodle canvas with subtle studio grid when tab activates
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

  useEffect(() => {
    if (activeTab !== 'doodle') return;
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (!hasDoodleStrokes) {
      paintDoodleBackground(ctx, canvas.width, canvas.height);
    }
  }, [activeTab, hasDoodleStrokes, paintDoodleBackground]);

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
  ) => {
    if (analyzingRef.current) return;
    analyzingRef.current = true;
    setErrorMsg(null);
    setCapturedPreview(rawDataUrl);
    setAnalyzing(true);
    setAnalyzingLabel('Sending image directly to Claude API…');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const payloadDataUrl = alreadySized
        ? rawDataUrl
        : await normalizeImageToDataUrl(rawDataUrl, 1568, 'image/jpeg');
      if (controller.signal.aborted) return;
      const blueprint = await analyzeSceneApi(payloadDataUrl, sceneHint, controller.signal);
      if (controller.signal.aborted) return;
      stopCamera();
      onStartPlay(payloadDataUrl, blueprint, sceneName || blueprint.themeName);
    } catch (err) {
      if ((err as Error).name === 'AbortError' || controller.signal.aborted) return;
      const msg = (err as Error).message || 'Failed to analyze scene.';
      setErrorMsg(msg);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      analyzingRef.current = false;
      setAnalyzing(false);
      setCapturedPreview(null);
    }
  };

  const handleCancelAnalysis = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    analyzingRef.current = false;
    setAnalyzing(false);
    setCapturedPreview(null);
  };

  const handleSnapWebcam = () => {
    const video = videoRef.current;
    if (!video || !cameraReady || analyzingRef.current) return;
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
    const fitsLimit = Math.max(canvas.width, canvas.height) <= 1568 && dataUrl.length <= 6_000_000;
    void runClaudeAnalysis(
      dataUrl,
      'Webcam snapshot of real-world environment',
      undefined,
      fitsLimit,
    );
  };

  const handleFileSelected = (file: File | null | undefined) => {
    if (!file || analyzingRef.current) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please select an image file (PNG, JPEG, or WebP).');
      return;
    }
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && !analyzingRef.current) {
        const dataUrl = reader.result;
        setUploadedPreview(dataUrl);
        // Send uploaded photo straight to Claude API immediately
        void runClaudeAnalysis(dataUrl, 'Uploaded photo converted to 2D platformer');
      }
    };
    reader.readAsDataURL(file);
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = doodleCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleDoodlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = doodleCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    undoStackRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();

    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    setHasDoodleStrokes(true);

    const brush = DOODLE_BRUSHES.find((b) => b.id === brushId) ?? DOODLE_BRUSHES[0];
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = brush.color;
    ctx.lineWidth = brush.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
    ctx.stroke();
  };

  const handleDoodlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = doodleCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handleDoodlePointerUp = () => {
    drawingRef.current = false;
  };

  const handleDoodleUndo = () => {
    const canvas = doodleCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const prev = undoStackRef.current.pop();
    if (prev) ctx.putImageData(prev, 0, 0);
  };

  const handleDoodleClear = () => {
    const canvas = doodleCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    undoStackRef.current = [];
    paintDoodleBackground(ctx, canvas.width, canvas.height);
    setHasDoodleStrokes(false);
  };

  const handlePlayDoodle = () => {
    const canvas = doodleCanvasRef.current;
    if (!canvas || analyzingRef.current) return;
    // Capture the doodle canvas directly as a PNG screenshot; check actual dims/size before skipping normalization
    const dataUrl = canvas.toDataURL('image/png');
    const fitsLimit = Math.max(canvas.width, canvas.height) <= 1568 && dataUrl.length <= 6_000_000;
    void runClaudeAnalysis(
      dataUrl,
      'Hand-drawn doodle level: cyan=platforms, green=trampolines, red=hazards, purple=portals, gold=collectibles',
      'Custom Doodle Level',
      fitsLimit,
    );
  };

  const handlePlaySampleInstant = (scene: SampleScene) => {
    stopCamera();
    onStartPlay(scene.imageDataUrl, scene.blueprint, scene.name);
  };

  const handleAnalyzeSampleWithClaude = (scene: SampleScene) => {
    void runClaudeAnalysis(scene.imageDataUrl, `Sample scene: ${scene.name} (${scene.subtitle})`, scene.name);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pb-12 pt-2">
      {/* Hero Header */}
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold text-cyan-300">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Claude Vision + Sub-Second Claude Live Voice Mutations</span>
          </div>
          <h1 className="bg-gradient-to-r from-white via-cyan-200 to-fuchsia-300 bg-clip-text text-3xl font-black tracking-tight text-transparent sm:text-4xl">
            Snap &amp; Play
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Snap your desk, upload any photo, or sketch a 5-second doodle. Claude Vision maps real objects
            into aligned 2D platformer hitboxes, and Claude Haiku mutates physics &amp; hazards live as you
            speak mid-jump.
          </p>
        </div>

        {/* Live API Status Pill */}
        {health && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              title={`Vision model: ${health.visionModel}`}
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
          </div>
        )}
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
        <div className="p-5">
          {errorMsg && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200"
            >
              <strong className="font-semibold">Scene Analysis Error: </strong>
              {errorMsg}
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
                  disabled={!cameraReady || analyzing}
                  onClick={handleSnapWebcam}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Camera className="h-4 w-4" />
                  Snap &amp; Generate Level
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
                  if (!analyzing) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (!analyzing) handleFileSelected(e.dataTransfer.files?.[0]);
                }}
                className={`relative flex min-h-[280px] flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition ${
                  analyzing
                    ? 'cursor-not-allowed border-slate-800 bg-slate-900/40 opacity-60'
                    : isDragging
                      ? 'cursor-pointer border-cyan-400 bg-cyan-500/10'
                      : 'cursor-pointer border-slate-700 bg-slate-900/50 hover:border-slate-500'
                }`}
              >
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={analyzing}
                  aria-label="Upload photo file"
                  className="hidden"
                  onChange={(e) => {
                    handleFileSelected(e.target.files?.[0]);
                    e.currentTarget.value = '';
                  }}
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
                      Desk photos, whiteboards, notebooks, bookshelves — PNG, JPG, or WebP
                    </p>
                  </div>
                )}
              </label>

              {uploadedPreview && !analyzing && (
                <div className="flex flex-wrap items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedPreview(null);
                      setErrorMsg(null);
                    }}
                    className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  >
                    Clear Photo
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void runClaudeAnalysis(uploadedPreview, 'Uploaded photo converted to 2D platformer')
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110"
                  >
                    <Sparkles className="h-4 w-4" />
                    Retry Send to Claude
                  </button>
                </div>
              )}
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
                      {b.label}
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

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">
                  Tip: Sketch a few cyan platforms, a green spring, and red spikes in 5 seconds!
                </p>
                <button
                  type="button"
                  disabled={!hasDoodleStrokes || analyzing}
                  onClick={handlePlayDoodle}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Sparkles className="h-4 w-4" />
                  Capture Doodle &amp; Send to Claude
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
              onClick={handleCancelAnalysis}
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
                    disabled={analyzing}
                    onClick={() => handleAnalyzeSampleWithClaude(scene)}
                    title="Send this sample image to /api/analyze-scene with Claude Vision"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-fuchsia-500/60 hover:text-fuchsia-200 disabled:opacity-40"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Claude
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
