// REGRESSION TESTS from the adversarial review of the io layer. Each test pins a fixed bug.
//
// Bug: playVoice() gives an oscillator its pitch, and a filter its cutoff, ONLY as a scheduled
// event (`setValueAtTime(freq, start)`). The node's own value stays at the Web Audio default:
// 440 Hz for an oscillator, 350 Hz for a filter. Real engines use that default at the very
// start of the voice:
//
// - Chromium and WebKit (measured with OfflineAudioContext, 44.1 and 48 kHz): an oscillator that
//   starts k frames into a 128-frame render quantum plays its first min(k, 128 - k) samples at
//   440 Hz. A 2000 Hz tone started 64 frames into a quantum has its first zero crossings at
//   samples 51, 72, 83 instead of 12, 23, 34. With `frequency.value` also set, the waveform is
//   right for every start position.
// - Firefox computes filter coefficients once per quantum, from the value at the start of the
//   quantum: the first up to 127 samples of a filtered voice run through a 350 Hz filter. The
//   20 ms `game.tick` (a 2600 Hz bandpass click) changes its peak by 1.9 dB with the start
//   position.
//
// Heard as: a tiny low blip at the start of every note, and effect levels that move by 1 to 2 dB
// from one play to the next (ui.tap 0.29..0.34, game.tick 0.24..0.30), so the measured level
// table in audio-synth.ts does not describe what a player gets.
//
// Fix: assign `.value` as well as scheduling it (keep the setValueAtTime, the ramps need it).
import { describe, expect, it } from 'vitest';
import { scheduleSfx, scheduleTone } from './audio-synth';

/** Just enough of an AudioParam: the plain value and a list of scheduled events. */
class FakeParam {
  value: number;
  readonly scheduled: number[] = [];

  constructor(initial: number) {
    this.value = initial;
  }

  setValueAtTime(value: number): this {
    this.scheduled.push(value);
    return this;
  }

  linearRampToValueAtTime(value: number): this {
    this.scheduled.push(value);
    return this;
  }

  exponentialRampToValueAtTime(value: number): this {
    this.scheduled.push(value);
    return this;
  }

  setTargetAtTime(value: number): this {
    this.scheduled.push(value);
    return this;
  }
}

class FakeNode {
  type = '';
  loop = false;
  buffer: unknown = null;
  onended: (() => void) | null = null;
  // The defaults of the Web Audio API: 440 Hz for OscillatorNode, 350 Hz for BiquadFilterNode.
  readonly frequency: FakeParam;
  readonly gain = new FakeParam(1);
  readonly Q = new FakeParam(1);
  readonly pan = new FakeParam(0);

  constructor(readonly kind: 'oscillator' | 'filter' | 'gain' | 'panner' | 'bufferSource') {
    this.frequency = new FakeParam(kind === 'filter' ? 350 : 440);
  }

  connect(): void {}
  disconnect(): void {}
  start(): void {}
  stop(): void {}
}

class FakeContext {
  readonly sampleRate = 48000;
  readonly currentTime = 0;
  readonly destination = new FakeNode('gain');
  readonly nodes: FakeNode[] = [];

  private make(kind: FakeNode['kind']): FakeNode {
    const node = new FakeNode(kind);
    this.nodes.push(node);
    return node;
  }

  createOscillator = () => this.make('oscillator');
  createBiquadFilter = () => this.make('filter');
  createGain = () => this.make('gain');
  createStereoPanner = () => this.make('panner');
  createBufferSource = () => this.make('bufferSource');
  createBuffer = (_channels: number, length: number) => ({
    getChannelData: () => new Float32Array(length),
  });

  of(kind: FakeNode['kind']): FakeNode[] {
    return this.nodes.filter((node) => node.kind === kind);
  }
}

function real(ctx: FakeContext): BaseAudioContext {
  return ctx as unknown as BaseAudioContext;
}

function out(ctx: FakeContext): AudioNode {
  return ctx.destination as unknown as AudioNode;
}

describe('audio-synth review: a voice must not start on the Web Audio default values', () => {
  it('gives the oscillator its pitch as its own value, not only as a scheduled event', () => {
    const ctx = new FakeContext();
    scheduleTone(real(ctx), out(ctx), { freq: 2000, duration: 0.2 }, 1);
    const [oscillator] = ctx.of('oscillator');
    expect(oscillator?.frequency.scheduled).toContain(2000);
    // Fails: the value is still 440, and Chromium/WebKit play up to 64 samples at 440 Hz.
    expect(oscillator?.frequency.value).toBe(2000);
  });

  it('does the same for a transposed effect', () => {
    const ctx = new FakeContext();
    scheduleSfx(real(ctx), out(ctx), 'game.collect', 1, { pitch: 12 });
    const [oscillator] = ctx.of('oscillator');
    expect(oscillator?.frequency.value).toBeCloseTo(1760, 6);
  });

  it('gives the filter its cutoff as its own value, not only as a scheduled event', () => {
    const ctx = new FakeContext();
    scheduleTone(
      real(ctx),
      out(ctx),
      { wave: 'noise', freq: 0, duration: 0.02, filter: { type: 'bandpass', freq: 2600, q: 2.5 } },
      1,
    );
    const [filter] = ctx.of('filter');
    expect(filter?.frequency.scheduled).toContain(2600);
    // Fails: the value is still 350, and Firefox filters the first quantum at 350 Hz.
    expect(filter?.frequency.value).toBe(2600);
  });
});
