import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { VoiceTranscriptCoordinator } from '../core/voiceLogic';

export type VoiceMode = 'live' | 'ptt' | 'mute';

export interface UseVoiceControllerOptions {
  enabled: boolean;
  onPhrase: (phrase: string) => void;
}

export interface UseVoiceControllerResult {
  mode: VoiceMode;
  setMode: (mode: VoiceMode) => void;
  pttHeld: boolean;
  setPttHeld: (held: boolean) => void;
  isSupported: boolean;
  unsupportedReason: string | null;
  micDenied: boolean;
  isListening: boolean;
  interimTranscript: string;
  audioLevel: number; // 0..1
}

function checkSupport(): { supported: boolean; reason: string | null } {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && !window.isSecureContext) {
    return {
      supported: false,
      reason: 'Live voice requires localhost or HTTPS in Chrome, Edge, or Arc.',
    };
  }
  try {
    const avail = ExpoSpeechRecognitionModule.isRecognitionAvailable();
    if (!avail) {
      return {
        supported: false,
        reason:
          Platform.OS === 'web'
            ? 'SpeechRecognition unavailable — use Chrome, Edge, or Arc on localhost/HTTPS, or use the command bar below.'
            : 'Speech recognition unavailable on this device (requires an Expo dev build with mic permission).',
      };
    }
    return { supported: true, reason: null };
  } catch {
    return {
      supported: false,
      reason: 'Speech recognition native module unavailable — use the command bar below.',
    };
  }
}

