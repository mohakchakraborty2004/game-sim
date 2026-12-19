import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getSpeechRecognitionConstructor,
  type BrowserSpeechRecognition,
  type BrowserSpeechRecognitionEvent,
} from '../lib/browserSupport';

export type VoiceMode = 'live' | 'ptt' | 'mute';
export type MicFlashState = 'idle' | 'mutating' | 'applied' | 'ignored';

export interface UseVoiceMutatorOptions {
  enabled: boolean;
  onPhraseTrigger: (phrase: string, signal: AbortSignal) => Promise<'applied' | 'ignored' | 'error'>;
  debounceMs?: number;
}

export interface VoiceMutatorState {
  mode: VoiceMode;
  setMode: (mode: VoiceMode) => void;
  isSupported: boolean;
  isListening: boolean;
  isPttHeld: boolean;
  interimTranscript: string;
  micError: string | null;
  audioLevels: number[];
  flashState: MicFlashState;
  triggerManualPhrase: (phrase: string) => Promise<void>;
}

const BAR_COUNT = 10;
const IDLE_BARS = Array.from({ length: BAR_COUNT }, () => 0.14);

function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Always-on / Push-to-Talk browser speech recognition + live AnalyserNode waveform hook.
 * Guarantees clean teardown of SpeechRecognition, MediaStream tracks, AudioContext,
 * timers, rAF meter loop, and in-flight AbortControllers on unmount.
 */
