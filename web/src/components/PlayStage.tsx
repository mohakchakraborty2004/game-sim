import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Flame,
  RotateCcw,
  Send,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_GAME_RULES,
  DEFAULT_VISUAL_FX,
  type FilterMode,
  type LevelBlueprint,
  type MutationResponse,
} from '../../../shared/types';
import type { EngineSnapshot } from '../engine/gameEngine';
import { useVoiceMutator } from '../hooks/useVoiceMutator';
import { mutateRulesApi } from '../lib/api';
import { GameCanvas, type GameCanvasHandle } from './GameCanvas';
import { LiveMicPill } from './LiveMicPill';

interface FeedEntry {
  id: string;
  phrase: string;
  ignored: boolean;
  announcerLine?: string;
  latencyMs: number;
  error?: string;
  timestamp: string;
}

interface PlayStageProps {
  imageDataUrl: string;
  blueprint: LevelBlueprint;
  sceneName: string;
  onBack: () => void;
}

const FILTER_OPTIONS: Array<{ id: FilterMode; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: 'neon_blueprint', label: 'Neon Blueprint' },
  { id: 'arcade_dim', label: 'Arcade Dim' },
];

export function PlayStage({ imageDataUrl, blueprint, sceneName, onBack }: PlayStageProps) {
  const gameRef = useRef<GameCanvasHandle | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [filterMode, setFilterMode] = useState<FilterMode>('arcade_dim');
  const [showLabels, setShowLabels] = useState(true);
  const [muted, setMuted] = useState(false);
  const [manualText, setManualText] = useState('');
  const [lastMutationLatency, setLastMutationLatency] = useState<number | null>(null);
  const [feed, setFeed] = useState<FeedEntry[]>([]);
  const [snapshot, setSnapshot] = useState<EngineSnapshot>({
    score: 0,
    totalCollectibles: blueprint.objects.filter((o) => o.gameRole === 'collectible').length,
    deaths: 0,
    won: false,
    activeEnemies: 0,
    rules: { ...DEFAULT_GAME_RULES },
    visualFX: { ...DEFAULT_VISUAL_FX },
  });

  // Pick a real scene object name for the dynamic preset chip (e.g., "Turn the Coffee Mug into a laser turret")
  const featuredObjectLabel = useMemo(() => {
    const preferred =
      blueprint.objects.find((o) => o.gameRole === 'trampoline') ??
      blueprint.objects.find((o) => o.gameRole === 'platform') ??
      blueprint.objects[0];
    return preferred?.realLabel || 'Coffee Mug';
  }, [blueprint.objects]);

  const presetChips = useMemo(
    () => [
      { label: 'Zero Gravity', phrase: 'zero gravity!' },
      { label: 'Floor is Lava', phrase: 'floor is lava!' },
      {
        label: `${featuredObjectLabel} → Laser Turret`,
        phrase: `turn the ${featuredObjectLabel} into a laser turret!`,
      },
      { label: 'Spawn Chaser', phrase: 'spawn a chaser!' },
      { label: 'Neon Rain', phrase: 'neon rain and super speed!' },
      { label: 'Matrix Mode', phrase: 'matrix mode slow motion' },
      { label: 'Reset Rules', phrase: 'reset rules' },
    ],
    [featuredObjectLabel],
  );

  const handlePhraseTrigger = useCallback(
    async (phrase: string, signal: AbortSignal): Promise<'applied' | 'ignored' | 'error'> => {
      const handle = gameRef.current;
      const rules = handle ? handle.getCurrentRules() : DEFAULT_GAME_RULES;
      const objects = handle
        ? handle.getCompactObjects()
        : blueprint.objects.map((o) => ({ id: o.id, realLabel: o.realLabel, gameRole: o.gameRole }));

      const timeStr = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      try {
        const res: MutationResponse = await mutateRulesApi({ phrase, gameRules: rules, objects }, signal);
        setLastMutationLatency(res.latencyMs);

        if (res.ignored) {
          setFeed((prev) => [
            {
              id: `${Date.now()}_${Math.random()}`,
              phrase,
              ignored: true,
              latencyMs: res.latencyMs,
              timestamp: timeStr,
            },
            ...prev.slice(0, 19),
          ]);
          return 'ignored';
        }

        const applied = handle?.applyMutation(res) ?? false;
        if (res.visualFX?.filterMode) {
          setFilterMode(res.visualFX.filterMode);
        }

        setFeed((prev) => [
          {
            id: `${Date.now()}_${Math.random()}`,
            phrase,
            ignored: !applied,
            announcerLine: res.announcerLine,
            latencyMs: res.latencyMs,
            timestamp: timeStr,
          },
          ...prev.slice(0, 19),
        ]);
        return applied ? 'applied' : 'ignored';
      } catch (err) {
        if ((err as Error).name === 'AbortError') return 'error';
        setFeed((prev) => [
          {
            id: `${Date.now()}_${Math.random()}`,
            phrase,
            ignored: false,
            error: (err as Error).message || 'Mutation request failed',
            latencyMs: 0,
            timestamp: timeStr,
          },
          ...prev.slice(0, 19),
        ]);
        return 'error';
      }
    },
    [blueprint.objects],
  );

  const voice = useVoiceMutator({
    enabled: true,
    onPhraseTrigger: handlePhraseTrigger,
    debounceMs: 550,
  });

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const phrase = manualText.trim();
    if (!phrase) return;
    setManualText('');
    inputRef.current?.blur(); // Keep keyboard focus on game!
    await voice.triggerManualPhrase(phrase);
  };

  const handleChipClick = (phrase: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur(); // Never steal keyboard focus from the game canvas
    void voice.triggerManualPhrase(phrase);
  };

  const surfaceCount = blueprint.surfaces?.length ?? 0;
  const subjectPrefix = blueprint.subject ? `${blueprint.subject} · ` : '';
  const surfaceSuffix = surfaceCount > 0 ? ` · ${surfaceCount} surfaces` : '';
  const visionBadgeText =
    blueprint.source === 'sample'
      ? `Sample Blueprint · ${blueprint.objects.length} objects mapped`
      : `${subjectPrefix}Claude Vision · ${(blueprint.latencyMs / 1000).toFixed(1)}s · ${blueprint.objects.length} objects mapped${surfaceSuffix}`;

  return (
    <div className="mx-auto max-w-7xl px-3 pb-10 pt-2 sm:px-5">
      {/* Top Studio HUD Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-800/90 bg-slate-950/85 px-3.5 py-2.5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/60 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Scenes
          </button>

          <div>
            <h1 className="text-sm font-extrabold tracking-tight text-white">
              {blueprint.themeName || sceneName}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                data-testid="vision-badge"
                className="inline-flex items-center gap-1 font-medium text-cyan-300"
              >
                <Sparkles className="h-3 w-3" />
                {visionBadgeText}
              </span>
              {lastMutationLatency !== null && (
                <span
                  data-testid="claude-latency-badge"
                  className="inline-flex items-center gap-1 rounded-full border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-0.5 font-bold text-fuchsia-200"
                >
                  <Zap className="h-3 w-3 text-fuchsia-400" />
                  ⚡ Claude mutated in {lastMutationLatency}ms
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right HUD Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Score & Controls */}
          <div className="mr-1 hidden items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-xs md:flex">
            <span className="font-bold text-amber-300">
              ✦ {snapshot.score}/{snapshot.totalCollectibles}
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-slate-400">WASD / Arrows + Space</span>
          </div>

          {/* Stylization Filter Selector */}
          <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px] font-semibold">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setFilterMode(opt.id);
                }}
                className={`rounded-md px-2 py-1 transition ${
                  filterMode === opt.id
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              setShowLabels((v) => !v);
            }}
            title={showLabels ? 'Hide object labels' : 'Show object labels'}
            className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            {showLabels ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              setMuted((m) => !m);
            }}
            title={muted ? 'Unmute arcade SFX' : 'Mute arcade SFX'}
            aria-label={muted ? 'Unmute arcade sound effects' : 'Mute arcade sound effects'}
            className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              gameRef.current?.resetLevel(false);
            }}
            title="Reset level & rules"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition hover:border-cyan-500/50 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Main Arena + Live Mutation Panel */}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        {/* Left: Canvas Front and Center */}
        <div className="space-y-3">
          <div className="relative">
            <GameCanvas
              ref={gameRef}
              imageDataUrl={imageDataUrl}
              blueprint={blueprint}
              filterMode={filterMode}
              showLabels={showLabels}
              muted={muted}
              onSnapshot={setSnapshot}
            />

            {/* Floating Live Mic Pill overlaid at bottom-center of canvas */}
            <LiveMicPill
              mode={voice.mode}
              onModeChange={voice.setMode}
              isSupported={voice.isSupported}
              isListening={voice.isListening}
              isPttHeld={voice.isPttHeld}
              interimTranscript={voice.interimTranscript}
              audioLevels={voice.audioLevels}
              flashState={voice.flashState}
              micError={voice.micError}
            />

            {/* Non-blocking Stage Clear Celebration Banner */}
            {snapshot.won && (
              <div className="pointer-events-none absolute inset-x-0 top-14 z-20 flex justify-center px-4">
                <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-amber-400/70 bg-slate-950/92 px-4 py-2.5 shadow-[0_0_30px_rgba(251,191,36,0.35)] backdrop-blur-md">
                  <Trophy className="h-5 w-5 text-amber-400" />
                  <div className="text-xs">
                    <p className="font-bold text-amber-200">Stage Clear! Keep mutating or replay</p>
                    <p className="text-slate-400">
                      Orbs: {snapshot.score}/{snapshot.totalCollectibles} · Falls: {snapshot.deaths}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      gameRef.current?.resetLevel(true);
                    }}
                    className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
                  >
                    Play Again
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Fallback Command Input + One-Click Preset Chips */}
          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/80 p-3 backdrop-blur-xl">
            <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder='Type a rule mutation (e.g. "zero gravity", "turn the mug into a laser turret")…'
                aria-label="Rule mutation command"
                className="flex-1 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:brightness-110"
              >
                <Send className="h-3.5 w-3.5" />
                Mutate
              </button>
            </form>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {presetChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={(e) => handleChipClick(chip.phrase, e)}
                  className="rounded-full border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-fuchsia-400/70 hover:bg-fuchsia-500/15 hover:text-fuchsia-100"
                >
                  ⚡ {chip.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Live Physics Telemetry + Scrolling Mutation Feed */}
        <aside className="flex flex-col gap-3">
          {/* Active Physics Telemetry */}
          <div className="rounded-2xl border border-slate-800/90 bg-slate-950/80 p-3.5 backdrop-blur-xl">
            <h2 className="mb-2.5 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
              <span>Live Physics</span>
              {snapshot.rules.floorIsLava && (
                <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/20 px-2 py-0.5 text-[10px] font-bold text-orange-300">
                  <Flame className="h-3 w-3" />
                  LAVA FLOOR
                </span>
              )}
            </h2>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Gravity</div>
                <div data-testid="stat-gravity" className="font-mono font-bold text-cyan-300">
                  {Math.round(snapshot.rules.gravity)}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Speed · Time</div>
                <div className="font-mono font-bold text-slate-200">
                  {Math.round(snapshot.rules.moveSpeed)} · {snapshot.rules.timeScale.toFixed(2)}x
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Air Jumps · Scale</div>
                <div className="font-mono font-bold text-slate-200">
                  {snapshot.rules.maxJumps}× · {snapshot.rules.playerScale.toFixed(1)}x
                </div>
              </div>
              <div className="rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-500">Weather · Enemies</div>
                <div data-testid="stat-enemies" className="font-mono font-bold text-fuchsia-300">
                  {snapshot.visualFX.weather} · {snapshot.activeEnemies}
                </div>
              </div>
            </div>
          </div>

          {/* Scrolling Claude Mutation Feed */}
          <div className="flex min-h-[260px] flex-1 flex-col rounded-2xl border border-slate-800/90 bg-slate-950/80 p-3.5 backdrop-blur-xl">
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Zap className="h-3.5 w-3.5 text-fuchsia-400" />
                Live Mutation Feed
              </h2>
              <span className="text-[11px] text-slate-500">{feed.length} events</span>
            </div>

            <div
              data-testid="mutation-feed"
              className="flex-1 space-y-2 overflow-y-auto pr-1"
              style={{ maxHeight: '360px' }}
            >
              {feed.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                  Speak out loud mid-jump or click a preset chip. Casual remarks like{' '}
                  <span className="italic text-slate-400">&ldquo;whoa nice&rdquo;</span> are
                  automatically filtered out!
                </div>
              ) : (
                feed.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      entry.error
                        ? 'border-rose-500/40 bg-rose-950/35 text-rose-200'
                        : entry.ignored
                          ? 'border-slate-800/80 bg-slate-900/45 text-slate-400'
                          : 'border-fuchsia-500/35 bg-fuchsia-950/25 text-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="truncate text-slate-400">&ldquo;{entry.phrase}&rdquo;</span>
                      {entry.latencyMs > 0 && (
                        <span className="shrink-0 font-mono font-bold text-fuchsia-300">
                          {entry.latencyMs}ms
                        </span>
                      )}
                    </div>
                    {entry.error ? (
                      <p className="mt-1 font-medium text-rose-300">{entry.error}</p>
                    ) : entry.ignored ? (
                      <p className="mt-0.5 text-[11px] italic text-slate-500">
                        Ignored casual filler
                      </p>
                    ) : (
                      <p className="mt-1 font-bold text-cyan-200">{entry.announcerLine}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
