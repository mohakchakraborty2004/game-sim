import { Eye, Gamepad2, Loader2, Sparkles } from 'lucide-react';
import type { GameConcept } from '../../../shared/types';

function formatEnumLabel(value: string): string {
  return value
    .split('_')
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

interface GameConceptCardProps {
  concept: GameConcept;
  building?: boolean;
  progress?: number;
  statusMessage?: string;
  compact?: boolean;
}

export function GameConceptCard({
  concept,
  building = false,
  progress = 0,
  statusMessage,
  compact = false,
}: GameConceptCardProps) {
  return (
    <div
      data-testid="game-concept-card"
      className={`w-full rounded-2xl border border-cyan-500/35 bg-slate-950/90 shadow-2xl ${
        compact ? 'p-4' : 'p-5'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-0.5 text-[11px] font-bold text-cyan-200">
              <Sparkles className="h-3 w-3" />
              {formatEnumLabel(concept.genre)}
            </span>
            <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
              {formatEnumLabel(concept.cameraView)}
            </span>
            <span className="rounded-full border border-fuchsia-500/30 bg-fuchsia-500/10 px-2.5 py-0.5 text-[11px] font-medium text-fuchsia-200">
              {formatEnumLabel(concept.artDirection.graphicsStyle)}
            </span>
            <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
              {formatEnumLabel(concept.vibe)}
            </span>
          </div>

          <h2
            data-testid="concept-title"
            className="text-xl font-black tracking-tight text-white sm:text-2xl"
          >
            {concept.title}
          </h2>
          <p className="mt-0.5 text-sm text-slate-300">{concept.tagline}</p>
        </div>

        {/* Palette Swatches */}
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-1.5">
          {concept.artDirection.palette.map((hex, idx) => (
            <span
              key={`${hex}-${idx}`}
              title={hex}
              className="h-4 w-4 rounded-sm border border-white/15"
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>
      </div>

      {/* What Claude Saw */}
      <div className="mt-3.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-300">
          <Eye className="h-3.5 w-3.5" />
          What Claude Saw
        </div>
        <div className="flex flex-wrap gap-1.5">
          {concept.detectedSubjects.map((subj, idx) => (
            <span
              key={`${subj}-${idx}`}
              className="rounded-md border border-slate-700/80 bg-slate-950/80 px-2 py-0.5 text-xs font-medium text-slate-200"
            >
              {subj}
            </span>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-400">{concept.whyThisGame}</p>
      </div>

      {/* Controls */}
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2.5 text-xs">
        <div className="inline-flex items-center gap-1.5 font-bold text-slate-200">
          <Gamepad2 className="h-4 w-4 text-fuchsia-400" />
          Controls:
        </div>
        <span className="text-slate-300">{concept.controls.keyboard}</span>
        <span className="text-slate-600">·</span>
        <span className="text-slate-400">Touch: {concept.controls.touch}</span>
      </div>

      {/* Live Stage 2 Build Progress */}
      {building && (
        <div data-testid="build-progress" className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-2 font-semibold text-cyan-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {statusMessage || 'Building playable HTML5 arcade game…'}
            </span>
            <span className="font-mono text-slate-400">{Math.min(99, Math.max(5, progress))}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-fuchsia-500 to-amber-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(8, progress))}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
