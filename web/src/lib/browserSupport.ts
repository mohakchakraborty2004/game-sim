export interface BrowserSupportInfo {
  isSecureOrigin: boolean;
  hasSpeechRecognition: boolean;
  hasMediaDevices: boolean;
  isChromium: boolean;
  warnings: string[];
}

export interface SpeechRecognitionConstructor {
  new (): BrowserSpeechRecognition;
}

export interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      length: number;
      [altIndex: number]: {
        transcript: string;
        confidence: number;
      };
    };
  };
}

export interface BrowserSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

export interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
}

export function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function detectBrowserSupport(): BrowserSupportInfo {
  if (typeof window === 'undefined') {
    return {
      isSecureOrigin: true,
      hasSpeechRecognition: false,
      hasMediaDevices: false,
      isChromium: true,
      warnings: [],
    };
  }

  const host = window.location.hostname;
  const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  const isSecureOrigin = Boolean(window.isSecureContext || isLocalhost);
  const hasSpeechRecognition = Boolean(getSpeechRecognitionConstructor());
  const hasMediaDevices = Boolean(navigator.mediaDevices?.getUserMedia);
  const ua = navigator.userAgent || '';
  const isChromium = /Chrome|Chromium|Edg|Arc|Brave/i.test(ua) && !/Firefox/i.test(ua);

  const warnings: string[] = [];
  if (!isSecureOrigin) {
    warnings.push(
      'Open Snap & Play on http://localhost or https:// (not a bare LAN IP over HTTP) to enable live microphone & webcam access.',
    );
  }
  if (!hasSpeechRecognition) {
    warnings.push(
      'Web Speech API is unavailable in this browser. Use Chrome, Edge, or Arc for hands-free voice mutations — Upload, Doodle, and text/chip commands still work!',
    );
  }

  return {
    isSecureOrigin,
    hasSpeechRecognition,
    hasMediaDevices,
    isChromium,
    warnings,
  };
}
