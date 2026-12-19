import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  DEFAULT_GAME_FILTERS,
  type GameConcept,
  type GameFilters,
  type HealthResponse,
  type LevelBlueprint,
} from '../../shared/types';
import { ArcadePlayStage, type ArcadeGameSession } from './components/ArcadePlayStage';
import { CaptureStage } from './components/CaptureStage';
import { CompatibilityBanner } from './components/CompatibilityBanner';
import { GameConceptCard } from './components/GameConceptCard';
import { PlayStage } from './components/PlayStage';
import {
  downscaleImageForSandbox,
  fetchHealth,
  generateGameStreamApi,
  normalizeImageToDataUrl,
} from './lib/api';
import { detectBrowserSupport } from './lib/browserSupport';

interface ClassicSession {
  imageDataUrl: string;
  blueprint: LevelBlueprint;
  sceneName: string;
}

interface GenerationProgressState {
  active: boolean;
  previewDataUrl: string | null;
  concept: GameConcept | null;
  progress: number;
  statusMessage: string;
  error: string | null;
}

export function App() {
  const [appMode, setAppMode] = useState<'arcade' | 'classic'>('arcade');
  const [filters, setFilters] = useState<GameFilters>({ ...DEFAULT_GAME_FILTERS });
  const [arcadeSession, setArcadeSession] = useState<ArcadeGameSession | null>(null);
  const [classicSession, setClassicSession] = useState<ClassicSession | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [genState, setGenState] = useState<GenerationProgressState>({
    active: false,
    previewDataUrl: null,
    concept: null,
    progress: 0,
    statusMessage: '',
    error: null,
  });

  const abortRef = useRef<AbortController | null>(null);
  const browserSupport = useMemo(() => detectBrowserSupport(), []);

  useEffect(() => {
    let active = true;
    void fetchHealth()
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {
        // Non-blocking if backend is starting up
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const startArcadeGeneration = useCallback(
    async (
      rawDataUrl: string,
      activeFilters: GameFilters,
      sceneHint?: string,
      alreadySized = false,
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setGenState({
        active: true,
        previewDataUrl: rawDataUrl,
        concept: null,
        progress: 8,
        statusMessage: 'Preparing your image for Claude Game Director…',
        error: null,
      });

      try {
        let uploadImage = rawDataUrl;
        if (!alreadySized) {
          try {
            uploadImage = await normalizeImageToDataUrl(rawDataUrl, 1568, 'image/jpeg');
          } catch {
            uploadImage = rawDataUrl;
          }
        }
        const sandboxImage = await downscaleImageForSandbox(uploadImage);

        const complete = await generateGameStreamApi(
          {
            image: uploadImage,
            filters: activeFilters,
            ...(sceneHint ? { sceneHint } : {}),
          },
          (evt) => {
            if (evt.type === 'status') {
              setGenState((prev) => ({
                ...prev,
                progress: evt.progress,
                statusMessage: evt.message,
              }));
            } else if (evt.type === 'concept') {
              setGenState((prev) => ({
                ...prev,
                concept: evt.concept,
                progress: 35,
                statusMessage: `Concept locked: "${evt.concept.title}" — coding HTML5 game…`,
              }));
            } else if (evt.type === 'progress') {
              setGenState((prev) => ({
                ...prev,
                progress: evt.progress,
                statusMessage: evt.message,
              }));
            }
          },
          controller.signal,
        );

        setFilters(activeFilters);
        setArcadeSession({
          imageDataUrl: uploadImage,
          sandboxImageDataUrl: sandboxImage,
          filters: activeFilters,
          sceneHint,
          concept: complete.concept,
          html: complete.html,
          source: complete.source,
          fallbackUsed: complete.fallbackUsed,
          directorModel: complete.directorModel,
          builderModel: complete.builderModel,
          totalLatencyMs: complete.totalLatencyMs,
          templateId: complete.templateId,
        });
        setGenState({
          active: false,
          previewDataUrl: null,
          concept: null,
          progress: 100,
          statusMessage: '',
          error: null,
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        const msg = (err as Error).message || 'Failed to generate arcade game.';
        setGenState({
          active: false,
          previewDataUrl: null,
          concept: null,
          progress: 0,
          statusMessage: '',
          error: msg,
        });
      }
    },
    [],
  );

  const handleCancelGeneration = () => {
    abortRef.current?.abort();
    setGenState((prev) => ({ ...prev, active: false }));
  };

  return (
    <div className="arcade-grid-bg min-h-screen text-slate-100">
      <div className="pt-3">
        <CompatibilityBanner support={browserSupport} />
      </div>

      {/* Streaming Generation & Concept Card Stage */}
      {genState.active ? (
        <div
          data-testid="arcade-generating-stage"
          className="mx-auto flex max-w-3xl flex-col items-center gap-5 px-4 py-8"
        >
          <div className="flex w-full items-center justify-between">
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-1.5 text-xs font-semibold text-cyan-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{genState.statusMessage || 'Designing & building your arcade game…'}</span>
            </div>
            <button
              type="button"
              onClick={handleCancelGeneration}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
          </div>

          {genState.previewDataUrl && (
            <img
              src={genState.previewDataUrl}
              alt="Captured image being turned into an endless arcade game"
              className="max-h-[200px] rounded-xl border border-slate-700/80 object-contain shadow-xl"
            />
          )}

          {genState.concept ? (
            <GameConceptCard
              concept={genState.concept}
              building
              progress={genState.progress}
              statusMessage={genState.statusMessage}
            />
          ) : (
            <div className="w-full rounded-2xl border border-slate-800 bg-slate-950/80 p-6 text-center">
              <p className="text-sm font-semibold text-slate-200">
                Stage 1: Claude Game Director is studying your image…
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Identifying subjects, choosing the arcade loop, and crafting controls &amp; art direction.
              </p>
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-fuchsia-500 transition-all duration-300"
                  style={{ width: `${Math.max(10, genState.progress)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      ) : arcadeSession ? (
        <ArcadePlayStage
          session={arcadeSession}
          onBack={() => setArcadeSession(null)}
          onRegenerate={(nextFilters) =>
            void startArcadeGeneration(
              arcadeSession.imageDataUrl,
              nextFilters,
              arcadeSession.sceneHint,
              true,
            )
          }
        />
      ) : classicSession ? (
        <PlayStage
          imageDataUrl={classicSession.imageDataUrl}
          blueprint={classicSession.blueprint}
          sceneName={classicSession.sceneName}
          onBack={() => setClassicSession(null)}
        />
      ) : (
        <CaptureStage
          health={health}
          appMode={appMode}
          onModeChange={(nextMode) => {
            setAppMode(nextMode);
            setGenState((prev) => ({ ...prev, error: null }));
          }}
          filters={filters}
          onFiltersChange={setFilters}
          arcadeGenerating={genState.active}
          arcadeError={genState.error}
          onGenerateArcadeGame={(rawDataUrl, sceneHint, alreadySized) =>
            void startArcadeGeneration(rawDataUrl, filters, sceneHint, alreadySized)
          }
          onStartPlay={(imageDataUrl, blueprint, sceneName) =>
            setClassicSession({
              imageDataUrl,
              blueprint,
              sceneName: sceneName || blueprint.themeName,
            })
          }
        />
      )}
    </div>
  );
}

export default App;