export function useVoiceMutator({
  enabled,
  onPhraseTrigger,
  debounceMs = 550,
}: UseVoiceMutatorOptions): VoiceMutatorState {
  const isSupported = Boolean(getSpeechRecognitionConstructor());
  const [mode, setModeState] = useState<VoiceMode>(() => (isSupported ? 'live' : 'mute'));
  const [isListening, setIsListening] = useState(false);
  const [isPttHeld, setIsPttHeld] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const [audioLevels, setAudioLevels] = useState<number[]>(IDLE_BARS);
  const [flashState, setFlashState] = useState<MicFlashState>('idle');

  const onPhraseTriggerRef = useRef(onPhraseTrigger);
  onPhraseTriggerRef.current = onPhraseTrigger;

  const modeRef = useRef<VoiceMode>(mode);
  modeRef.current = mode;

  const pttHeldRef = useRef(false);
  const disposedRef = useRef(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const interimTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const lastDispatchedRef = useRef<{ normalized: string; at: number }>({ normalized: '', at: 0 });
  const latestInterimRef = useRef('');

  // Mic AudioContext + AnalyserNode waveform refs
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const meterRafRef = useRef<number | null>(null);

  const setFlash = useCallback((next: MicFlashState, durationMs = 1100) => {
    if (disposedRef.current) return;
    setFlashState(next);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    if (next === 'applied' || next === 'ignored') {
      flashTimerRef.current = window.setTimeout(() => {
        if (!disposedRef.current) setFlashState('idle');
      }, durationMs);
    }
  }, []);

  const dispatchPhrase = useCallback(
    async (rawPhrase: string, skipDedupe = false) => {
      const cleaned = rawPhrase.trim();
      const normalized = normalizePhrase(cleaned);
      if (!normalized || disposedRef.current) return;

      const now = Date.now();
      if (!skipDedupe) {
        const prev = lastDispatchedRef.current;
        if (
          now - prev.at < 3500 &&
          (prev.normalized === normalized ||
            (prev.normalized.length >= 6 && normalized.endsWith(prev.normalized)))
        ) {
          return;
        }
      }
      lastDispatchedRef.current = { normalized, at: now };

      // Cancel any stale in-flight request so rapid commands never race
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setFlash('mutating');
      try {
        const outcome = await onPhraseTriggerRef.current(cleaned, controller.signal);
        if (controller.signal.aborted || disposedRef.current) return;
        if (outcome === 'applied') {
          setFlash('applied', 1200);
        } else if (outcome === 'ignored') {
          setFlash('ignored', 850);
        } else {
          setFlash('idle');
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || disposedRef.current) return;
        setFlash('idle');
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [setFlash],
  );

  const stopAudioMeter = useCallback(() => {
    if (meterRafRef.current !== null) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore disconnect errors during teardown
      }
      sourceNodeRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // ignore
      }
      analyserRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    if (micAudioCtxRef.current) {
      const ctx = micAudioCtxRef.current;
      micAudioCtxRef.current = null;
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    }
    if (!disposedRef.current) {
      setAudioLevels(IDLE_BARS);
    }
  }, []);

  const startAudioMeter = useCallback(async () => {
    if (disposedRef.current || micStreamRef.current) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (disposedRef.current || modeRef.current === 'mute') {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      const audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      micStreamRef.current = stream;
      micAudioCtxRef.current = audioCtx;
      sourceNodeRef.current = source;
      analyserRef.current = analyser;

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (disposedRef.current || !analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(freqData);
        const bars: number[] = [];
        const stride = Math.max(1, Math.floor(freqData.length / BAR_COUNT));
        for (let i = 0; i < BAR_COUNT; i++) {
          const val = freqData[Math.min(freqData.length - 1, i * stride)] / 255;
          bars.push(Math.max(0.14, Math.min(1, val * 1.35)));
        }
        setAudioLevels(bars);
        meterRafRef.current = window.requestAnimationFrame(tick);
      };
      meterRafRef.current = window.requestAnimationFrame(tick);
    } catch {
      // If getUserMedia fails or is denied, speech recognition or text fallback still works cleanly
    }
  }, []);

  const stopRecognition = useCallback(() => {
    if (interimTimerRef.current !== null) {
      window.clearTimeout(interimTimerRef.current);
      interimTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
    }
    if (!disposedRef.current) {
      setIsListening(false);
    }
  }, []);

  const startRecognition = useCallback(() => {
    if (disposedRef.current) return;
    const SpeechRec = getSpeechRecognitionConstructor();
    if (!SpeechRec) return;

    stopRecognition();

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      if (disposedRef.current) return;
      setIsListening(true);
      setMicError(null);
    };

    recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
      if (disposedRef.current) return;

      let interim = '';
      let finalChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result?.[0]?.transcript || '';
        if (result.isFinal) {
          finalChunk += ` ${transcript}`;
        } else {
          interim += ` ${transcript}`;
        }
      }

      const trimmedFinal = finalChunk.trim();
      const trimmedInterim = interim.trim();

      if (trimmedFinal) {
        if (interimTimerRef.current !== null) {
          window.clearTimeout(interimTimerRef.current);
          interimTimerRef.current = null;
        }
        latestInterimRef.current = '';
        setInterimTranscript(trimmedFinal);
        void dispatchPhrase(trimmedFinal);
      } else if (trimmedInterim) {
        latestInterimRef.current = trimmedInterim;
        setInterimTranscript(trimmedInterim);

        // Fire after ~550ms silence debounce on a stable interim phrase (>= 2 words)
        if (interimTimerRef.current !== null) {
          window.clearTimeout(interimTimerRef.current);
          interimTimerRef.current = null;
        }
        if (countWords(trimmedInterim) >= 2) {
          const captured = trimmedInterim;
          interimTimerRef.current = window.setTimeout(() => {
            interimTimerRef.current = null;
            if (!disposedRef.current && latestInterimRef.current === captured) {
              void dispatchPhrase(captured);
            }
          }, debounceMs);
        }
      }
    };

    recognition.onerror = (event) => {
      if (disposedRef.current) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setMicError('Microphone permission denied — use text commands or preset chips below.');
        setModeState('mute');
        stopRecognition();
        stopAudioMeter();
      } else if (event.error === 'audio-capture') {
        setMicError('No microphone detected — text & preset mutations are ready.');
        setModeState('mute');
        stopRecognition();
        stopAudioMeter();
      }
      // 'no-speech' and 'aborted' are normal in continuous mode; onend handles clean auto-restart
    };

    recognition.onend = () => {
      if (disposedRef.current) return;
      setIsListening(false);
      const shouldKeepRunning =
        modeRef.current === 'live' || (modeRef.current === 'ptt' && pttHeldRef.current);
      if (shouldKeepRunning) {
        restartTimerRef.current = window.setTimeout(() => {
          restartTimerRef.current = null;
          if (
            !disposedRef.current &&
            (modeRef.current === 'live' || (modeRef.current === 'ptt' && pttHeldRef.current))
          ) {
            startRecognition();
          }
        }, 180);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      // Retry gently if browser was still releasing previous session
      restartTimerRef.current = window.setTimeout(() => {
        if (!disposedRef.current && modeRef.current === 'live') {
          startRecognition();
        }
      }, 350);
    }
  }, [debounceMs, dispatchPhrase, stopAudioMeter, stopRecognition]);

  // Synchronize recognition + audio meter with enabled & mode
  useEffect(() => {
    disposedRef.current = false;

    if (!enabled || mode === 'mute' || !isSupported) {
      stopRecognition();
      stopAudioMeter();
      setInterimTranscript('');
      return;
    }

    if (mode === 'live') {
      startRecognition();
      void startAudioMeter();
    } else if (mode === 'ptt') {
      stopRecognition();
      void startAudioMeter();
    }

    return () => {
      stopRecognition();
    };
  }, [enabled, isSupported, mode, startAudioMeter, startRecognition, stopAudioMeter, stopRecognition]);

  // Push-to-Talk: Hold V key (without stealing game focus or interfering with text inputs)
  useEffect(() => {
    if (!enabled || mode !== 'ptt' || !isSupported) {
      pttHeldRef.current = false;
      setIsPttHeld(false);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyV' || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (!pttHeldRef.current) {
        pttHeldRef.current = true;
        setIsPttHeld(true);
        startRecognition();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'KeyV') return;
      if (pttHeldRef.current) {
        pttHeldRef.current = false;
        setIsPttHeld(false);
        const pending = latestInterimRef.current;
        stopRecognition();
        if (pending && countWords(pending) >= 1) {
          latestInterimRef.current = '';
          void dispatchPhrase(pending);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      pttHeldRef.current = false;
      setIsPttHeld(false);
    };
  }, [dispatchPhrase, enabled, isSupported, mode, startRecognition, stopRecognition]);

  // Full cleanup on unmount
  useEffect(() => {
    return () => {
      disposedRef.current = true;
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      stopRecognition();
      stopAudioMeter();
    };
  }, [stopAudioMeter, stopRecognition]);

  const setMode = useCallback(
    (nextMode: VoiceMode) => {
      setMicError(null);
      if (nextMode !== 'mute' && !isSupported) {
        setMicError('SpeechRecognition is not supported in this browser. Use Chrome, Edge, or Arc.');
        setModeState('mute');
        return;
      }
      setModeState(nextMode);
    },
    [isSupported],
  );

  const triggerManualPhrase = useCallback(
    async (phrase: string) => {
      setInterimTranscript(phrase);
      await dispatchPhrase(phrase, true);
    },
    [dispatchPhrase],
  );

  return {
    mode,
    setMode,
    isSupported,
    isListening,
    isPttHeld,
    interimTranscript,
    micError,
    audioLevels,
    flashState,
    triggerManualPhrase,
  };
}
