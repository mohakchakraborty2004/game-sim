import { RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import {
  DEFAULT_GAME_FILTERS,
  type CameraViewFilter,
  type ColorGradingFilter,
  type DifficultyFilter,
  type GameFilters,
  type GenreFilter,
  type GraphicsStyleFilter,
  type VibeLevelFilter,
} from '../../../shared/types';

interface FilterOption<T extends string> {
  value: T;
  label: string;
}

export const GENRE_OPTIONS: FilterOption<GenreFilter>[] = [
  { value: 'auto', label: 'Auto (AI decides)' },
  { value: 'endless_runner', label: 'Endless Runner (Subway Surfers lanes)' },
  { value: 'lane_racer', label: 'Lane Racer' },
  { value: 'one_tap_flyer', label: 'One-Tap Flyer (Flappy)' },
  { value: 'vertical_jumper', label: 'Vertical Jumper (Doodle Jump)' },
  { value: 'shoot_em_up', label: "Shoot-'em-up" },
  { value: 'dodge_survive', label: 'Dodge & Survive' },
  { value: 'catch_collect', label: 'Catch & Collect' },
  { value: 'rhythm_dash', label: 'Rhythm Dash (Geometry Dash)' },
];

export const CAMERA_OPTIONS: FilterOption<CameraViewFilter>[] = [
  { value: 'auto', label: 'Auto (AI decides)' },
  { value: 'side_scroller', label: 'Side-scroller' },
  { value: 'top_down', label: 'Top-down' },
  { value: 'pseudo_3d_lanes', label: 'Pseudo-3D lanes (behind player)' },
  { value: 'vertical_scroller', label: 'Vertical scroller' },
];

export const GRAPHICS_OPTIONS: FilterOption<GraphicsStyleFilter>[] = [
  { value: 'auto', label: 'Auto (AI decides)' },
  { value: 'pixel_art_8bit', label: 'Pixel Art 8-bit' },
  { value: 'neon_vector', label: 'Neon Vector' },
  { value: 'your_doodle', label: 'Your Doodle (sprites cut from image)' },
  { value: 'flat_minimal', label: 'Flat Minimal' },
  { value: 'retro_crt_arcade', label: 'Retro CRT Arcade' },
  { value: 'paper_cutout', label: 'Paper Cut-out' },
];

export const COLOR_GRADING_OPTIONS: FilterOption<ColorGradingFilter>[] = [
  { value: 'auto', label: 'Auto (sampled from image)' },
  { value: 'synthwave', label: 'Synthwave' },
  { value: 'game_boy_green', label: 'Game Boy Green' },
  { value: 'pastel_dream', label: 'Pastel Dream' },
  { value: 'noir_mono', label: 'Noir Mono' },
  { value: 'vaporwave_acid', label: 'Vaporwave Acid' },
  { value: 'high_contrast_comic', label: 'High-Contrast Comic' },
];

export const VIBE_OPTIONS: FilterOption<VibeLevelFilter>[] = [
  { value: 'auto', label: 'Auto (AI decides)' },
  { value: 'chill_coherent', label: 'Chill & Coherent' },
  { value: 'silly', label: 'Silly' },
  { value: 'unhinged', label: 'Unhinged' },
  { value: 'full_brainrot', label: 'Full Brainrot (max chaos)' },
];

export const DIFFICULTY_OPTIONS: FilterOption<DifficultyFilter>[] = [
  { value: 'auto', label: 'Auto (AI decides)' },
  { value: 'zen', label: 'Zen (slow ramp, 3 lives)' },
  { value: 'normal', label: 'Normal' },
  { value: 'sweaty', label: 'Sweaty' },
  { value: 'speedrun_ramp', label: 'Speedrun Ramp (fast climb)' },
];

interface FilterPanelProps {
  filters: GameFilters;
  onChange: (next: GameFilters) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function FilterPanel({ filters, onChange, disabled, compact }: FilterPanelProps) {
  const activeCount = Object.values(filters).filter((v) => v !== 'auto').length;

  const updateField = <K extends keyof GameFilters>(key: K, value: GameFilters[K]) => {
    onChange({ ...filters, [key]: value });
  };

  return (
    <div
      data-testid="filter-panel"
      className={`rounded-xl border border-slate-800/90 bg-slate-900/65 ${compact ? 'p-3.5' : 'p-4'}`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Director Filters
          </h3>
          <span className="rounded-full border border-slate-700 bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-slate-400">
            {activeCount === 0 ? 'All Auto' : `${activeCount} custom`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange({
                ...DEFAULT_GAME_FILTERS,
                graphicsStyle: 'your_doodle',
                vibe: 'silly',
              })
            }
            className="rounded-md border border-slate-700/80 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-40"
          >
            Your Doodle
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange({
                ...DEFAULT_GAME_FILTERS,
                graphicsStyle: 'retro_crt_arcade',
                colorGrading: 'synthwave',
                difficulty: 'speedrun_ramp',
              })
            }
            className="rounded-md border border-slate-700/80 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-fuchsia-500/50 hover:text-fuchsia-200 disabled:opacity-40"
          >
            Synthwave Turbo
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange({
                ...DEFAULT_GAME_FILTERS,
                colorGrading: 'vaporwave_acid',
                vibe: 'full_brainrot',
                difficulty: 'sweaty',
              })
            }
            className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-40"
          >
            <Sparkles className="h-3 w-3" />
            Full Brainrot
          </button>

          {activeCount > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange({ ...DEFAULT_GAME_FILTERS })}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-400">
          <span>Genre</span>
          <select
            aria-label="Genre filter"
            disabled={disabled}
            value={filters.genre}
            onChange={(e) => updateField('genre', e.target.value as GenreFilter)}
            className="rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 outline-none focus:border-cyan-400 disabled:opacity-50"
          >
            {GENRE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-400">
          <span>Camera / View</span>
          <select
            aria-label="Camera view filter"
            disabled={disabled}
            value={filters.cameraView}
            onChange={(e) => updateField('cameraView', e.target.value as CameraViewFilter)}
            className="rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 outline-none focus:border-cyan-400 disabled:opacity-50"
          >
            {CAMERA_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-400">
          <span>Graphics Style</span>
          <select
            aria-label="Graphics style filter"
            disabled={disabled}
            value={filters.graphicsStyle}
            onChange={(e) => updateField('graphicsStyle', e.target.value as GraphicsStyleFilter)}
            className="rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 outline-none focus:border-cyan-400 disabled:opacity-50"
          >
            {GRAPHICS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-400">
          <span>Color Grading</span>
          <select
            aria-label="Color grading filter"
            disabled={disabled}
            value={filters.colorGrading}
            onChange={(e) => updateField('colorGrading', e.target.value as ColorGradingFilter)}
            className="rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 outline-none focus:border-cyan-400 disabled:opacity-50"
          >
            {COLOR_GRADING_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-400">
          <span>Vibe / Brainrot Level</span>
          <select
            aria-label="Vibe level filter"
            disabled={disabled}
            value={filters.vibe}
            onChange={(e) => updateField('vibe', e.target.value as VibeLevelFilter)}
            className="rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 outline-none focus:border-cyan-400 disabled:opacity-50"
          >
            {VIBE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1 text-[11px] font-semibold text-slate-400">
          <span>Difficulty &amp; Pace</span>
          <select
            aria-label="Difficulty filter"
            disabled={disabled}
            value={filters.difficulty}
            onChange={(e) => updateField('difficulty', e.target.value as DifficultyFilter)}
            className="rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-100 outline-none focus:border-cyan-400 disabled:opacity-50"
          >
            {DIFFICULTY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
