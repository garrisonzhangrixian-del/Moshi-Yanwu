import type { SimEvent } from './game/types';

export type SfxName =
  | 'uiClick'
  | 'roundIntro'
  | 'roundStart'
  | 'roundEnd'
  | 'matchEnd'
  | 'swing'
  | 'hit'
  | 'push'
  | 'block'
  | 'guardBreak'
  | 'dodge'
  | 'noStamina'
  | 'knifeStick'
  | 'pullStart'
  | 'pull'
  | 'hpLoss'
  | 'throw'
  | 'land'
  | 'pickup'
  | 'shieldMode'
  | 'shieldBounce'
  | 'shieldCatch'
  | 'ropeDeploy'
  | 'ropeRetract'
  | 'ropeTick'
  | 'death';

export interface SfxOptions {
  heavy?: boolean;
  variant?: string;
  volume?: number;
}

export interface SfxRequest extends SfxOptions {
  name: SfxName;
}

/** Pure mapping from simulation events to synthesizer requests. */
export function requestForSimEvent(e: SimEvent): SfxRequest | null {
  switch (e.type) {
    case 'swing':
      return { name: 'swing', variant: typeof e.kind === 'string' ? e.kind : undefined };
    case 'hit':
      if (e.kind === 'rope_tick') return { name: 'ropeTick' };
      if (e.weapon === 'none') return { name: 'push' };
      return {
        name: 'hit',
        heavy: e.heavy === true,
        variant: typeof e.kind === 'string' ? e.kind : undefined,
      };
    case 'block':
      return { name: 'block' };
    case 'guardBreak':
    case 'blockRecoil':
      return { name: 'guardBreak' };
    case 'dodge':
      return { name: 'dodge' };
    case 'noStamina':
      return { name: 'noStamina' };
    case 'knifeStick':
      return { name: 'knifeStick' };
    case 'pullStart':
      return { name: 'pullStart' };
    case 'pull':
      return { name: 'pull' };
    case 'hpLoss':
      return { name: 'hpLoss', variant: typeof e.cause === 'string' ? e.cause : undefined };
    case 'throw':
      return { name: 'throw', variant: typeof e.mode === 'string' ? e.mode : undefined };
    case 'land':
      return { name: 'land', variant: typeof e.reason === 'string' ? e.reason : undefined };
    case 'pickup':
      return { name: 'pickup' };
    case 'shieldMode':
      return { name: 'shieldMode', variant: typeof e.mode === 'string' ? e.mode : undefined };
    case 'shieldBounce':
      return { name: 'shieldBounce' };
    case 'shieldCatch':
      return { name: 'shieldCatch' };
    case 'ropeDeploy':
      return { name: 'ropeDeploy' };
    case 'ropeRetract':
      return { name: 'ropeRetract' };
    case 'death':
      return { name: 'death' };
    case 'roundIntro':
      return { name: 'roundIntro' };
    case 'roundStart':
      return { name: 'roundStart' };
    case 'roundEnd':
      return { name: 'roundEnd' };
    case 'matchEnd':
      return { name: 'matchEnd' };
    default:
      return null;
  }
}

const MASTER_VOLUME = 0.4;
const MIN_GAIN = 0.0001;

function clampFreq(value: number): number {
  return Math.max(20, value);
}

