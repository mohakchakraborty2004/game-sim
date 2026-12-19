export function normalizeTranscript(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countTranscriptWords(text: string): number {
  const norm = normalizeTranscript(text);
  return norm ? norm.split(' ').length : 0;
}

export interface VoiceCoordinatorOptions {
  debounceMs?: number;
  dedupeWindowMs?: number;
  now?: () => number;
  onDispatch: (phrase: string) => void;
}

/**
 * Platform-independent speech transcript coordinator:
 * - Fires immediately on `isFinal`
 * - Fires after `debounceMs` (~550ms) when a stable interim phrase has >= 2 words
 * - Deduplicates phrases within `dedupeWindowMs` so interim-fired phrases don't double-fire on `isFinal`
 */
export class VoiceTranscriptCoordinator {
  private readonly debounceMs: number;
  private readonly dedupeWindowMs: number;
  private readonly now: () => number;
  private readonly onDispatch: (phrase: string) => void;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDispatched = { norm: '', at: 0 };

  constructor(options: VoiceCoordinatorOptions) {
    this.debounceMs = options.debounceMs ?? 550;
    this.dedupeWindowMs = options.dedupeWindowMs ?? 4500;
    this.now = options.now ?? (() => Date.now());
    this.onDispatch = options.onDispatch;
  }

  handleResult(transcript: string, isFinal: boolean): void {
    const trimmed = transcript.trim();
    this.clearDebounce();

    if (!trimmed) return;

    if (isFinal) {
      this.tryDispatch(trimmed);
      return;
    }

    if (countTranscriptWords(trimmed) >= 2) {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        this.tryDispatch(trimmed);
      }, this.debounceMs);
    }
  }

  private tryDispatch(rawPhrase: string): void {
    const norm = normalizeTranscript(rawPhrase);
    if (!norm) return;

    const ts = this.now();
    const hasPrev = this.lastDispatched.norm.length > 0;
    const withinWindow = hasPrev && ts - this.lastDispatched.at < this.dedupeWindowMs;
    // Suppress exact duplicates or shorter prefixes of what already fired,
    // but allow longer extended superset phrases (e.g. interim "make the ball bigger"
    // followed by final "make the ball bigger and red") to dispatch.
    if (
      withinWindow &&
      (this.lastDispatched.norm === norm || this.lastDispatched.norm.startsWith(norm))
    ) {
      return;
    }

    this.lastDispatched = { norm, at: ts };
    this.onDispatch(rawPhrase);
  }

  clearDebounce(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  reset(): void {
    this.clearDebounce();
    this.lastDispatched = { norm: '', at: 0 };
  }
}
