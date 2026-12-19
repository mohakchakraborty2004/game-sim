import { Mic, MicOff, Radio, Sparkles } from 'lucide-react';
import type { MicFlashState, VoiceMode } from '../hooks/useVoiceMutator';

interface LiveMicPillProps {
  mode: VoiceMode;
  onModeChange: (mode: VoiceMode) => void;
  isSupported: boolean;
  isListening: boolean;
  isPttHeld: boolean;
  interimTranscript: string;
  audioLevels: number[];
  flashState: MicFlashState;
  micError: string | null;
}

export function LiveMicPill({
  mode,
  onModeChange,
  isSupported,
  isListening,
  isPttHeld,
  interimTranscript,
  audioLevels,
  flashState,
  micError,
}: LiveMicPillProps) {
  const ringStyle =
    flashState === 'applied'
      ? 'border-fuchsia-400 shadow-[0_0_28px_rgba(232,121,249,0.65)] bg-slate-950/92'
      : flashState === 'mutating'
        ? 'border-cyan-400 shadow-[0_0_24px_rgba(34,211,238,0.5)] bg-slate-950/90'
        : flashState === 'ignored'
          ? 'border-slate-600/80 bg-slate-950/82'
          : isListening
            ? 'border-cyan-500/50 shadow-[0_0_20px_rgba(6,182,212,0.22)] bg-slate-950/86'
            : 'border-slate-700/70 bg-slate-950/84';

  const activeBarColor =
    flashState === 'applied'
      ? 'bg-fuchsia-400'
      : flashState === 'mutating'
        ? 'bg-cyan-300'
        : isListening
          ? 'bg-cyan-400'
          : 'bg-slate-600';

  const statusText = (() => {
    if (micError) return micError;
    if (flashState === 'mutating' && interimTranscript) return `Mutating: "${interimTranscript}"`;
    if (flashState === 'applied' && interimTranscript) return `Applied: "${interimTranscript}"`;
    if (flashState === 'ignored' && interimTranscript) return `Ignored filler: "${interimTranscript}"`;
    if (interimTranscript) return `"${interimTranscript}"`;
    if (mode === 'mute') return 'Mic muted — use text bar or preset chips below';
    if (mode === 'ptt') return isPttHeld ? 'Listening… speak a rule!' : 'Hold V to speak a live rule';
    if (isListening) return 'Hands-free Live Mic — say "zero gravity!" or "floor is lava!"';
    return 'Starting live voice mic…';
  })();

  const handleModeClick = (next: VoiceMode, e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur(); // Never steal keyboard focus from the game canvas
    onModeChange(next);
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
      <div
        data-testid="live-mic-pill"
        data-flash={flashState}
        className={`pointer-events-auto flex max-w-[96%] flex-wrap items-center gap-2.5 rounded-full border px-3.5 py-2 backdrop-blur-xl transition-all duration-200 ${ringStyle}`}
      >
        {/* Status Icon + Animated AnalyserNode Waveform */}
        <div className="flex items-center gap-2">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full ${
              flashState === 'applied'
                ? 'bg-fuchsia-500/25 text-fuchsia-300'
                : isListening
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'bg-slate-800 text-slate-400'
            }`}
          >
            {flashState === 'applied' ? (
              <Sparkles className="h-3.5 w-3.5" />
            ) : mode === 'mute' ? (
              <MicOff className="h-3.5 w-3.5" />
            ) : mode === 'live' ? (
              <Radio className={`h-3.5 w-3.5 ${isListening ? 'animate-pulse' : ''}`} />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </span>

          <div className="flex h-5 items-center gap-0.5" aria-hidden="true">
            {audioLevels.map((lvl, idx) => (
              <span
                key={idx}
                className={`w-0.5 rounded-full transition-all duration-75 ${activeBarColor}`}
                style={{
                  height: `${Math.round(4 + (mode === 'mute' ? 0.1 : lvl) * 16)}px`,
                }}
              />
            ))}
          </div>
        </div>

        {/* Real-time Interim Transcript */}
        <div className="max-w-[260px] truncate text-xs font-medium text-slate-100 sm:max-w-[340px]">
          <span className="mr-1 opacity-75">🎙️</span>
          <span
            data-testid="live-transcript"
            className={
              flashState === 'applied'
                ? 'text-fuchsia-200'
                : flashState === 'ignored'
                  ? 'text-slate-400 italic'
                  : 'text-slate-100'
            }
          >
            {statusText}
          </span>
        </div>

        {/* Compact 3-Mode Selector: Live | Hold V | Mute */}
        <div className="ml-auto flex items-center rounded-full border border-slate-700/80 bg-slate-900/90 p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            disabled={!isSupported}
            onClick={(e) => handleModeClick('live', e)}
            title="Always-on continuous voice recognition"
            className={`rounded-full px-2.5 py-1 transition ${
              mode === 'live'
                ? 'bg-cyan-500 text-slate-950 shadow-sm'
                : 'text-slate-400 hover:text-slate-100 disabled:opacity-40'
            }`}
          >
            Live
          </button>
          <button
            type="button"
            disabled={!isSupported}
            onClick={(e) => handleModeClick('ptt', e)}
            title="Push-to-Talk: Hold V while speaking"
            className={`rounded-full px-2.5 py-1 transition ${
              mode === 'ptt'
                ? 'bg-violet-500 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100 disabled:opacity-40'
            }`}
          >
            Hold V
          </button>
          <button
            type="button"
            onClick={(e) => handleModeClick('mute', e)}
            title="Mute microphone"
            className={`rounded-full px-2.5 py-1 transition ${
              mode === 'mute'
                ? 'bg-slate-700 text-white'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Mute
          </button>
        </div>
      </div>
    </div>
  );
}