/**
 * Procedural WebAudio SFX. No audio files are loaded; every sound is a short
 * combination of filtered noise and oscillator envelopes.
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private _enabled = true;

  get enabled(): boolean {
    return this._enabled;
  }

  get contextReady(): boolean {
    return this.ctx !== null && this.master !== null;
  }

  get contextState(): string {
    return this.ctx?.state ?? 'none';
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        const ctx = new Ctor();
        const master = ctx.createGain();
        master.gain.value = this._enabled ? MASTER_VOLUME : 0;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -16;
        compressor.knee.value = 18;
        compressor.ratio.value = 5;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.18;

        master.connect(compressor);
        compressor.connect(ctx.destination);

        this.ctx = ctx;
        this.master = master;
        this.compressor = compressor;
        this.noiseBuffer = this.createNoiseBuffer(ctx);
      } catch {
        this.ctx = null;
        this.master = null;
        this.compressor = null;
        this.noiseBuffer = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  setEnabled(enabled: boolean): void {
    this._enabled = enabled;
    if (this.ctx && this.master) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.setTargetAtTime(enabled ? MASTER_VOLUME : 0, this.ctx.currentTime, 0.025);
    }
  }

  toggle(): boolean {
    this.setEnabled(!this._enabled);
    if (this._enabled) this.unlock();
    return this._enabled;
  }

  playSimEvent(e: SimEvent): void {
    const request = requestForSimEvent(e);
    if (request) this.play(request.name, request);
  }

  play(name: SfxName, options: SfxOptions = {}): void {
    if (!this._enabled) return;
    if (!this.ctx) this.unlock();
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;

    const t0 = ctx.currentTime + 0.008;
    const v = options.volume ?? 1;
    const jitter = () => 0.94 + Math.random() * 0.12;

    const toneAt = (
      when: number,
      duration: number,
      type: OscillatorType,
      from: number,
      to: number,
      peak: number,
      attack = 0.006,
    ) => {
      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        const start = t0 + when;
        osc.frequency.setValueAtTime(clampFreq(from), start);
        if (to !== from) {
          osc.frequency.exponentialRampToValueAtTime(clampFreq(to), start + duration);
        }
        gain.gain.setValueAtTime(MIN_GAIN, start);
        gain.gain.linearRampToValueAtTime(Math.max(MIN_GAIN, peak), start + Math.min(attack, duration * 0.5));
        gain.gain.exponentialRampToValueAtTime(MIN_GAIN, start + duration);
        osc.connect(gain);
        gain.connect(master);
        osc.start(start);
        osc.stop(start + duration + 0.04);
      } catch {
        // Audio is a progressive enhancement; never let it break gameplay.
      }
    };

    const noiseAt = (
      when: number,
      duration: number,
      type: BiquadFilterType,
      from: number,
      to: number,
      q: number,
      peak: number,
      attack = 0.004,
    ) => {
      if (!this.noiseBuffer) return;
      try {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = type;
        filter.Q.value = q;
        const gain = ctx.createGain();
        const start = t0 + when;
        filter.frequency.setValueAtTime(clampFreq(from), start);
        if (to !== from) {
          filter.frequency.exponentialRampToValueAtTime(clampFreq(to), start + duration);
        }
        gain.gain.setValueAtTime(MIN_GAIN, start);
        gain.gain.linearRampToValueAtTime(Math.max(MIN_GAIN, peak), start + Math.min(attack, duration * 0.5));
        gain.gain.exponentialRampToValueAtTime(MIN_GAIN, start + duration);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(master);
        src.start(start);
        src.stop(start + duration + 0.03);
      } catch {
        // See toneAt.
      }
    };

    const p = jitter();

    switch (name) {
      case 'uiClick': {
        toneAt(0, 0.045, 'triangle', 620 * p, 850 * p, 0.055 * v);
        noiseAt(0, 0.025, 'highpass', 1900, 2300, 0.7, 0.025 * v);
        break;
      }

      case 'roundIntro': {
        toneAt(0, 0.36, 'sine', 96, 52, 0.3 * v, 0.004);
        toneAt(0.02, 0.25, 'triangle', 196, 160, 0.04 * v);
        noiseAt(0, 0.22, 'lowpass', 260, 140, 0.9, 0.07 * v);
        break;
      }

      case 'roundStart': {
        toneAt(0, 0.55, 'triangle', 196, 190, 0.13 * v, 0.004);
        toneAt(0, 0.95, 'sine', 196, 196, 0.16 * v, 0.004);
        toneAt(0, 0.58, 'sine', 294, 294, 0.07 * v, 0.004);
        toneAt(0, 0.42, 'triangle', 392, 392, 0.045 * v, 0.004);
        noiseAt(0, 0.4, 'bandpass', 1500, 600, 0.8, 0.045 * v);
        break;
      }

      case 'roundEnd': {
        toneAt(0, 0.52, 'triangle', 147, 140, 0.12 * v, 0.004);
        toneAt(0, 0.78, 'sine', 147, 147, 0.13 * v, 0.004);
        toneAt(0, 0.48, 'sine', 220, 220, 0.055 * v, 0.004);
        noiseAt(0, 0.28, 'bandpass', 1200, 500, 0.8, 0.032 * v);
        break;
      }

      case 'matchEnd': {
        const notes = [261.63, 329.63, 392, 523.25];
        notes.forEach((f, i) => {
          toneAt(i * 0.12, 0.85, 'sine', f, f, 0.085 * v, 0.02);
          toneAt(i * 0.12, 0.5, 'triangle', f / 2, f / 2, 0.02 * v, 0.02);
        });
        toneAt(0, 0.7, 'sine', 130.81, 130.81, 0.07 * v, 0.02);
        noiseAt(0, 0.55, 'highpass', 2200, 2800, 0.8, 0.02 * v);
        break;
      }

      case 'swing': {
        const variant = options.variant;
        if (variant === 'thrust') {
          noiseAt(0, 0.11, 'bandpass', 2300 * p, 950 * p, 1.2, 0.11 * v);
        } else if (variant === 'lash') {
          noiseAt(0, 0.3, 'bandpass', 1200 * p, 260 * p, 1.0, 0.17 * v);
          noiseAt(0.02, 0.18, 'lowpass', 800, 300, 0.8, 0.05 * v);
        } else if (variant === 'bash' || variant === 'push') {
          noiseAt(0, 0.15, 'lowpass', 420, 160, 0.7, 0.09 * v);
        } else if (variant === 'sweep') {
          noiseAt(0, 0.22, 'bandpass', 1400 * p, 320 * p, 0.9, 0.15 * v);
        } else {
          noiseAt(0, 0.18, 'bandpass', 1550 * p, 420 * p, 0.95, 0.14 * v);
        }
        break;
      }

      case 'hit': {
        const heavy = options.heavy === true;
        toneAt(0, 0.16, 'sine', 150 * p, 55 * p, (heavy ? 0.4 : 0.25) * v, 0.003);
        toneAt(0.008, 0.08, 'triangle', 330 * p, 170 * p, 0.06 * v);
        noiseAt(0, 0.1, 'lowpass', 1700 * p, 500 * p, 0.8, 0.14 * v);
        if (heavy) {
          toneAt(0.015, 0.24, 'sine', 82, 42, 0.22 * v);
          noiseAt(0, 0.18, 'lowpass', 900, 280, 0.7, 0.1 * v);
        }
        if (options.variant === 'thrown_knife') {
          noiseAt(0, 0.035, 'highpass', 2600, 3000, 0.7, 0.07 * v);
        }
        break;
      }

      case 'push': {
        toneAt(0, 0.18, 'sine', 92, 48, 0.28 * v, 0.004);
        noiseAt(0, 0.12, 'lowpass', 420, 180, 0.7, 0.11 * v);
        break;
      }

      case 'block': {
        toneAt(0, 0.18, 'triangle', 1320 * p, 1270 * p, 0.1 * v);
        toneAt(0, 0.12, 'triangle', 1980 * p, 1900 * p, 0.055 * v);
        toneAt(0, 0.1, 'sine', 160, 110, 0.09 * v);
        noiseAt(0, 0.055, 'highpass', 2300, 2800, 0.8, 0.07 * v);
        break;
      }

      case 'guardBreak': {
        toneAt(0, 0.42, 'triangle', 620 * p, 160 * p, 0.18 * v, 0.003);
        toneAt(0.01, 0.4, 'sine', 90, 52, 0.16 * v);
        toneAt(0, 0.08, 'triangle', 1660, 900, 0.07 * v);
        noiseAt(0, 0.32, 'lowpass', 1200, 260, 0.8, 0.12 * v);
        break;
      }

      case 'dodge': {
        noiseAt(0, 0.16, 'bandpass', 650 * p, 1700 * p, 0.9, 0.1 * v);
        toneAt(0, 0.08, 'sine', 220, 160, 0.045 * v);
        break;
      }

      case 'noStamina': {
        toneAt(0, 0.07, 'square', 190, 178, 0.03 * v);
        toneAt(0.09, 0.1, 'square', 142, 124, 0.026 * v);
        break;
      }

      case 'knifeStick': {
        noiseAt(0, 0.035, 'highpass', 2200, 2600, 0.7, 0.085 * v);
        noiseAt(0, 0.08, 'lowpass', 600, 300, 0.8, 0.075 * v);
        toneAt(0, 0.07, 'triangle', 260 * p, 130 * p, 0.15 * v);
        break;
      }

      case 'pullStart': {
        noiseAt(0, 0.18, 'lowpass', 520, 260, 0.8, 0.055 * v);
        toneAt(0, 0.12, 'sine', 160, 95, 0.06 * v);
        break;
      }

      case 'pull': {
        noiseAt(0, 0.1, 'bandpass', 650, 1500, 1.1, 0.08 * v);
        toneAt(0, 0.08, 'triangle', 390, 530, 0.05 * v);
        break;
      }

      case 'hpLoss': {
        toneAt(0, 0.14, 'sine', 110, 55, 0.16 * v);
        noiseAt(0, 0.12, 'lowpass', 500, 240, 0.7, 0.05 * v);
        if (options.variant === 'dodge' || options.variant === 'knockback') {
          noiseAt(0, 0.09, 'bandpass', 1200, 600, 1, 0.06 * v);
        }
        break;
      }

      case 'throw': {
        const variant = options.variant;
        if (variant === 'knife') {
          noiseAt(0, 0.09, 'bandpass', 2600 * p, 1300 * p, 1.2, 0.1 * v);
          toneAt(0, 0.06, 'triangle', 700, 900, 0.025 * v);
        } else if (variant === 'shield') {
          noiseAt(0, 0.24, 'bandpass', 800, 320, 0.9, 0.14 * v);
          toneAt(0, 0.15, 'sine', 110, 80, 0.07 * v);
        } else {
          noiseAt(0, 0.17, 'bandpass', 1500 * p, 500 * p, 0.9, 0.11 * v);
        }
        break;
      }

      case 'land': {
        toneAt(0, 0.13, 'sine', 95 * p, 52 * p, 0.15 * v);
        noiseAt(0, 0.1, 'lowpass', 700, 300, 0.8, 0.06 * v);
        break;
      }

      case 'pickup': {
        toneAt(0, 0.07, 'triangle', 660, 660, 0.055 * v);
        toneAt(0.07, 0.1, 'triangle', 990, 990, 0.045 * v);
        break;
      }

      case 'shieldMode': {
        const low = options.variant === 'ricochet' ? 740 : 560;
        toneAt(0, 0.07, 'triangle', low, low * 1.35, 0.055 * v);
        toneAt(0.06, 0.1, 'triangle', low * 1.2, low * 1.55, 0.035 * v);
        break;
      }

      case 'shieldBounce': {
        toneAt(0, 0.16, 'triangle', 1760 * p, 1600 * p, 0.1 * v);
        toneAt(0, 0.12, 'triangle', 2380 * p, 2200 * p, 0.06 * v);
        toneAt(0, 0.1, 'sine', 130, 90, 0.11 * v);
        noiseAt(0, 0.07, 'highpass', 2600, 3100, 0.8, 0.07 * v);
        break;
      }

      case 'shieldCatch': {
        toneAt(0, 0.14, 'triangle', 640, 980, 0.065 * v);
        toneAt(0.03, 0.1, 'sine', 320, 430, 0.045 * v);
        break;
      }

      case 'ropeDeploy': {
        noiseAt(0, 0.28, 'bandpass', 1700 * p, 480 * p, 1, 0.12 * v);
        toneAt(0, 0.2, 'sine', 96, 70, 0.14 * v);
        break;
      }

      case 'ropeRetract': {
        noiseAt(0, 0.22, 'bandpass', 520, 1100, 0.9, 0.07 * v);
        break;
      }

      case 'ropeTick': {
        noiseAt(0, 0.08, 'bandpass', 900 * p, 1400 * p, 1.2, 0.065 * v);
        toneAt(0, 0.06, 'sine', 180, 140, 0.05 * v);
        break;
      }

      case 'death': {
        toneAt(0, 0.65, 'sine', 86, 36, 0.38 * v, 0.004);
        toneAt(0.02, 0.32, 'triangle', 196, 98, 0.055 * v);
        noiseAt(0, 0.45, 'lowpass', 900, 200, 0.8, 0.16 * v);
        break;
      }

      default:
        break;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
}
