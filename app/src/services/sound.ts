import type { EngineSoundEvent } from '../core/types';

export class SoundPlayer {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureWebAudio(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType = 'sine',
    volume = 0.11,
    delaySec = 0
  ): void {
    const ctx = this.ensureWebAudio();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  play(event: EngineSoundEvent): void {
    if (this.muted) return;
    switch (event) {
      case 'jump':
        this.tone(240, 520, 0.12, 'triangle', 0.11);
        break;
      case 'land':
        this.tone(140, 75, 0.06, 'sine', 0.07);
        break;
      case 'bounce':
        this.tone(210, 780, 0.18, 'triangle', 0.13);
        break;
      case 'collect':
        this.tone(587, 880, 0.08, 'sine', 0.1, 0);
        this.tone(880, 1175, 0.12, 'sine', 0.1, 0.07);
        break;
      case 'portal':
        this.tone(320, 960, 0.15, 'sine', 0.1, 0);
        this.tone(640, 260, 0.15, 'triangle', 0.08, 0.06);
        break;
      case 'hurt':
        this.tone(220, 85, 0.2, 'sawtooth', 0.1);
        break;
      case 'stomp':
        this.tone(360, 160, 0.08, 'square', 0.08, 0);
        this.tone(420, 680, 0.1, 'triangle', 0.09, 0.05);
        break;
      case 'mutate':
        this.tone(440, 660, 0.09, 'triangle', 0.09, 0);
        this.tone(660, 990, 0.12, 'sine', 0.09, 0.06);
        break;
      case 'win':
        this.tone(523.25, 523.25, 0.1, 'triangle', 0.12, 0);
        this.tone(659.25, 659.25, 0.1, 'triangle', 0.12, 0.09);
        this.tone(783.99, 783.99, 0.12, 'triangle', 0.12, 0.18);
        this.tone(1046.5, 1046.5, 0.24, 'triangle', 0.14, 0.28);
        break;
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
