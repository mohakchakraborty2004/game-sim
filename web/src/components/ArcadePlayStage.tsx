import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Wrench,
} from 'lucide-react';
import type {
  GameConcept,
  GameFilters,
  SnapHostMessage,
} from '../../../shared/types';
import { prepareSandboxedGameHtml } from '../../../shared/guardrails';
import { repairGameApi } from '../lib/api';
import { FilterPanel } from './FilterPanel';
import { GameConceptCard } from './GameConceptCard';

export interface ArcadeGameSession {
  imageDataUrl: string;
  sandboxImageDataUrl: string;
  filters: GameFilters;
  sceneHint?: string;
  concept: GameConcept;
  html: string;
  source: 'claude' | 'template' | 'mock';
  fallbackUsed: boolean;
  directorModel: string;
  builderModel: string;
  totalLatencyMs: number;
  templateId?: string;
}

interface ArcadePlayStageProps {
  session: ArcadeGameSession;
  onBack: () => void;
  onRegenerate: (nextFilters: GameFilters) => void;
  regenerating?: boolean;
  readyTimeoutMs?: number;
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'snap-and-play-game';
}

export function ArcadePlayStage({
  session,
  onBack,
  onRegenerate,
  regenerating = false,
  readyTimeoutMs = 8000,
}: ArcadePlayStageProps) {
  const [rawHtml, setRawHtml] = useState(session.html);
  const [source, setSource] = useState(session.source);
  const [fallbackUsed, setFallbackUsed] = useState(session.fallbackUsed);
  const [iframeReady, setIframeReady] = useState(false);
  const [score, setScore] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [repairState, setRepairState] = useState<'idle' | 'repairing' | 'repaired' | 'template'>('idle');
  const [statusNotice, setStatusNotice] = useState<string | null>(
    session.fallbackUsed ? 'Loaded built-in arcade template for instant play.' : null,
  );
  const [showRemix, setShowRemix] = useState(false);
  const [remixFilters, setRemixFilters] = useState<GameFilters>(session.filters);
  const [showConcept, setShowConcept] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [attemptVersion, setAttemptVersion] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const prevSessionRef = useRef<ArcadeGameSession>(session);
  const repairAttemptedRef = useRef(false);
  const fallbackRequestedRef = useRef(false);
  const repairInFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  // Sync only when a newly generated session arrives (avoid double-mounting iframe on initial mount)
  useEffect(() => {
    if (prevSessionRef.current === session) return;
    prevSessionRef.current = session;
    setRawHtml(session.html);
    setSource(session.source);
    setFallbackUsed(session.fallbackUsed);
    setRemixFilters(session.filters);
    setIframeReady(false);
    setScore(0);
    setBestScore(0);
    setRepairState('idle');
    setStatusNotice(
      session.fallbackUsed ? 'Loaded built-in arcade template for instant play.' : null,
    );
    repairAttemptedRef.current = false;
    fallbackRequestedRef.current = false;
    repairInFlightRef.current = false;
    setAttemptVersion((v) => v + 1);
  }, [session]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const focusGameIframe = useCallback(() => {
    try {
      iframeRef.current?.focus();
    } catch {
      // Ignore focus errors in non-interactive environments
    }
  }, []);

  // Sanitize & inject strict CSP + window.SNAP_IMAGE before srcdoc renders
  const preparedResult = useMemo(() => {
    try {
      const preparedHtml = prepareSandboxedGameHtml(rawHtml, session.sandboxImageDataUrl);
      return { ok: true as const, html: preparedHtml };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Generated HTML failed sandbox safety checks.',
      };
    }
  }, [rawHtml, session.sandboxImageDataUrl]);

  const triggerRepairOrFallback = useCallback(
    async (errorReason: string) => {
      if (repairInFlightRef.current) return;

      // Already tried repair AND already fell back -> stop looping
      if (repairAttemptedRef.current && fallbackRequestedRef.current) {
        setStatusNotice(`Game reported an issue: ${errorReason}`);
        return;
      }

      const useTemplateDirectly = repairAttemptedRef.current;
      repairInFlightRef.current = true;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (!useTemplateDirectly) {
        repairAttemptedRef.current = true;
        setRepairState('repairing');
        setStatusNotice(`Detected issue (${errorReason.slice(0, 90)}). Running 1 automatic repair pass…`);
      } else {
        fallbackRequestedRef.current = true;
        setRepairState('repairing');
        setStatusNotice('Repair still did not boot cleanly — switching to built-in arcade template…');
      }

      try {
        const repaired = await repairGameApi(
          {
            html: rawHtml,
            error: errorReason,
            concept: session.concept,
            filters: session.filters,
            forceTemplate: useTemplateDirectly,
          },
          controller.signal,
        );
        setRawHtml(repaired.html);
        setSource(repaired.source);
        setFallbackUsed(repaired.fallbackUsed);
        setIframeReady(false);
        setAttemptVersion((v) => v + 1);

        if (repaired.fallbackUsed) {
          fallbackRequestedRef.current = true;
          setRepairState('template');
          setStatusNotice('Switched to built-in arcade template so you can play immediately.');
        } else {
          setRepairState('repaired');
          setStatusNotice('Auto-repair succeeded! Relaunching game…');
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setStatusNotice('Auto-repair failed. Click Regenerate to build a fresh game.');
        setRepairState('idle');
      } finally {
        repairInFlightRef.current = false;
      }
    },
    [rawHtml, session.concept, session.filters],
  );

  // If client-side sanitize/inject rejected the HTML, immediately trigger repair/fallback
  useEffect(() => {
    if (!preparedResult.ok) {
      void triggerRepairOrFallback(preparedResult.error);
    }
  }, [preparedResult, triggerRepairOrFallback]);

  // 8-second snap:ready watchdog timer
  useEffect(() => {
    if (!preparedResult.ok || iframeReady) return;
    const timer = window.setTimeout(() => {
      if (!iframeReady) {
        void triggerRepairOrFallback(
          `Game timed out: snap:ready was not received within ${Math.round(readyTimeoutMs / 1000)} seconds.`,
        );
      }
    }, readyTimeoutMs);
    return () => window.clearTimeout(timer);
  }, [attemptVersion, iframeReady, preparedResult.ok, readyTimeoutMs, triggerRepairOrFallback]);

  // Listen for host protocol messages from the sandboxed iframe
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWindow = iframeRef.current?.contentWindow;
      if (iframeWindow && event.source && event.source !== iframeWindow) {
        return;
      }
      const data = event.data as Partial<SnapHostMessage> | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

      if (data.type === 'snap:ready') {
        setIframeReady(true);
        if (repairState === 'repaired') {
          setStatusNotice('Auto-repaired and ready!');
        } else if (!fallbackUsed) {
          setStatusNotice(null);
        }
        focusGameIframe();
      } else if (data.type === 'snap:score') {
        const nextScore = Number(data.score);
        const nextBest = Number(data.best);
        if (Number.isFinite(nextScore)) setScore(Math.max(0, Math.floor(nextScore)));
        if (Number.isFinite(nextBest)) setBestScore((prev) => Math.max(prev, Math.floor(nextBest)));
      } else if (data.type === 'snap:error') {
        const msg =
          typeof data.message === 'string' && data.message.trim()
            ? data.message.trim()
            : 'Runtime error inside game iframe';
        void triggerRepairOrFallback(msg);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [fallbackUsed, focusGameIframe, repairState, triggerRepairOrFallback]);

  // Track browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      const active = document.fullscreenElement === stageContainerRef.current;
      setIsFullscreen(active);
      focusGameIframe();
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [focusGameIframe]);

  const handleDownloadHtml = () => {
    if (!preparedResult.ok) return;
    const blob = new Blob([preparedResult.html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugifyTitle(session.concept.title)}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleToggleFullscreen = async () => {
    const el = stageContainerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen?.();
      } else {
        await el.requestFullscreen?.();
      }
    } catch {
      // Fullscreen may be unavailable in embedded/headless browsers
    } finally {
      focusGameIframe();
    }
  };

  const sourceBadge =
    source === 'template' || fallbackUsed
      ? 'Built-in Template'
      : source === 'mock'
        ? `${session.builderModel}`
        : `Claude (${session.builderModel})`;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-10 pt-2">
      {/* Top Action Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-800/90 bg-slate-950/85 px-4 py-3 backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            New Snap
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1
                data-testid="arcade-game-title"
                className="truncate text-base font-black text-white sm:text-lg"
              >
                {session.concept.title}
              </h1>
              <span
                data-testid="arcade-source-badge"
                className="hidden rounded-full border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[11px] font-medium text-cyan-200 sm:inline-flex"
              >
                {sourceBadge}
              </span>
            </div>
            <p className="truncate text-xs text-slate-400">{session.concept.controls.summary}</p>
          </div>
        </div>

        {/* Live Score + Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            data-testid="arcade-score-pill"
            className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 font-mono text-xs font-bold text-amber-200"
          >
            <Trophy className="h-3.5 w-3.5 text-amber-400" />
            <span>{score}</span>
            <span className="text-amber-500/70">|</span>
            <span className="text-amber-300/90">BEST {bestScore}</span>
          </div>

          <button
            type="button"
            disabled={regenerating}
            onClick={() => onRegenerate(session.filters)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-400 hover:text-cyan-200 disabled:opacity-40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
            Regenerate
          </button>

          <button
            type="button"
            disabled={regenerating}
            onClick={() => setShowRemix((s) => !s)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              showRemix
                ? 'border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-fuchsia-400 hover:text-fuchsia-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Remix
          </button>

          <button
            type="button"
            disabled={!preparedResult.ok}
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-emerald-400 hover:text-emerald-200 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Download .html
          </button>

          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {isFullscreen ? 'Exit' : 'Fullscreen'}
          </button>

          <button
            type="button"
            onClick={() => setShowConcept((s) => !s)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
              showConcept
                ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-100'
            }`}
            title="Show game concept details"
          >
            <Info className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Remix Filter Drawer */}
      {showRemix && (
        <div className="mb-3 space-y-2.5 rounded-2xl border border-fuchsia-500/35 bg-slate-950/90 p-4">
          <FilterPanel filters={remixFilters} onChange={setRemixFilters} disabled={regenerating} compact />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRemix(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={regenerating}
              onClick={() => {
                setShowRemix(false);
                onRegenerate(remixFilters);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-4 py-1.5 text-xs font-bold text-slate-950 shadow-md transition hover:brightness-110 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Remix Game
            </button>
          </div>
        </div>
      )}

      {/* Optional Concept Details Drawer */}
      {showConcept && (
        <div className="mb-3">
          <GameConceptCard concept={session.concept} compact />
        </div>
      )}

      {/* Repair / Fallback Notice */}
      {statusNotice && (
        <div
          data-testid="arcade-status-notice"
          className="mb-3 flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-950/35 px-3.5 py-2 text-xs text-amber-200"
        >
          {repairState === 'repairing' ? (
            <Wrench className="h-4 w-4 shrink-0 animate-pulse text-amber-300" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
          )}
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Sandboxed Game Iframe Container */}
      <div
        ref={stageContainerRef}
        onClick={focusGameIframe}
        className={`relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl ${
          isFullscreen ? 'h-screen w-screen rounded-none border-0' : 'aspect-video min-h-[420px] w-full'
        }`}
      >
        {preparedResult.ok && (
          <iframe
            key={`${attemptVersion}-${session.concept.title}`}
            ref={iframeRef}
            title={session.concept.title}
            data-testid="arcade-game-iframe"
            sandbox="allow-scripts"
            srcDoc={preparedResult.html}
            onLoad={focusGameIframe}
            className="h-full w-full border-0 bg-slate-950"
            allow="fullscreen"
          />
        )}

        {(!iframeReady || repairState === 'repairing') && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/70 backdrop-blur-xs">
            <Loader2 className="h-7 w-7 animate-spin text-cyan-400" />
            <p className="text-xs font-semibold text-slate-200">
              {repairState === 'repairing'
                ? 'Auto-repairing your game…'
                : 'Booting sandboxed arcade engine…'}
            </p>
          </div>
        )}
      </div>

      {/* Footer Hint */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>
          Sandboxed iframe (<code>sandbox=&quot;allow-scripts&quot;</code>, zero network access) · Click
          stage if keyboard focus leaves the game · Press <strong>P</strong> to pause,{' '}
          <strong>R</strong> to instant-restart.
        </span>
        <span>
          Generated in {(session.totalLatencyMs / 1000).toFixed(1)}s · {session.concept.genre.replace(/_/g, ' ')}
        </span>
      </div>
    </div>
  );
}