export function useVoiceController({
  enabled,
  onPhrase,
}: UseVoiceControllerOptions): UseVoiceControllerResult {
  const support = checkSupport();

  const [mode, setMode] = useState<VoiceMode>('live');
  const [pttHeld, setPttHeld] = useState(false);
  const [micDenied, setMicDenied] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [audioLevel, setAudioLevel] = useState(0);

  const onPhraseRef = useRef(onPhrase);
  onPhraseRef.current = onPhrase;

  const modeRef = useRef<VoiceMode>(mode);
  modeRef.current = mode;

  const pttHeldRef = useRef(pttHeld);
  pttHeldRef.current = pttHeld;

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const micDeniedRef = useRef(micDenied);
  micDeniedRef.current = micDenied;

  const isRunningRef = useRef(false);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const permissionGrantedRef = useRef(false);

  // Optional web AnalyserNode meter
  const webStreamRef = useRef<MediaStream | null>(null);
  const webAudioCtxRef = useRef<AudioContext | null>(null);
  const webMeterRafRef = useRef<number | null>(null);

  const coordinatorRef = useRef<VoiceTranscriptCoordinator | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = new VoiceTranscriptCoordinator({
      debounceMs: 550,
      dedupeWindowMs: 4500,
      onDispatch: (phrase) => {
        onPhraseRef.current(phrase);
      },
    });
  }

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopWebMeter = useCallback(() => {
    if (webMeterRafRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(webMeterRafRef.current);
      webMeterRafRef.current = null;
    }
    if (webStreamRef.current) {
      webStreamRef.current.getTracks().forEach((t) => t.stop());
      webStreamRef.current = null;
    }
    if (webAudioCtxRef.current) {
      void webAudioCtxRef.current.close().catch(() => {});
      webAudioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const startWebMeter = useCallback(async () => {
    if (Platform.OS !== 'web' || typeof navigator === 'undefined' || !navigator.mediaDevices) {
      return;
    }
    if (webStreamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!enabledRef.current || modeRef.current === 'mute') {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      webStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      webAudioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      src.connect(analyser);

      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setAudioLevel(Math.min(1, rms * 4.5));
        webMeterRafRef.current = requestAnimationFrame(tick);
      };
      webMeterRafRef.current = requestAnimationFrame(tick);
    } catch {
      // Visual audio meter is best-effort
    }
  }, []);

  const stopRecognition = useCallback(() => {
    clearRestartTimer();
    coordinatorRef.current?.clearDebounce();
    setInterimTranscript('');
    if (isRunningRef.current) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        try {
          ExpoSpeechRecognitionModule.abort();
        } catch {
          // ignore
        }
      }
    }
    isRunningRef.current = false;
    setIsListening(false);
  }, [clearRestartTimer]);

  const startRecognition = useCallback(async () => {
    if (!support.supported || !enabledRef.current || micDeniedRef.current) return;
    if (isRunningRef.current) return;

    try {
      if (!permissionGrantedRef.current) {
        const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (!perm.granted) {
          setMicDenied(true);
          micDeniedRef.current = true;
          stopWebMeter();
          return;
        }
        permissionGrantedRef.current = true;
      }

      if (
        !enabledRef.current ||
        micDeniedRef.current ||
        (modeRef.current !== 'live' && !(modeRef.current === 'ptt' && pttHeldRef.current))
      ) {
        return;
      }

      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: true,
        continuous: true,
        volumeChangeEventOptions: {
          enabled: true,
          intervalMillis: 80,
        },
      });
    } catch {
      // Ignore already-started or transient start errors
    }
  }, [stopWebMeter, support.supported]);

  useSpeechRecognitionEvent('start', () => {
    isRunningRef.current = true;
    setIsListening(true);
  });

  useSpeechRecognitionEvent('result', (event) => {
    const transcript = event.results?.[0]?.transcript ?? '';
    if (event.isFinal) {
      setInterimTranscript('');
      coordinatorRef.current?.handleResult(transcript, true);
    } else {
      setInterimTranscript(transcript.trim());
      coordinatorRef.current?.handleResult(transcript, false);
    }
  });

  useSpeechRecognitionEvent('volumechange', (event) => {
    if (typeof event.value === 'number' && Number.isFinite(event.value)) {
      // expo-speech-recognition reports roughly -2..10
      const normalized = Math.max(0, Math.min(1, (event.value + 2) / 12));
      setAudioLevel(normalized);
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      setMicDenied(true);
      micDeniedRef.current = true;
      isRunningRef.current = false;
      setIsListening(false);
      stopWebMeter();
    }
  });

  useSpeechRecognitionEvent('end', () => {
    isRunningRef.current = false;
    setIsListening(false);
    const shouldContinue =
      enabledRef.current &&
      !micDeniedRef.current &&
      (modeRef.current === 'live' || (modeRef.current === 'ptt' && pttHeldRef.current));

    if (shouldContinue) {
      clearRestartTimer();
      restartTimerRef.current = setTimeout(() => {
        restartTimerRef.current = null;
        void startRecognition();
      }, 250);
    }
  });

  // React to mode / enabled / pttHeld
  useEffect(() => {
    if (!enabled || !support.supported || micDenied) {
      stopRecognition();
      stopWebMeter();
      return;
    }

    if (mode === 'live') {
      void startWebMeter();
      void startRecognition();
    } else if (mode === 'ptt') {
      if (pttHeld) {
        void startWebMeter();
        void startRecognition();
      } else {
        stopRecognition();
        stopWebMeter();
      }
    } else {
      stopRecognition();
      stopWebMeter();
    }
  }, [
    enabled,
    support.supported,
    micDenied,
    mode,
    pttHeld,
    startRecognition,
    startWebMeter,
    stopRecognition,
    stopWebMeter,
  ]);

  // Web keyboard Push-to-Talk shortcut (hold V)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !enabled || mode !== 'ptt') {
      return;
    }

    const isTextInput = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyV' && !e.repeat && !isTextInput(e.target)) {
        setPttHeld(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyV') setPttHeld(false);
    };
    const onBlur = () => setPttHeld(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [enabled, mode]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      clearRestartTimer();
      coordinatorRef.current?.reset();
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        // ignore
      }
      isRunningRef.current = false;
      stopWebMeter();
    };
  }, [clearRestartTimer, stopWebMeter]);

  return {
    mode,
    setMode,
    pttHeld,
    setPttHeld,
    isSupported: support.supported,
    unsupportedReason: support.reason,
    micDenied,
    isListening,
    interimTranscript,
    audioLevel,
  };
}
