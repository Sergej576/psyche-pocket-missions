import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine, MusicTrack, SfxName, ToneOptions } from './api';
import {
  createAudioEngine,
  MAX_LOOPS,
  MAX_VOICES,
  MUSIC_TRACKS,
  RETRIGGER_SECONDS,
  SFX_NAMES,
  scheduleSfx,
  scheduleTone,
  VoiceBudget,
  volumeToGain,
} from './audio';
import { createNullAudio, SILENT_LOOP } from './audio-null';
import { LoopVoice, noiseBuffer, sfxVoices, startMusicBed } from './audio-synth';
import { createRng } from './rng';

// The engine reads the wall clock and page visibility from platform.ts. Tests drive both.
const platform = vi.hoisted(() => ({
  nowMs: 0,
  visibilityListeners: [] as Array<(visible: boolean) => void>,
}));
vi.mock('./platform', () => ({
  now: () => platform.nowMs,
  onVisibilityChange: (listener: (visible: boolean) => void) => {
    platform.visibilityListeners.push(listener);
    return () => {};
  },
}));

// ---------------------------------------------------------------------------
// A fake Web Audio API
// ---------------------------------------------------------------------------
//
// Node has no Web Audio. This fake records what the code under test asks for (nodes,
// connections, scheduled parameter changes) and is as strict as a browser about bad arguments:
// a NaN or a negative time throws here just as it would in Chrome.

type ParamEvent =
  | { kind: 'set' | 'linear' | 'exponential'; value: number; time: number }
  | { kind: 'target'; value: number; time: number; timeConstant: number };

function mustBeFinite(value: number, what: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${what} must be a finite number, got ${String(value)}`);
  }
}

function mustBeTime(time: number): void {
  mustBeFinite(time, 'time');
  if (time < 0) throw new RangeError(`time must not be negative, got ${time}`);
}

class FakeParam {
  readonly events: ParamEvent[] = [];
  private current: number;

  constructor(initial: number) {
    this.current = initial;
  }

  get value(): number {
    return this.current;
  }

  /** Assigning NaN or infinity to a real AudioParam throws; so does this. */
  set value(value: number) {
    mustBeFinite(value, 'value');
    this.current = value;
  }

  setValueAtTime(value: number, time: number): this {
    mustBeFinite(value, 'value');
    mustBeTime(time);
    this.events.push({ kind: 'set', value, time });
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): this {
    mustBeFinite(value, 'value');
    mustBeTime(time);
    this.events.push({ kind: 'linear', value, time });
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    mustBeFinite(value, 'value');
    mustBeTime(time);
    if (value === 0) throw new RangeError('an exponential ramp cannot reach 0');
    this.events.push({ kind: 'exponential', value, time });
    return this;
  }

  setTargetAtTime(value: number, time: number, timeConstant: number): this {
    mustBeFinite(value, 'target');
    mustBeTime(time);
    mustBeFinite(timeConstant, 'timeConstant');
    if (timeConstant < 0) throw new RangeError('timeConstant must not be negative');
    this.events.push({ kind: 'target', value, time, timeConstant });
    return this;
  }

  /** The most recent setTargetAtTime() call. */
  get lastTarget(): Extract<ParamEvent, { kind: 'target' }> | undefined {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const event = this.events[i];
      if (event?.kind === 'target') return event;
    }
    return undefined;
  }
}

class FakeNode {
  readonly outputs: Array<FakeNode | FakeParam> = [];
  disconnectCalls = 0;
  // Fields of the various node types. One class for all keeps the fake short.
  type = '';
  loop = false;
  buffer: FakeBuffer | null = null;
  readonly gain = new FakeParam(1);
  readonly frequency = new FakeParam(440);
  readonly detune = new FakeParam(0);
  readonly Q = new FakeParam(1);
  readonly pan = new FakeParam(0);
  readonly delayTime = new FakeParam(0);
  readonly offset = new FakeParam(1);
  readonly threshold = new FakeParam(-24);
  readonly knee = new FakeParam(30);
  readonly ratio = new FakeParam(12);
  readonly attack = new FakeParam(0.003);
  readonly release = new FakeParam(0.25);
  // Sources only.
  startTime: number | null = null;
  stopTime: number | null = null;
  /** Where in its buffer a noise player starts reading (the second argument of start()). */
  startOffset = 0;
  ended = false;
  onended: (() => void) | null = null;

  constructor(readonly kind: string) {}

  connect(target: FakeNode | FakeParam): FakeNode | FakeParam {
    this.outputs.push(target);
    return target;
  }

  disconnect(): void {
    this.outputs.length = 0;
    this.disconnectCalls++;
  }

  start(when = 0, offset = 0): void {
    if (this.startTime !== null) throw new Error('InvalidStateError: start() called twice');
    mustBeTime(when);
    mustBeTime(offset);
    this.startTime = when;
    this.startOffset = offset;
  }

  stop(when = 0): void {
    if (this.startTime === null) throw new Error('InvalidStateError: stop() before start()');
    if (this.stopTime !== null) throw new Error('InvalidStateError: stop() called twice');
    mustBeTime(when);
    this.stopTime = when;
  }

  /** True when sound can travel from this node to `target` along the connections. */
  reaches(target: FakeNode, seen = new Set<FakeNode>()): boolean {
    if (this === target) return true;
    if (seen.has(this)) return false;
    seen.add(this);
    return this.outputs.some((next) => next instanceof FakeNode && next.reaches(target, seen));
  }
}

class FakeBuffer {
  readonly data: Float32Array;
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = new Float32Array(length);
  }

  getChannelData(): Float32Array {
    return this.data;
  }
}

class FakeAudioContext extends EventTarget {
  static instances: FakeAudioContext[] = [];
  /** The state new contexts start in: Chrome starts "running" inside a gesture, Safari does not. */
  static startState = 'suspended';
  /** Makes `new AudioContext()` throw, like a browser without a free audio device. */
  static constructorError: Error | null = null;
  /** Makes creating this kind of node throw (a half-working Web Audio). */
  static brokenNode: string | null = null;

  state: string;
  currentTime = 0;
  readonly sampleRate = 48000;
  readonly destination = new FakeNode('destination');
  readonly nodes: FakeNode[] = [];
  readonly buffers: FakeBuffer[] = [];
  /** When true resume() never finishes: the browser refuses audio outside a user gesture. */
  refuseResume = false;

  readonly resume = vi.fn((): Promise<void> => {
    if (this.refuseResume) return new Promise(() => {});
    return Promise.resolve().then(() => this.setState('running'));
  });
  readonly suspend = vi.fn((): Promise<void> => {
    return Promise.resolve().then(() => this.setState('suspended'));
  });
  readonly close = vi.fn((): Promise<void> => {
    return Promise.resolve().then(() => this.setState('closed'));
  });

  constructor() {
    super();
    if (FakeAudioContext.constructorError) throw FakeAudioContext.constructorError;
    this.state = FakeAudioContext.startState;
    FakeAudioContext.instances.push(this);
  }

  setState(state: string): void {
    if (state === this.state) return;
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }

  /** Moves the audio clock forward and ends every source whose stop time has passed. */
  advance(seconds: number): void {
    this.currentTime += seconds;
    for (const node of this.nodes) {
      if (!node.ended && node.stopTime !== null && node.stopTime <= this.currentTime) {
        node.ended = true;
        node.onended?.();
      }
    }
  }

  of(kind: string): FakeNode[] {
    return this.nodes.filter((node) => node.kind === kind);
  }

  /** Oscillators and noise players that have started and not ended yet. */
  sounding(kind?: string): FakeNode[] {
    return this.nodes.filter(
      (node) =>
        (kind ? node.kind === kind : node.kind === 'oscillator' || node.kind === 'bufferSource') &&
        node.startTime !== null &&
        node.startTime <= this.currentTime &&
        !node.ended,
    );
  }

  private make(kind: string): FakeNode {
    if (FakeAudioContext.brokenNode === kind) throw new Error(`cannot create ${kind}`);
    const node = new FakeNode(kind);
    this.nodes.push(node);
    return node;
  }

  createGain = () => this.make('gain');
  createOscillator = () => {
    const node = this.make('oscillator');
    node.type = 'sine';
    return node;
  };
  createBufferSource = () => this.make('bufferSource');
  createBiquadFilter = () => {
    const node = this.make('filter');
    node.type = 'lowpass';
    node.frequency.value = 350;
    return node;
  };
  createStereoPanner: (() => FakeNode) | undefined = () => this.make('panner');
  createDynamicsCompressor = () => this.make('compressor');
  createConstantSource: (() => FakeNode) | undefined = () => this.make('constantSource');
  createDelay = () => this.make('delay');
  createBuffer = (channels: number, length: number, sampleRate: number) => {
    const buffer = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  };
}

/** Lets the fake stand in for the real types that the functions under test ask for. */
function real(ctx: FakeAudioContext): BaseAudioContext {
  return ctx as unknown as BaseAudioContext;
}
function realNode(node: FakeNode): AudioNode {
  return node as unknown as AudioNode;
}

function latestContext(): FakeAudioContext {
  const ctx = FakeAudioContext.instances[FakeAudioContext.instances.length - 1];
  if (!ctx) throw new Error('no AudioContext was created');
  return ctx;
}

/** Lets pending promise callbacks (resume(), suspend()) run. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/** Lets `seconds` pass on the audio clock and on the timers together, in small steps. */
function run(ctx: FakeAudioContext, seconds: number): void {
  const steps = Math.round(seconds / 0.05);
  for (let i = 0; i < steps; i++) {
    ctx.advance(0.05);
    platform.nowMs += 50;
    vi.advanceTimersByTime(50);
  }
}

/** The mixer nodes, found by how they are wired: buses -> master -> limiter -> destination. */
function mixerOf(ctx: FakeAudioContext) {
  const limiter = ctx.of('compressor')[0];
  const gains = ctx.of('gain');
  const master = gains.find((gain) => limiter !== undefined && gain.outputs.includes(limiter));
  const buses = gains.filter((gain) => master !== undefined && gain.outputs.includes(master));
  const [sfxBus, musicBus] = buses;
  if (!limiter || !master || !sfxBus || !musicBus) throw new Error('mixer is not wired up');
  return { limiter, master, sfxBus, musicBus };
}

/**
 * The gain the engine gives the master at full volume: a fixed "headroom" below 1 that leaves
 * the limiter room to work. Tests compare against it instead of repeating the number.
 */
async function fullMasterGain(): Promise<number> {
  const engine = createAudioEngine();
  engine.unlock();
  await settle();
  const gain = mixerOf(latestContext()).master.gain.value;
  FakeAudioContext.instances = [];
  return gain;
}

/** Creates an engine whose context is up and running, as after the player's first tap. */
async function startedEngine(options?: { seed?: number }) {
  const engine = createAudioEngine(options);
  engine.unlock();
  await settle();
  const ctx = latestContext();
  return { engine, ctx, ...mixerOf(ctx) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  FakeAudioContext.instances = [];
  FakeAudioContext.startState = 'suspended';
  FakeAudioContext.constructorError = null;
  FakeAudioContext.brokenNode = null;
  platform.nowMs = 1000;
  platform.visibilityListeners.length = 0;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('volumeToGain (volume mapping)', () => {
  it('maps the ends of the slider to silence and full level', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(1)).toBe(1);
  });

  it('squares the setting so the slider feels even', () => {
    expect(volumeToGain(0.5)).toBe(0.25);
    expect(volumeToGain(0.8)).toBeCloseTo(0.64, 12);
  });

  it('only ever grows with the setting', () => {
    let previous = -1;
    for (let step = 0; step <= 20; step++) {
      const gain = volumeToGain(step / 20);
      expect(gain).toBeGreaterThan(previous);
      previous = gain;
    }
  });

  it('limits settings outside 0..1 and treats rubbish as silence', () => {
    expect(volumeToGain(-0.5)).toBe(0);
    expect(volumeToGain(7)).toBe(1);
    expect(volumeToGain(Number.NaN)).toBe(0);
    expect(volumeToGain(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('VoiceBudget (rate limiting and polyphony)', () => {
  it('starts empty', () => {
    const budget = new VoiceBudget();
    expect(budget.live(0)).toBe(0);
    expect(budget.hasRoom(0, MAX_VOICES)).toBe(true);
    expect(budget.hasRoom(0, MAX_VOICES + 1)).toBe(false);
  });

  it('counts a voice until its end time has passed', () => {
    const budget = new VoiceBudget();
    budget.book(1, 1.5);
    budget.book(1, 2.5);
    expect(budget.live(1)).toBe(2);
    expect(budget.live(1.49)).toBe(2);
    expect(budget.live(1.5)).toBe(1);
    expect(budget.live(3)).toBe(0);
  });

  it('refuses sounds that do not fit and accepts them again once voices have ended', () => {
    const budget = new VoiceBudget();
    for (let i = 0; i < MAX_VOICES - 2; i++) budget.book(0, 1);
    expect(budget.hasRoom(0, 2)).toBe(true);
    expect(budget.hasRoom(0, 3)).toBe(false);
    budget.book(0, 2);
    budget.book(0, 2);
    expect(budget.hasRoom(0.5, 1)).toBe(false);
    expect(budget.hasRoom(1, MAX_VOICES - 2)).toBe(true);
    expect(budget.hasRoom(1, MAX_VOICES - 1)).toBe(false);
    expect(budget.hasRoom(2, MAX_VOICES)).toBe(true);
  });

  it('reuses the slots of finished voices', () => {
    const budget = new VoiceBudget();
    for (let round = 0; round < 10; round++) {
      for (let i = 0; i < MAX_VOICES; i++) budget.book(round, round + 0.5);
      expect(budget.live(round)).toBe(MAX_VOICES);
    }
    expect(budget.live(9.5)).toBe(0);
  });

  it('never counts more than the limit, even when booked without asking', () => {
    const budget = new VoiceBudget();
    for (let i = 0; i < MAX_VOICES + 10; i++) budget.book(0, 1 + i);
    expect(budget.live(0)).toBe(MAX_VOICES);
  });

  it('blocks the same effect for 40 ms', () => {
    const budget = new VoiceBudget();
    expect(RETRIGGER_SECONDS).toBe(0.04);
    expect(budget.retrigger('game.collect', 5)).toBe(true);
    expect(budget.retrigger('game.collect', 5)).toBe(false);
    expect(budget.retrigger('game.collect', 5.039)).toBe(false);
    expect(budget.retrigger('game.collect', 5.04)).toBe(true);
  });

  it('measures the 40 ms from the last sound that actually played', () => {
    const budget = new VoiceBudget();
    budget.retrigger('ui.tap', 1);
    expect(budget.retrigger('ui.tap', 1.03)).toBe(false);
    // 1.05 is 50 ms after the sound at 1.0; the refused request at 1.03 does not count.
    expect(budget.retrigger('ui.tap', 1.05)).toBe(true);
  });

  it('limits every effect on its own', () => {
    const budget = new VoiceBudget();
    expect(budget.retrigger('ui.tap', 1)).toBe(true);
    expect(budget.retrigger('ui.back', 1)).toBe(true);
    expect(budget.retrigger('ui.tap', 1.01)).toBe(false);
  });

  it('does not lock an effect out when the clock starts over', () => {
    const budget = new VoiceBudget();
    budget.retrigger('ui.tap', 100);
    expect(budget.retrigger('ui.tap', 0.5)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Synthesis on any context (scheduleTone / scheduleSfx)
// ---------------------------------------------------------------------------

describe('scheduleTone', () => {
  it('builds oscillator -> gain -> destination with the default envelope', () => {
    const ctx = new FakeAudioContext();
    scheduleTone(real(ctx), realNode(ctx.destination), { freq: 440, duration: 0.5 }, 2);

    const [oscillator] = ctx.of('oscillator');
    const [gain] = ctx.of('gain');
    expect(ctx.nodes).toHaveLength(2);
    expect(oscillator?.type).toBe('sine');
    expect(oscillator?.frequency.events).toEqual([{ kind: 'set', value: 440, time: 2 }]);
    expect(oscillator?.startTime).toBe(2);
    expect(oscillator?.stopTime).toBeGreaterThan(2.5);
    expect(oscillator?.outputs).toEqual([gain]);
    expect(gain?.outputs).toEqual([ctx.destination]);

    // Silent at the start, up to volume 0.5 within 5 ms, fading out over the last 80 ms.
    expect(gain?.gain.value).toBe(0);
    const events = gain?.gain.events ?? [];
    expect(events[0]).toEqual({ kind: 'set', value: 0, time: 2 });
    expect(events[1]).toEqual({ kind: 'linear', value: 0.5, time: 2.005 });
    expect(events[2]).toMatchObject({ kind: 'target', value: 0 });
    expect(events[2]?.time).toBeCloseTo(2.42, 9);
    expect(events).toHaveLength(3);
  });

  it('starts after the delay of the tone', () => {
    const ctx = new FakeAudioContext();
    scheduleTone(real(ctx), realNode(ctx.destination), { freq: 440, duration: 0.2, delay: 0.3 }, 1);
    expect(ctx.of('oscillator')[0]?.startTime).toBeCloseTo(1.3, 9);
  });

  it('glides the pitch and sweeps the filter to their end values', () => {
    const ctx = new FakeAudioContext();
    const tone: ToneOptions = {
      wave: 'triangle',
      freq: 300,
      freqEnd: 600,
      duration: 1,
      filter: { type: 'bandpass', freq: 500, freqEnd: 2000, q: 3 },
    };
    scheduleTone(real(ctx), realNode(ctx.destination), tone, 0);

    const [oscillator] = ctx.of('oscillator');
    const [filter] = ctx.of('filter');
    const [gain] = ctx.of('gain');
    expect(oscillator?.type).toBe('triangle');
    expect(oscillator?.frequency.events).toEqual([
      { kind: 'set', value: 300, time: 0 },
      { kind: 'exponential', value: 600, time: 1 },
    ]);
    expect(filter?.type).toBe('bandpass');
    expect(filter?.Q.value).toBe(3);
    expect(filter?.frequency.events).toEqual([
      { kind: 'set', value: 500, time: 0 },
      { kind: 'exponential', value: 2000, time: 1 },
    ]);
    expect(oscillator?.outputs).toEqual([filter]);
    expect(filter?.outputs).toEqual([gain]);
  });

  it('plays noise from a looping buffer instead of an oscillator', () => {
    const ctx = new FakeAudioContext();
    scheduleTone(
      real(ctx),
      realNode(ctx.destination),
      { wave: 'noise', freq: 0, duration: 0.1 },
      0,
    );
    const [noise] = ctx.of('bufferSource');
    expect(ctx.of('oscillator')).toHaveLength(0);
    expect(noise?.loop).toBe(true);
    expect(noise?.buffer).toBe(ctx.buffers[0]);
    expect(noise?.startTime).toBe(0);
  });

  it('makes buzzy waves quieter so equal volumes sound equally loud', () => {
    const peakOf = (wave: ToneOptions['wave']) => {
      const ctx = new FakeAudioContext();
      scheduleTone(
        real(ctx),
        realNode(ctx.destination),
        { wave, freq: 440, duration: 1, volume: 1 },
        0,
      );
      return ctx.of('gain')[0]?.gain.events[1]?.value ?? 0;
    };
    expect(peakOf('sine')).toBe(1);
    expect(peakOf('square')).toBeLessThan(peakOf('sawtooth'));
    expect(peakOf('sawtooth')).toBeLessThan(peakOf('sine'));
    expect(peakOf('noise')).toBeLessThan(peakOf('sine'));
  });

  it('adds a panner only when the tone is off-centre', () => {
    const ctx = new FakeAudioContext();
    scheduleTone(real(ctx), realNode(ctx.destination), { freq: 440, duration: 0.1 }, 0);
    expect(ctx.of('panner')).toHaveLength(0);
    scheduleTone(real(ctx), realNode(ctx.destination), { freq: 440, duration: 0.1, pan: -0.5 }, 0);
    const [panner] = ctx.of('panner');
    expect(panner?.pan.value).toBe(-0.5);
    expect(panner?.outputs).toEqual([ctx.destination]);
  });

  it('makes up for the 3 dB a panner takes away, so panning does not change the loudness', () => {
    const peakWithPan = (pan: number) => {
      const ctx = new FakeAudioContext();
      const tone: ToneOptions = { freq: 440, duration: 0.1, volume: 0.4, pan };
      scheduleTone(real(ctx), realNode(ctx.destination), tone, 0);
      return ctx.of('gain')[0]?.gain.events[1]?.value ?? 0;
    };
    expect(peakWithPan(0)).toBe(0.4);
    // A panner plays each side at 0.707 when centred: 0.4 x 1.414 x 0.707 is 0.4 again.
    expect(peakWithPan(0.001) * Math.SQRT1_2).toBeCloseTo(0.4, 9);
    expect(peakWithPan(-1)).toBeCloseTo(peakWithPan(0.001), 9);
  });

  it('plays centred where the browser has no stereo panner', () => {
    const ctx = new FakeAudioContext();
    ctx.createStereoPanner = undefined;
    scheduleTone(real(ctx), realNode(ctx.destination), { freq: 440, duration: 0.1, pan: 1 }, 0);
    expect(ctx.of('gain')[0]?.outputs).toEqual([ctx.destination]);
    expect(ctx.of('gain')[0]?.gain.events[1]?.value).toBe(0.5);
  });

  it('keeps the fade-out after the attack when both are squeezed into a short tone', () => {
    const ctx = new FakeAudioContext();
    scheduleTone(
      real(ctx),
      realNode(ctx.destination),
      { freq: 440, duration: 0.01, attack: 0.5, release: 0.5 },
      3,
    );
    const events = ctx.of('gain')[0]?.gain.events ?? [];
    expect(events[1]?.time).toBeCloseTo(3.005, 9);
    expect(events[2]?.time).toBeGreaterThanOrEqual(events[1]?.time ?? Number.POSITIVE_INFINITY);
  });

  it.each([
    ['a zero length', { freq: 440, duration: 0 }],
    ['a negative length', { freq: 440, duration: -1 }],
    ['a NaN length', { freq: 440, duration: Number.NaN }],
    ['zero volume', { freq: 440, duration: 1, volume: 0 }],
    ['a NaN frequency', { freq: Number.NaN, duration: 1 }],
    ['a zero frequency', { freq: 0, duration: 1 }],
    ['an unknown wave', { freq: 440, duration: 1, wave: 'banana' as ToneOptions['wave'] }],
  ])('builds nothing for %s', (_label, tone) => {
    const ctx = new FakeAudioContext();
    expect(() => scheduleTone(real(ctx), realNode(ctx.destination), tone, 0)).not.toThrow();
    expect(ctx.nodes).toHaveLength(0);
  });

  it('limits wild numbers instead of passing them to Web Audio', () => {
    const ctx = new FakeAudioContext();
    const wild: ToneOptions = {
      freq: 9e9,
      freqEnd: 0.001,
      duration: 9e9,
      volume: 50,
      attack: -1,
      release: Number.POSITIVE_INFINITY,
      delay: -4,
      pan: 99,
      filter: { type: 'lowpass', freq: -5, freqEnd: Number.NaN, q: 1e9 },
    };
    expect(() =>
      scheduleTone(real(ctx), realNode(ctx.destination), wild, Number.NaN),
    ).not.toThrow();
    const [oscillator] = ctx.of('oscillator');
    expect(oscillator?.frequency.events[0]?.value).toBe(20000);
    expect(oscillator?.frequency.events[1]?.value).toBe(20);
    expect(oscillator?.startTime).toBe(0);
    expect(oscillator?.stopTime).toBeLessThan(25);
    // Volume is capped at 1; the factor on top is the make-up for the panner (see above).
    expect(ctx.of('gain')[0]?.gain.events[1]?.value).toBeCloseTo(Math.SQRT2, 9);
    expect(ctx.of('panner')[0]?.pan.value).toBe(1);
    // A filter with an unusable cutoff is left out.
    expect(ctx.of('filter')).toHaveLength(0);
  });

  it('disconnects every node when the voice has ended', () => {
    const ctx = new FakeAudioContext();
    const tone: ToneOptions = {
      freq: 440,
      duration: 0.2,
      pan: 0.3,
      filter: { type: 'lowpass', freq: 900 },
    };
    scheduleTone(real(ctx), realNode(ctx.destination), tone, 0);
    expect(ctx.nodes).toHaveLength(4);
    ctx.advance(0.1);
    expect(ctx.nodes.every((node) => node.disconnectCalls === 0)).toBe(true);
    ctx.advance(1);
    expect(ctx.nodes.every((node) => node.disconnectCalls === 1 && node.outputs.length === 0)).toBe(
      true,
    );
  });
});

describe('scheduleSfx', () => {
  it('knows every effect and every bed by name', () => {
    expect(SFX_NAMES).toHaveLength(22);
    expect(MUSIC_TRACKS).toHaveLength(5);
  });

  describe.each([...SFX_NAMES])('%s', (name) => {
    it('schedules cleanly: valid numbers, ordered envelopes, every source stopped', () => {
      const ctx = new FakeAudioContext();
      expect(() => scheduleSfx(real(ctx), realNode(ctx.destination), name, 1.5)).not.toThrow();

      const sources = [...ctx.of('oscillator'), ...ctx.of('bufferSource')];
      expect(sources).toHaveLength(sfxVoices(name).length);
      for (const source of sources) {
        expect(source.startTime).toBeGreaterThanOrEqual(1.5);
        expect(source.stopTime).toBeGreaterThan(source.startTime ?? 0);
        expect(source.reaches(ctx.destination)).toBe(true);
      }
      for (const node of ctx.nodes) {
        for (const param of [node.gain, node.frequency]) {
          // Web Audio replaces a ramp by a later-added event that lies before it, which is
          // heard as a click: every param must receive its events in time order.
          const times = param.events.map((event) => event.time);
          expect(times).toEqual([...times].sort((a, b) => a - b));
        }
      }
      for (const gain of ctx.of('gain')) {
        const peak = gain.gain.events[1]?.value ?? 0;
        expect(peak).toBeGreaterThan(0);
        expect(peak).toBeLessThanOrEqual(1);
        expect(gain.gain.events[0]).toMatchObject({ kind: 'set', value: 0 });
        expect(gain.gain.events[gain.gain.events.length - 1]).toMatchObject({
          kind: 'target',
          value: 0,
        });
      }
    });

    it('leaves no node connected once it has finished', () => {
      const ctx = new FakeAudioContext();
      scheduleSfx(real(ctx), realNode(ctx.destination), name, 0, { pan: 0.5 });
      ctx.advance(3);
      expect(ctx.nodes.length).toBeGreaterThan(0);
      expect(ctx.nodes.every((node) => node.outputs.length === 0)).toBe(true);
      expect(ctx.sounding()).toHaveLength(0);
    });
  });

  it('does nothing for an unknown name', () => {
    const ctx = new FakeAudioContext();
    const bogus = 'ui.banana' as SfxName;
    expect(() => scheduleSfx(real(ctx), realNode(ctx.destination), bogus, 0)).not.toThrow();
    expect(ctx.nodes).toHaveLength(0);
  });

  it('transposes with the pitch option, filters included', () => {
    const plain = new FakeAudioContext();
    const octaveUp = new FakeAudioContext();
    scheduleSfx(real(plain), realNode(plain.destination), 'game.start', 0);
    scheduleSfx(real(octaveUp), realNode(octaveUp.destination), 'game.start', 0, { pitch: 12 });

    const frequencies = (ctx: FakeAudioContext, kind: string) =>
      ctx.of(kind).map((node) => node.frequency.events[0]?.value ?? 0);
    const doubled = (values: number[]) => values.map((value) => value * 2);
    expect(frequencies(octaveUp, 'oscillator')).toEqual(doubled(frequencies(plain, 'oscillator')));
    expect(frequencies(octaveUp, 'filter')).toEqual(doubled(frequencies(plain, 'filter')));
  });

  it('scales the level with the volume option', () => {
    const peaks = (volume?: number) => {
      const ctx = new FakeAudioContext();
      scheduleSfx(real(ctx), realNode(ctx.destination), 'game.success', 0, { volume });
      return ctx.of('gain').map((gain) => gain.gain.events[1]?.value ?? 0);
    };
    const full = peaks();
    expect(peaks(1)).toEqual(full);
    expect(peaks(0.5)).toEqual(full.map((peak) => peak * 0.5));
    expect(peaks(9)).toEqual(full);
    expect(peaks(0)).toEqual([]);
  });

  it('moves every voice with the pan option', () => {
    const ctx = new FakeAudioContext();
    scheduleSfx(real(ctx), realNode(ctx.destination), 'ui.tap', 0, { pan: -1 });
    const panners = ctx.of('panner');
    expect(panners).toHaveLength(sfxVoices('ui.tap').length);
    expect(panners.every((panner) => panner.pan.value === -1)).toBe(true);
  });

  it('ignores an unusable pitch or pan, and stays silent for an unusable volume', () => {
    const ctx = new FakeAudioContext();
    const rubbish = { pitch: Number.NaN, pan: Number.NaN };
    expect(() =>
      scheduleSfx(real(ctx), realNode(ctx.destination), 'ui.tap', 0, rubbish),
    ).not.toThrow();
    expect(ctx.of('oscillator')[0]?.frequency.events[0]?.value).toBe(740);
    expect(ctx.of('panner')).toHaveLength(0);

    // A volume that is not a number is somebody's bug: better no sound than a loud surprise.
    const quiet = new FakeAudioContext();
    scheduleSfx(real(quiet), realNode(quiet.destination), 'ui.tap', 0, { volume: Number.NaN });
    scheduleTone(
      real(quiet),
      realNode(quiet.destination),
      { freq: 440, duration: 1, volume: Number.NaN },
      0,
    );
    expect(quiet.nodes).toHaveLength(0);
  });
});

describe('white noise', () => {
  it('is one shared buffer per context', () => {
    const ctx = new FakeAudioContext();
    for (const name of ['game.hit', 'game.tick', 'ui.open', 'game.launch'] as const) {
      scheduleSfx(real(ctx), realNode(ctx.destination), name, 0);
    }
    expect(ctx.buffers).toHaveLength(1);
    expect(noiseBuffer(real(ctx))).toBe(ctx.buffers[0]);
    expect(ctx.buffers[0]?.length).toBe(2 * ctx.sampleRate);

    const other = new FakeAudioContext();
    scheduleSfx(real(other), realNode(other.destination), 'game.hit', 0);
    expect(other.buffers).toHaveLength(1);
    expect(other.buffers[0]).not.toBe(ctx.buffers[0]);
  });

  it('is seeded: identical on every run, and never from the global random generator', () => {
    const random = vi.spyOn(Math, 'random');
    const a = new FakeAudioContext();
    const b = new FakeAudioContext();
    const first = (noiseBuffer(real(a)) as unknown as FakeBuffer).data;
    const second = (noiseBuffer(real(b)) as unknown as FakeBuffer).data;
    expect(random).not.toHaveBeenCalled();
    expect(Array.from(first.subarray(0, 2000))).toEqual(Array.from(second.subarray(0, 2000)));

    let min = 1;
    let max = -1;
    let sum = 0;
    for (const sample of first) {
      min = Math.min(min, sample);
      max = Math.max(max, sample);
      sum += sample;
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThan(1);
    expect(min).toBeLessThan(-0.99);
    expect(max).toBeGreaterThan(0.99);
    expect(Math.abs(sum / first.length)).toBeLessThan(0.01);
  });

  it('starts every noise voice at a different place in the buffer', () => {
    const ctx = new FakeAudioContext();
    for (let i = 0; i < 6; i++) {
      scheduleTone(
        real(ctx),
        realNode(ctx.destination),
        { wave: 'noise', freq: 0, duration: 0.1 },
        0,
      );
    }
    const offsets = ctx.of('bufferSource').map((node) => node.startOffset);
    expect(new Set(offsets).size).toBe(6);
    expect(offsets.every((offset) => offset >= 0 && offset < 2)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Loops
// ---------------------------------------------------------------------------

describe('LoopVoice', () => {
  it('fades in from silence when started', () => {
    const ctx = new FakeAudioContext();
    ctx.currentTime = 4;
    const loop = new LoopVoice({ wave: 'triangle', freq: 220, volume: 0.4, fadeIn: 0.3 });
    loop.start(real(ctx), realNode(ctx.destination));

    const [oscillator] = ctx.of('oscillator');
    const [gain] = ctx.of('gain');
    expect(loop.started).toBe(true);
    expect(oscillator?.type).toBe('triangle');
    expect(oscillator?.frequency.value).toBe(220);
    expect(oscillator?.startTime).toBe(4);
    expect(oscillator?.stopTime).toBeNull();
    expect(gain?.gain.value).toBe(0);
    // "Within 0.3 s" is a glide whose time constant is a third of that.
    expect(gain?.gain.events).toHaveLength(1);
    expect(gain?.gain.lastTarget).toMatchObject({ value: 0.4, time: 4 });
    expect(gain?.gain.lastTarget?.timeConstant).toBeCloseTo(0.1, 9);
    expect(oscillator?.reaches(ctx.destination)).toBe(true);
  });

  it('uses looping noise and a filter when asked to', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({ wave: 'noise', filter: { type: 'bandpass', freq: 700, q: 2 } });
    loop.start(real(ctx), realNode(ctx.destination));
    const [noise] = ctx.of('bufferSource');
    const [filter] = ctx.of('filter');
    expect(noise?.loop).toBe(true);
    expect(filter?.type).toBe('bandpass');
    expect(filter?.frequency.value).toBe(700);
    expect(filter?.Q.value).toBe(2);
    expect(noise?.outputs).toEqual([filter]);
  });

  it('glides to new values instead of jumping', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({ freq: 100, volume: 0.2, filter: { type: 'lowpass', freq: 500 } });
    loop.start(real(ctx), realNode(ctx.destination));
    ctx.currentTime = 2;
    loop.setVolume(0.6, 0.3);
    loop.setFreq(150);
    loop.setFilterFreq(1200, 0.6);

    const level = ctx.of('gain')[0]?.gain.lastTarget;
    expect(level).toMatchObject({ value: 0.6, time: 2 });
    expect(level?.timeConstant).toBeCloseTo(0.1, 9);
    const pitch = ctx.of('oscillator')[0]?.frequency.lastTarget;
    expect(pitch).toMatchObject({ value: 150, time: 2 });
    expect(pitch?.timeConstant).toBeCloseTo(0.05 / 3, 9);
    const cutoff = ctx.of('filter')[0]?.frequency.lastTarget;
    expect(cutoff).toMatchObject({ value: 1200, time: 2 });
    expect(cutoff?.timeConstant).toBeCloseTo(0.2, 9);
  });

  it('never ramps faster than a few milliseconds, so nothing clicks', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({ volume: 0.2 });
    loop.start(real(ctx), realNode(ctx.destination));
    loop.setVolume(0.9, 0);
    expect(ctx.of('gain')[0]?.gain.lastTarget?.timeConstant).toBeGreaterThan(0.001);
  });

  it('does not flood Web Audio when a game sets the same value every frame', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({ volume: 0.2, freq: 100 });
    loop.start(real(ctx), realNode(ctx.destination));
    const gain = ctx.of('gain')[0];
    const before = gain?.gain.events.length;
    for (let frame = 0; frame < 60; frame++) {
      loop.setVolume(0.2);
      loop.setFreq(100);
    }
    expect(gain?.gain.events.length).toBe(before);
    expect(ctx.of('oscillator')[0]?.frequency.events).toHaveLength(0);
  });

  it('starts with the values set while it was waiting for the audio context', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({ freq: 100, volume: 0.1 });
    loop.setVolume(0.5);
    loop.setFreq(300);
    loop.start(real(ctx), realNode(ctx.destination));
    expect(ctx.of('oscillator')[0]?.frequency.value).toBe(300);
    expect(ctx.of('gain')[0]?.gain.lastTarget?.value).toBe(0.5);
  });

  it('fades out, stops its source and disconnects', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({ filter: { type: 'lowpass', freq: 500 } });
    loop.start(real(ctx), realNode(ctx.destination));
    ctx.currentTime = 1;
    loop.stop(0.2);

    const [oscillator] = ctx.of('oscillator');
    expect(loop.stopped).toBe(true);
    expect(ctx.of('gain')[0]?.gain.lastTarget).toMatchObject({ value: 0, time: 1 });
    expect(oscillator?.stopTime).toBeGreaterThanOrEqual(1.2);
    expect(oscillator?.stopTime).toBeLessThan(1.5);
    ctx.advance(1);
    expect(ctx.nodes.every((node) => node.outputs.length === 0)).toBe(true);
  });

  it('is safe to use after stop()', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({ filter: { type: 'lowpass', freq: 500 } });
    loop.start(real(ctx), realNode(ctx.destination));
    loop.stop();
    const eventCount = ctx.of('gain')[0]?.gain.events.length;
    expect(() => {
      loop.stop();
      loop.stop(2);
      loop.setVolume(1);
      loop.setFreq(999);
      loop.setFilterFreq(999);
      loop.start(real(ctx), realNode(ctx.destination));
    }).not.toThrow();
    expect(ctx.of('gain')[0]?.gain.events.length).toBe(eventCount);
    expect(ctx.of('oscillator')).toHaveLength(1);
  });

  it('never starts when it was stopped while waiting', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice();
    loop.stop();
    loop.start(real(ctx), realNode(ctx.destination));
    expect(ctx.nodes).toHaveLength(0);
  });

  it('survives unusable numbers', () => {
    const ctx = new FakeAudioContext();
    const loop = new LoopVoice({
      wave: 'banana' as ToneOptions['wave'],
      freq: Number.NaN,
      volume: -3,
      fadeIn: Number.NaN,
    });
    expect(() => {
      loop.start(real(ctx), realNode(ctx.destination));
      loop.setVolume(Number.NaN, Number.NaN);
      loop.setFreq(Number.POSITIVE_INFINITY, -1);
      loop.setFilterFreq(-100);
      loop.stop(Number.NaN);
    }).not.toThrow();
    expect(ctx.of('oscillator')[0]?.type).toBe('sine');
  });
});

// ---------------------------------------------------------------------------
// Music beds
// ---------------------------------------------------------------------------

describe('music beds', () => {
  /** Plays a bed on the fake context the way the engine does: tick, then let time pass. */
  function play(ctx: FakeAudioContext, track: MusicTrack, seconds: number, seed = 1) {
    const bed = startMusicBed(real(ctx), realNode(ctx.destination), track, createRng(seed), 1.5);
    let mostAtOnce = 0;
    for (let elapsed = 0; elapsed < seconds; elapsed += 0.1) {
      bed.scheduleUntil(ctx.currentTime + 0.3);
      ctx.advance(0.1);
      mostAtOnce = Math.max(mostAtOnce, ctx.sounding('oscillator').length);
    }
    return { bed, mostAtOnce };
  }

  /** Start times and pitches of the plucks: every oscillator that is not part of the pad. */
  function plucks(ctx: FakeAudioContext): Array<[number, number]> {
    return ctx
      .of('oscillator')
      .filter((node) => node.frequency.events[0]?.kind === 'set')
      .map((node) => [node.startTime ?? 0, node.frequency.events[0]?.value ?? 0]);
  }

  describe.each([...MUSIC_TRACKS])('%s', (track) => {
    it('fades in a pad and plays plucks without ever needing more than 8 oscillators', () => {
      const ctx = new FakeAudioContext();
      const { mostAtOnce } = play(ctx, track, 120);
      expect(plucks(ctx).length).toBeGreaterThan(5);
      expect(mostAtOnce).toBeGreaterThanOrEqual(4);
      expect(mostAtOnce).toBeLessThanOrEqual(8);
      expect(ctx.of('gain').some((gain) => gain.gain.events[0]?.value === 1)).toBe(true);
    });

    it('only plans a little ahead of the audio clock', () => {
      const ctx = new FakeAudioContext();
      const bed = startMusicBed(real(ctx), realNode(ctx.destination), track, createRng(1), 1.5);
      for (let tick = 0; tick < 300; tick++) {
        bed.scheduleUntil(ctx.currentTime + 0.3);
        for (const [startTime] of plucks(ctx)) {
          expect(startTime).toBeLessThan(ctx.currentTime + 0.3);
        }
        ctx.advance(0.1);
      }
    });

    it('stays on the white keys with pentatonic plucks: every effect is in tune with it', () => {
      const ctx = new FakeAudioContext();
      play(ctx, track, 90);
      const whiteKeys = new Set([0, 2, 4, 5, 7, 9, 11]);
      const pentatonic = new Set([0, 2, 4, 7, 9]); // C D E G A
      const pitchClass = (freq: number) => (Math.round(69 + 12 * Math.log2(freq / 440)) + 120) % 12;
      for (const [, freq] of plucks(ctx)) {
        expect(pentatonic.has(pitchClass(freq)), `${freq} Hz`).toBe(true);
      }
      for (const pad of ctx.of('oscillator').filter((node) => node.type === 'sawtooth')) {
        for (const event of pad.frequency.events) {
          expect(whiteKeys.has(pitchClass(event.value)), `${event.value} Hz`).toBe(true);
        }
      }
    });

    it('fades out and frees every node when stopped', () => {
      const ctx = new FakeAudioContext();
      const { bed } = play(ctx, track, 20);
      const stopAt = ctx.currentTime;
      bed.stop(1.5);
      bed.scheduleUntil(ctx.currentTime + 60);
      const oscillatorCount = ctx.of('oscillator').length;
      ctx.advance(10);
      bed.scheduleUntil(ctx.currentTime + 60);

      expect(ctx.of('oscillator')).toHaveLength(oscillatorCount);
      expect(ctx.sounding()).toHaveLength(0);
      expect(ctx.nodes.every((node) => node.outputs.length === 0)).toBe(true);
      for (const pad of ctx.of('oscillator').filter((node) => node.type === 'sawtooth')) {
        expect(pad.stopTime).toBeGreaterThanOrEqual(stopAt + 1.5);
        expect(pad.stopTime).toBeLessThan(stopAt + 2);
      }
    });
  });

  it('plays the same notes for the same seed and different notes for another', () => {
    const notes = (seed: number) => {
      const ctx = new FakeAudioContext();
      play(ctx, 'hub', 60, seed);
      return plucks(ctx);
    };
    expect(notes(7)).toEqual(notes(7));
    expect(notes(7)).not.toEqual(notes(8));
  });

  it('never asks the global random generator for a note', () => {
    const random = vi.spyOn(Math, 'random');
    for (const track of MUSIC_TRACKS) play(new FakeAudioContext(), track, 30);
    expect(random).not.toHaveBeenCalled();
  });

  it('skips missed notes instead of playing them all at once after a stalled timer', () => {
    const ctx = new FakeAudioContext();
    const bed = startMusicBed(real(ctx), realNode(ctx.destination), 'pulse', createRng(1), 1.5);
    bed.scheduleUntil(0.3);
    const before = plucks(ctx).length;
    // The tab was hidden: half a minute passes without a single scheduler tick.
    ctx.advance(30);
    bed.scheduleUntil(ctx.currentTime + 0.3);
    const late = plucks(ctx).slice(before);
    expect(late.length).toBeLessThanOrEqual(2);
    for (const [startTime] of late) expect(startTime).toBeGreaterThanOrEqual(30);
  });

  it('can be hurried along while it is already fading out', () => {
    const ctx = new FakeAudioContext();
    const { bed } = play(ctx, 'drift', 5);
    const out = ctx.of('gain').find((gain) => gain.outputs.includes(ctx.destination));
    bed.stop(1.5);
    const slow = out?.gain.lastTarget;
    expect(() => bed.stop(0.15)).not.toThrow();
    const fast = out?.gain.lastTarget;
    expect(fast).not.toBe(slow);
    expect(fast?.value).toBe(0);
    expect(fast?.timeConstant).toBeLessThan(slow?.timeConstant ?? 0);
    // A slower stop afterwards changes nothing.
    bed.stop(5);
    expect(out?.gain.lastTarget).toBe(fast);
  });
});

// ---------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------

describe('audio engine: before unlock()', () => {
  it('creates no audio context and reports itself as locked', () => {
    const engine = createAudioEngine();
    expect(engine.unlocked).toBe(false);
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('accepts every call as a harmless no-op', () => {
    const engine = createAudioEngine();
    expect(() => {
      engine.sfx('ui.tap');
      engine.sfx('game.collect', { pitch: 5, volume: 0.5, pan: -1 });
      engine.tone({ freq: 440, duration: 0.2 });
      engine.tones([{ freq: 440, duration: 0.2 }]);
      engine.setMusic('hub');
      engine.setMusic(null);
      engine.setVolumes({ master: 0.5, music: 0.5, sfx: 0.5 });
      engine.suspend();
      engine.resume();
      const loop = engine.loop({ wave: 'noise' });
      loop.setVolume(1);
      loop.setFreq(100);
      loop.setFilterFreq(100);
      loop.stop();
      loop.stop();
    }).not.toThrow();
    expect(FakeAudioContext.instances).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('audio engine: unlock()', () => {
  it('creates one context and resumes it', async () => {
    const engine = createAudioEngine();
    engine.unlock();
    const ctx = latestContext();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(engine.unlocked).toBe(false);
    await settle();
    expect(engine.unlocked).toBe(true);

    engine.unlock();
    engine.unlock();
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
  });

  it('is unlocked straight away when the browser starts the context running', () => {
    FakeAudioContext.startState = 'running';
    const engine = createAudioEngine();
    engine.unlock();
    expect(engine.unlocked).toBe(true);
    expect(latestContext().resume).not.toHaveBeenCalled();
  });

  it('wires voices -> buses -> master -> limiter -> destination', async () => {
    const { ctx, limiter, master, sfxBus, musicBus } = await startedEngine();
    expect(limiter.outputs).toEqual([ctx.destination]);
    expect(master.outputs).toEqual([limiter]);
    expect(sfxBus.outputs).toEqual([master]);
    expect(musicBus.outputs).toEqual([master]);
    // A limiter, not an effect: high threshold, steep ratio, fast attack.
    expect(limiter.threshold.value).toBeGreaterThanOrEqual(-15);
    expect(limiter.threshold.value).toBeLessThan(0);
    expect(limiter.ratio.value).toBeGreaterThanOrEqual(12);
    expect(limiter.attack.value).toBeLessThanOrEqual(0.005);
  });

  it('warms the limiter up, so the first sound of a session has its full level', async () => {
    const { ctx, limiter } = await startedEngine();
    // A release time that starts out very short and becomes the real one a moment later ...
    expect(limiter.release.value).toBeLessThanOrEqual(0.02);
    expect(limiter.release.events).toHaveLength(1);
    expect(limiter.release.events[0]).toMatchObject({ kind: 'set', value: 0.25 });
    expect(limiter.release.events[0]?.time).toBeGreaterThan(0.05);
    expect(limiter.release.events[0]?.time).toBeLessThanOrEqual(0.3);
    // ... and meanwhile an inaudible signal runs through the limiter, then goes away again.
    const [primer] = ctx.of('constantSource');
    expect(primer?.outputs).toEqual([limiter]);
    expect(primer?.offset.value).toBeGreaterThan(0);
    expect(primer?.offset.value).toBeLessThanOrEqual(0.0001);
    expect(primer?.startTime).toBe(0);
    expect(primer?.stopTime).toBe(limiter.release.events[0]?.time);
    ctx.advance(1);
    expect(primer?.outputs).toEqual([]);
  });

  it('holds the first sounds back for the moment the limiter needs to settle', async () => {
    FakeAudioContext.startState = 'running';
    const engine = createAudioEngine();
    engine.unlock();
    engine.sfx('ui.tap');
    engine.tone({ freq: 440, duration: 0.1 });
    const ctx = latestContext();
    for (const source of ctx.of('oscillator')) {
      expect(source.startTime).toBeGreaterThanOrEqual(0.03);
      expect(source.startTime).toBeLessThan(0.06);
    }
    expect(ctx.of('oscillator')).toHaveLength(sfxVoices('ui.tap').length + 1);
  });

  it('works without the limiter warm-up where constant sources do not exist', () => {
    FakeAudioContext.startState = 'running';
    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudioContext {
        override createConstantSource = undefined;
      },
    );
    const engine = createAudioEngine();
    expect(() => engine.unlock()).not.toThrow();
    expect(engine.unlocked).toBe(true);
    engine.sfx('ui.tap');
    expect(latestContext().of('oscillator')).toHaveLength(sfxVoices('ui.tap').length);
  });

  it('applies the volumes that were set before unlocking', async () => {
    const full = await fullMasterGain();
    expect(full).toBeGreaterThan(0.3);
    expect(full).toBeLessThanOrEqual(1);

    const engine = createAudioEngine();
    engine.setVolumes({ master: 0.5, music: 0.2, sfx: 0.9 });
    engine.unlock();
    await settle();
    const { master, sfxBus, musicBus } = mixerOf(latestContext());
    expect(master.gain.value).toBeCloseTo(0.25 * full, 9);
    expect(sfxBus.gain.value).toBeCloseTo(0.81, 9);
    expect(musicBus.gain.value).toBeCloseTo(0.04, 9);
  });

  it('starts the music that was asked for before unlocking', async () => {
    const engine = createAudioEngine();
    engine.setMusic('drift');
    engine.unlock();
    expect(latestContext().of('oscillator')).toHaveLength(0);
    await settle();
    const { musicBus } = mixerOf(latestContext());
    const pads = latestContext().of('oscillator');
    expect(pads.length).toBeGreaterThanOrEqual(4);
    expect(pads.every((pad) => pad.reaches(musicBus))).toBe(true);
  });

  it('starts the loops asked for before unlocking, unless they were stopped', async () => {
    const engine = createAudioEngine();
    const kept = engine.loop({ wave: 'sawtooth', freq: 90, volume: 0.1 });
    const dropped = engine.loop({ wave: 'square', freq: 50 });
    kept.setVolume(0.3);
    dropped.stop();
    engine.unlock();
    await settle();

    const ctx = latestContext();
    const { sfxBus } = mixerOf(ctx);
    const oscillators = ctx.of('oscillator');
    expect(oscillators).toHaveLength(1);
    expect(oscillators[0]?.type).toBe('sawtooth');
    expect(oscillators[0]?.reaches(sfxBus)).toBe(true);
    kept.setVolume(0.8);
    const loopGain = ctx.of('gain').find((gain) => oscillators[0]?.outputs.includes(gain));
    expect(loopGain?.gain.lastTarget?.value).toBeCloseTo(0.8 * 0.5, 9);
  });

  it('plays the tap that unlocked it, although audio was not running yet', async () => {
    const engine = createAudioEngine();
    engine.sfx('ui.tap');
    engine.unlock();
    expect(latestContext().of('oscillator')).toHaveLength(0);
    platform.nowMs += 60;
    await settle();
    expect(latestContext().of('oscillator')).toHaveLength(sfxVoices('ui.tap').length);
  });

  it('keeps only the latest waiting effect and drops it when audio starts too late', async () => {
    FakeAudioContext.startState = 'suspended';
    const engine = createAudioEngine();
    engine.unlock();
    const ctx = latestContext();
    ctx.refuseResume = true;
    engine.sfx('game.success');
    engine.sfx('ui.back');

    platform.nowMs += 5000;
    ctx.setState('running');
    expect(ctx.of('oscillator')).toHaveLength(0);

    // The same again, in time: only the latest request plays.
    ctx.setState('suspended');
    engine.sfx('game.success');
    engine.sfx('ui.back');
    platform.nowMs += 100;
    ctx.setState('running');
    expect(ctx.of('oscillator')).toHaveLength(sfxVoices('ui.back').length);
  });
});

describe('audio engine: one-shot sounds', () => {
  it('plays an effect into the sfx bus, a moment ahead of the audio clock', async () => {
    const { engine, ctx, sfxBus, musicBus } = await startedEngine();
    ctx.currentTime = 10;
    engine.sfx('game.milestone');
    const sources = ctx.of('oscillator');
    expect(sources).toHaveLength(sfxVoices('game.milestone').length);
    for (const source of sources) {
      expect(source.startTime).toBeGreaterThan(10);
      expect(source.reaches(sfxBus)).toBe(true);
      expect(source.reaches(musicBus)).toBe(false);
    }
    expect(Math.min(...sources.map((source) => source.startTime ?? 0))).toBeLessThan(10.03);
  });

  it('passes pitch, volume and pan on', async () => {
    const { engine, ctx } = await startedEngine();
    engine.sfx('game.collect', { pitch: 12, volume: 0.5, pan: 0.25 });
    expect(ctx.of('oscillator')[0]?.frequency.events[0]?.value).toBe(1760);
    expect(ctx.of('panner')[0]?.pan.value).toBe(0.25);
    // Recipe volume 0.25, halved by the option, times the make-up for the panner.
    const voiceGain = ctx.of('gain').find((gain) => gain.gain.events.length === 3);
    expect(voiceGain?.gain.events[1]?.value).toBeCloseTo(0.25 * 0.5 * Math.SQRT2, 9);
  });

  it('does not retrigger the same effect within 40 ms', async () => {
    const { engine, ctx } = await startedEngine();
    const perPlay = sfxVoices('game.collect').length;
    engine.sfx('game.collect');
    engine.sfx('game.collect');
    engine.sfx('game.collect', { pitch: 2 });
    expect(ctx.of('oscillator')).toHaveLength(perPlay);

    ctx.advance(0.03);
    engine.sfx('game.collect');
    expect(ctx.of('oscillator')).toHaveLength(perPlay);

    ctx.advance(0.02);
    engine.sfx('game.collect');
    expect(ctx.of('oscillator')).toHaveLength(perPlay * 2);
  });

  it('lets different effects play at the same moment', async () => {
    const { engine, ctx } = await startedEngine();
    engine.sfx('ui.tap');
    engine.sfx('ui.back');
    expect(ctx.of('oscillator')).toHaveLength(
      sfxVoices('ui.tap').length + sfxVoices('ui.back').length,
    );
  });

  it('never has more than 24 one-shot voices and recovers when they end', async () => {
    const { engine, ctx } = await startedEngine();
    const long: ToneOptions = { freq: 440, duration: 2 };
    for (let i = 0; i < 40; i++) engine.tone(long);
    expect(ctx.of('oscillator')).toHaveLength(MAX_VOICES);

    // Full: effects and chords are dropped as a whole.
    engine.sfx('ui.tap');
    engine.tones([long, long]);
    expect(ctx.of('oscillator')).toHaveLength(MAX_VOICES);

    ctx.advance(3);
    engine.sfx('game.success');
    expect(ctx.of('oscillator')).toHaveLength(MAX_VOICES + sfxVoices('game.success').length);
  });

  it('drops an effect that only partly fits instead of playing half of it', async () => {
    const { engine, ctx } = await startedEngine();
    const long: ToneOptions = { freq: 440, duration: 2 };
    for (let i = 0; i < MAX_VOICES - 3; i++) engine.tone(long);
    engine.sfx('game.success');
    expect(ctx.of('oscillator')).toHaveLength(MAX_VOICES - 3);
    engine.sfx('ui.tap');
    expect(ctx.of('oscillator')).toHaveLength(MAX_VOICES - 3 + sfxVoices('ui.tap').length);
  });

  it('plays a tone with its delay and a chord of tones', async () => {
    const { engine, ctx, sfxBus } = await startedEngine();
    ctx.currentTime = 5;
    engine.tone({ freq: 330, duration: 0.2, delay: 0.5 });
    engine.tones([
      { freq: 262, duration: 0.3 },
      { freq: 330, duration: 0.3 },
      { wave: 'noise', freq: 0, duration: 0.1 },
    ]);
    const oscillators = ctx.of('oscillator');
    expect(oscillators).toHaveLength(3);
    expect(oscillators[0]?.startTime).toBeGreaterThan(5.5);
    expect(oscillators[0]?.startTime).toBeLessThan(5.53);
    expect(ctx.of('bufferSource')).toHaveLength(1);
    expect(ctx.sounding().every((source) => source.reaches(sfxBus))).toBe(true);
  });

  it('plays at most 24 voices of an oversized chord', async () => {
    const { engine, ctx } = await startedEngine();
    engine.tones(Array.from({ length: 40 }, () => ({ freq: 440, duration: 0.2 })));
    expect(ctx.of('oscillator')).toHaveLength(MAX_VOICES);
  });

  it('ignores unknown names, silent effects and rubbish without throwing', async () => {
    const { engine, ctx } = await startedEngine();
    expect(() => {
      engine.sfx('ui.banana' as SfxName);
      engine.sfx('ui.tap', { volume: 0 });
      engine.sfx('ui.tap', { volume: Number.NaN });
      engine.tone({ freq: Number.NaN, duration: Number.NaN });
      engine.tone(null as unknown as ToneOptions);
      engine.tones(null as unknown as ToneOptions[]);
      engine.tones([null as unknown as ToneOptions]);
    }).not.toThrow();
    expect(ctx.of('oscillator')).toHaveLength(0);
  });

  it('does not let dropped sounds use up the voice budget or the retrigger window', async () => {
    const { engine, ctx } = await startedEngine();
    engine.sfx('ui.tap', { volume: 0 });
    engine.sfx('ui.tap');
    expect(ctx.of('oscillator')).toHaveLength(sfxVoices('ui.tap').length);
  });
});

describe('audio engine: loops', () => {
  it('starts a loop on the sfx bus and hands back its handle', async () => {
    const { engine, ctx, sfxBus } = await startedEngine();
    const loop = engine.loop({
      wave: 'noise',
      volume: 0.3,
      filter: { type: 'lowpass', freq: 400 },
    });
    const [noise] = ctx.of('bufferSource');
    expect(noise?.loop).toBe(true);
    expect(noise?.reaches(sfxBus)).toBe(true);
    loop.setFilterFreq(900);
    expect(ctx.of('filter')[0]?.frequency.lastTarget?.value).toBe(900);
    loop.stop();
    ctx.advance(1);
    expect(noise?.outputs).toHaveLength(0);
  });

  it('refuses more than 8 loops at once, warns once, and recovers when loops stop', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { engine, ctx } = await startedEngine();
    const loops = Array.from({ length: MAX_LOOPS }, () => engine.loop({ freq: 100 }));
    expect(ctx.of('oscillator')).toHaveLength(MAX_LOOPS);

    const extra = engine.loop({ freq: 100 });
    engine.loop({ freq: 100 });
    expect(extra).toBe(SILENT_LOOP);
    expect(ctx.of('oscillator')).toHaveLength(MAX_LOOPS);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(() => extra.setVolume(1)).not.toThrow();

    loops[0]?.stop();
    expect(engine.loop({ freq: 100 })).not.toBe(SILENT_LOOP);
    expect(ctx.of('oscillator')).toHaveLength(MAX_LOOPS + 1);
  });

  it('starts a loop that is asked for while suspended, to be heard after resume()', async () => {
    const { engine, ctx, sfxBus } = await startedEngine();
    engine.suspend();
    vi.advanceTimersByTime(200);
    await settle();
    const loop = engine.loop({ wave: 'triangle', freq: 200 });
    loop.setVolume(0.4);
    expect(ctx.of('oscillator')).toHaveLength(1);
    expect(ctx.of('oscillator')[0]?.reaches(sfxBus)).toBe(true);
  });

  it('does not count loops against the one-shot voice limit', async () => {
    const { engine, ctx } = await startedEngine();
    for (let i = 0; i < MAX_LOOPS; i++) engine.loop({ freq: 100 });
    for (let i = 0; i < 40; i++) engine.tone({ freq: 440, duration: 2 });
    expect(ctx.of('oscillator')).toHaveLength(MAX_LOOPS + MAX_VOICES);
  });
});

describe('audio engine: setVolumes()', () => {
  it('glides the three gains to the squared settings within about 30 ms', async () => {
    const full = await fullMasterGain();
    const { engine, ctx, master, sfxBus, musicBus } = await startedEngine();
    ctx.currentTime = 3;
    engine.setVolumes({ master: 0.5, music: 0.4, sfx: 1 });

    expect(master.gain.lastTarget?.value).toBeCloseTo(0.25 * full, 9);
    expect(musicBus.gain.lastTarget?.value).toBeCloseTo(0.16, 9);
    expect(sfxBus.gain.lastTarget?.value).toBe(1);
    for (const node of [master, sfxBus, musicBus]) {
      const glide = node.gain.lastTarget;
      expect(glide?.time).toBe(3);
      // Three time constants cover 95% of the way.
      expect((glide?.timeConstant ?? 0) * 3).toBeGreaterThanOrEqual(0.02);
      expect((glide?.timeConstant ?? 0) * 3).toBeLessThanOrEqual(0.04);
      // No jumps: the value is never set directly.
      expect(node.gain.events.every((event) => event.kind === 'target')).toBe(true);
    }
  });

  it('keeps the previous setting for a value that is not a number', async () => {
    const full = await fullMasterGain();
    const { engine, master, sfxBus, musicBus } = await startedEngine();
    engine.setVolumes({ master: 0.5, music: 0.5, sfx: 0.5 });
    engine.setVolumes({ master: Number.NaN, music: 2, sfx: -1 });
    expect(master.gain.lastTarget?.value).toBeCloseTo(0.25 * full, 9);
    expect(musicBus.gain.lastTarget?.value).toBe(1);
    expect(sfxBus.gain.lastTarget?.value).toBe(0);
    expect(() =>
      engine.setVolumes(null as unknown as { master: number; music: number; sfx: number }),
    ).not.toThrow();
  });
});

describe('audio engine: music', () => {
  it('schedules about 300 ms ahead, every 100 ms', async () => {
    const { engine, ctx } = await startedEngine();
    engine.setMusic('pulse');
    const startTimes = () =>
      ctx
        .of('oscillator')
        .filter((node) => node.type !== 'sawtooth')
        .map((node) => node.startTime ?? 0);
    for (let tick = 0; tick < 100; tick++) {
      for (const time of startTimes()) expect(time).toBeLessThan(ctx.currentTime + 0.3 + 1e-9);
      ctx.advance(0.1);
      vi.advanceTimersByTime(100);
    }
    // 10 seconds of an arpeggio in 0.3 s steps, most of which play.
    expect(startTimes().length).toBeGreaterThan(20);
    expect(Math.max(...startTimes())).toBeGreaterThan(ctx.currentTime);
  });

  it('does nothing when the same bed is asked for again', async () => {
    const { engine, ctx } = await startedEngine();
    engine.setMusic('hub');
    const nodeCount = ctx.nodes.length;
    engine.setMusic('hub');
    expect(ctx.nodes).toHaveLength(nodeCount);
  });

  it('cross-fades over about 1.5 s when the bed changes', async () => {
    const { engine, ctx, musicBus } = await startedEngine();
    engine.setMusic('hub');
    run(ctx, 5);
    const outOf = (index: number) =>
      ctx.of('gain').filter((gain) => gain.outputs.includes(musicBus))[index];
    const oldPads = ctx.of('oscillator').filter((node) => node.type === 'sawtooth');
    const switchAt = ctx.currentTime;
    engine.setMusic('wonder');

    const fadeOut = outOf(0)?.gain.lastTarget;
    const fadeIn = outOf(1)?.gain.lastTarget;
    expect(fadeOut).toMatchObject({ value: 0, time: switchAt });
    expect(fadeIn).toMatchObject({ value: 1, time: switchAt });
    expect((fadeIn?.timeConstant ?? 0) * 3).toBeCloseTo(1.5, 9);
    for (const pad of oldPads) {
      expect(pad.stopTime).toBeGreaterThanOrEqual(switchAt + 1.5);
      expect(pad.stopTime).toBeLessThan(switchAt + 2);
    }

    run(ctx, 3);
    const alive = ctx.sounding('oscillator').filter((node) => node.type === 'sawtooth');
    expect(alive).toHaveLength(4);
    expect(alive.some((node) => oldPads.includes(node))).toBe(false);
  });

  it('fades out and stops scheduling for setMusic(null)', async () => {
    const { engine, ctx } = await startedEngine();
    engine.setMusic('tension');
    run(ctx, 3);
    expect(vi.getTimerCount()).toBe(1);

    engine.setMusic(null);
    expect(vi.getTimerCount()).toBe(0);
    const nodeCount = ctx.nodes.length;
    run(ctx, 5);
    expect(ctx.nodes).toHaveLength(nodeCount);
    expect(ctx.sounding()).toHaveLength(0);
  });

  it('keeps at most two beds audible when the music changes in quick succession', async () => {
    const { engine, ctx, musicBus } = await startedEngine();
    engine.setMusic('hub');
    run(ctx, 2);
    engine.setMusic('drift');
    run(ctx, 0.2);
    engine.setMusic('pulse');

    const outs = ctx.of('gain').filter((gain) => gain.outputs.includes(musicBus));
    expect(outs).toHaveLength(3);
    // The first bed, still fading, is hurried along; the second one fades normally.
    expect(outs[0]?.gain.lastTarget?.timeConstant).toBeLessThan(0.05);
    expect(outs[1]?.gain.lastTarget).toMatchObject({ value: 0 });
    expect(outs[2]?.gain.lastTarget).toMatchObject({ value: 1 });
  });

  it('ignores a track name it does not know', async () => {
    const { engine, ctx } = await startedEngine();
    engine.setMusic('hub');
    const nodeCount = ctx.nodes.length;
    expect(() => engine.setMusic('polka' as MusicTrack)).not.toThrow();
    expect(ctx.nodes).toHaveLength(nodeCount);
  });

  it('uses the seed for the notes', async () => {
    const notes = async (seed?: number) => {
      const { engine, ctx } = await startedEngine({ seed });
      engine.setMusic('hub');
      run(ctx, 30);
      return ctx
        .of('oscillator')
        .filter((node) => node.type !== 'sawtooth')
        .map((node) => node.frequency.events[0]?.value);
    };
    const first = await notes(42);
    expect(first.length).toBeGreaterThan(5);
    expect(await notes(42)).toEqual(first);
    expect(await notes(43)).not.toEqual(first);
    expect(await notes()).toEqual(await notes());
  });
});

describe('audio engine: suspend() and resume()', () => {
  it('fades the master out first and then suspends the context', async () => {
    const { engine, ctx, master } = await startedEngine();
    ctx.currentTime = 2;
    engine.suspend();
    expect(master.gain.lastTarget).toMatchObject({ value: 0, time: 2 });
    expect(ctx.suspend).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    await settle();
    expect(ctx.state).toBe('suspended');
    // Suspended on purpose: the engine must not wake the context up again.
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(engine.unlocked).toBe(true);
  });

  it('treats repeated suspend() calls as one', async () => {
    const { engine, ctx, master } = await startedEngine();
    engine.suspend();
    const events = master.gain.events.length;
    // A game loop that calls suspend() on every paused frame must not postpone it forever.
    for (let frame = 0; frame < 30; frame++) {
      vi.advanceTimersByTime(16);
      engine.suspend();
    }
    expect(master.gain.events).toHaveLength(events);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
  });

  it('resume() brings the context and the master level back', async () => {
    const full = await fullMasterGain();
    const { engine, ctx, master } = await startedEngine();
    engine.setVolumes({ master: 0.5, music: 1, sfx: 1 });
    engine.suspend();
    vi.advanceTimersByTime(200);
    await settle();

    engine.resume();
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    expect(master.gain.lastTarget?.value).toBeCloseTo(0.25 * full, 9);
    await settle();
    expect(ctx.state).toBe('running');
  });

  it('a quick resume() cancels the pending suspend', async () => {
    const { engine, ctx, master } = await startedEngine();
    const full = master.gain.value;
    engine.suspend();
    engine.resume();
    vi.advanceTimersByTime(500);
    expect(ctx.suspend).not.toHaveBeenCalled();
    expect(master.gain.lastTarget?.value).toBe(full);
    expect(ctx.state).toBe('running');
  });

  it('wakes the context again when resume() overtakes a suspend still in flight', async () => {
    const { engine, ctx } = await startedEngine();
    engine.suspend();
    vi.advanceTimersByTime(200);
    // ctx.suspend() has been called but has not finished: the state still says "running".
    expect(ctx.state).toBe('running');
    engine.resume();
    await settle();
    await settle();
    expect(ctx.state).toBe('running');
  });

  it('plays nothing while suspended', async () => {
    const { engine, ctx } = await startedEngine();
    engine.suspend();
    engine.sfx('ui.tap');
    engine.tone({ freq: 440, duration: 0.1 });
    engine.tones([{ freq: 440, duration: 0.1 }]);
    vi.advanceTimersByTime(200);
    await settle();
    engine.sfx('ui.tap');
    expect(ctx.of('oscillator')).toHaveLength(0);

    // Nothing was kept back to burst out on resume either.
    engine.resume();
    await settle();
    expect(ctx.of('oscillator')).toHaveLength(0);
  });

  it('stops scheduling music while suspended and carries on afterwards', async () => {
    const { engine, ctx } = await startedEngine();
    engine.setMusic('pulse');
    run(ctx, 2);
    engine.suspend();
    expect(vi.getTimerCount()).toBe(1); // only the delayed suspend is pending
    vi.advanceTimersByTime(200);
    await settle();
    expect(vi.getTimerCount()).toBe(0);

    const nodeCount = ctx.nodes.length;
    vi.advanceTimersByTime(5000);
    expect(ctx.nodes).toHaveLength(nodeCount);

    engine.resume();
    await settle();
    run(ctx, 2);
    expect(ctx.nodes.length).toBeGreaterThan(nodeCount);
    // Still the same bed: the pad was not restarted.
    expect(ctx.of('oscillator').filter((node) => node.type === 'sawtooth')).toHaveLength(4);
  });

  it('remembers a music change made while suspended', async () => {
    const { engine, ctx } = await startedEngine();
    engine.suspend();
    vi.advanceTimersByTime(200);
    await settle();
    engine.setMusic('wonder');
    expect(ctx.of('oscillator')).toHaveLength(0);
    engine.resume();
    await settle();
    expect(ctx.of('oscillator').length).toBeGreaterThanOrEqual(4);
  });

  it('stays silent when unlocked while suspended, until resume()', async () => {
    const full = await fullMasterGain();
    FakeAudioContext.startState = 'running';
    const engine = createAudioEngine();
    engine.setMusic('hub');
    engine.suspend();
    engine.unlock();
    const ctx = latestContext();
    const { master } = mixerOf(ctx);
    expect(master.gain.value).toBe(0);
    await settle();
    expect(ctx.state).toBe('suspended');
    expect(ctx.of('oscillator')).toHaveLength(0);

    engine.resume();
    await settle();
    expect(ctx.state).toBe('running');
    expect(master.gain.lastTarget?.value).toBe(full);
    expect(ctx.of('oscillator').length).toBeGreaterThanOrEqual(4);
  });
});

describe('audio engine: contexts stopped by the browser', () => {
  it('asks again as soon as the browser interrupts the context (a phone call on iOS)', async () => {
    const { ctx } = await startedEngine();
    ctx.setState('interrupted');
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    await settle();
    expect(ctx.state).toBe('running');
  });

  it('retries on the next unlock(), when the page becomes visible and on any gesture', async () => {
    const gestures = new EventTarget();
    vi.stubGlobal('window', gestures);
    const { engine, ctx } = await startedEngine();
    ctx.refuseResume = true;
    ctx.setState('interrupted');
    expect(ctx.resume).toHaveBeenCalledTimes(2);

    engine.unlock();
    expect(ctx.resume).toHaveBeenCalledTimes(3);

    for (const listener of platform.visibilityListeners) listener(true);
    expect(ctx.resume).toHaveBeenCalledTimes(4);

    for (const type of ['pointerup', 'touchend', 'keydown', 'click']) {
      gestures.dispatchEvent(new Event(type));
    }
    expect(ctx.resume).toHaveBeenCalledTimes(8);

    // Once it runs again the engine stops listening to the player's every tap.
    ctx.refuseResume = false;
    gestures.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(ctx.state).toBe('running');
    const calls = ctx.resume.mock.calls.length;
    gestures.dispatchEvent(new Event('pointerup'));
    gestures.dispatchEvent(new Event('keydown'));
    expect(ctx.resume).toHaveBeenCalledTimes(calls);
  });

  it('finishes unlocking on a later gesture when the first one did not count', async () => {
    const gestures = new EventTarget();
    vi.stubGlobal('window', gestures);
    const engine = createAudioEngine();
    engine.setMusic('hub');
    // unlock() from a touch pointerdown: browsers do not accept that as a gesture for audio.
    const refuse = vi.spyOn(FakeAudioContext.prototype, 'setState').mockImplementation(() => {});
    engine.unlock();
    await settle();
    const ctx = latestContext();
    expect(engine.unlocked).toBe(false);
    // The browser said "resumed" although nothing runs. Asking again on that answer would be
    // an endless loop: one request per gesture is all there may be.
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    refuse.mockRestore();

    gestures.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(engine.unlocked).toBe(true);
    expect(ctx.of('oscillator').length).toBeGreaterThanOrEqual(4);
  });

  it('pauses the music scheduler while the context is interrupted', async () => {
    const { engine, ctx } = await startedEngine();
    engine.setMusic('pulse');
    run(ctx, 1);
    ctx.refuseResume = true;
    ctx.setState('interrupted');
    expect(vi.getTimerCount()).toBe(0);
    const nodeCount = ctx.nodes.length;
    vi.advanceTimersByTime(3000);
    expect(ctx.nodes).toHaveLength(nodeCount);

    ctx.setState('running');
    expect(vi.getTimerCount()).toBe(1);
  });

  it('leaves a context alone that the game itself suspended', async () => {
    const { engine, ctx } = await startedEngine();
    engine.suspend();
    vi.advanceTimersByTime(200);
    await settle();
    const calls = ctx.resume.mock.calls.length;
    for (const listener of platform.visibilityListeners) listener(true);
    engine.unlock();
    expect(ctx.resume).toHaveBeenCalledTimes(calls);
  });

  it('suspends again if the browser wakes a context the game wanted suspended', async () => {
    const { engine, ctx } = await startedEngine();
    engine.suspend();
    vi.advanceTimersByTime(200);
    await settle();
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    ctx.setState('running');
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
  });
});

describe('audio engine: when Web Audio is missing or broken', () => {
  /** Calls every method of the engine. */
  function exercise(engine: AudioEngine): void {
    engine.unlock();
    engine.sfx('game.success');
    engine.tone({ freq: 440, duration: 0.2 });
    engine.tones([{ freq: 440, duration: 0.2 }]);
    engine.setMusic('hub');
    engine.setVolumes({ master: 1, music: 1, sfx: 1 });
    const loop = engine.loop({ wave: 'noise' });
    loop.setVolume(0.5);
    loop.stop();
    engine.suspend();
    engine.resume();
    engine.setMusic(null);
  }

  it('stays silent without an AudioContext constructor', () => {
    vi.stubGlobal('AudioContext', undefined);
    const engine = createAudioEngine();
    expect(() => exercise(engine)).not.toThrow();
    expect(engine.unlocked).toBe(false);
  });

  it('stays silent when the context cannot be created, and gives up after three tries', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    FakeAudioContext.constructorError = new Error('no audio device');
    const construct = vi.fn();
    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudioContext {
        constructor() {
          construct();
          super();
        }
      },
    );
    const engine = createAudioEngine();
    expect(() => {
      for (let i = 0; i < 10; i++) exercise(engine);
    }).not.toThrow();
    expect(construct).toHaveBeenCalledTimes(3);
    expect(engine.unlocked).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('closes a context whose mixer cannot be built and tries again later', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    FakeAudioContext.brokenNode = 'compressor';
    const engine = createAudioEngine();
    expect(() => exercise(engine)).not.toThrow();
    expect(latestContext().close).toHaveBeenCalledTimes(1);
    expect(engine.unlocked).toBe(false);

    FakeAudioContext.brokenNode = null;
    engine.unlock();
    await settle();
    expect(FakeAudioContext.instances).toHaveLength(2);
    expect(engine.unlocked).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('survives Web Audio failing in the middle of a sound', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { engine } = await startedEngine();
    FakeAudioContext.brokenNode = 'gain';
    expect(() => {
      engine.sfx('game.success');
      engine.tone({ freq: 440, duration: 0.2 });
      engine.tones([{ freq: 440, duration: 0.2 }]);
      engine.setMusic('hub');
      const loop = engine.loop({ freq: 100 });
      loop.setVolume(1);
      loop.stop();
      vi.advanceTimersByTime(1000);
    }).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('survives a resume() that throws or rejects', async () => {
    const { engine, ctx } = await startedEngine();
    ctx.resume.mockImplementation(() => Promise.reject(new Error('not allowed')));
    ctx.setState('interrupted');
    await settle();
    ctx.resume.mockImplementation(() => {
      throw new Error('InvalidStateError');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => {
      engine.unlock();
      engine.resume();
      for (const listener of platform.visibilityListeners) listener(true);
    }).not.toThrow();
  });
});

describe('createNullAudio', () => {
  it('accepts every call, plays nothing and never unlocks', () => {
    const engine = createNullAudio();
    expect(() => {
      engine.unlock();
      engine.sfx('game.success', { pitch: 3 });
      engine.tone({ freq: 440, duration: 0.2 });
      engine.tones([{ freq: 440, duration: 0.2 }]);
      engine.setMusic('hub');
      engine.setMusic(null);
      engine.setVolumes({ master: 1, music: 1, sfx: 1 });
      engine.suspend();
      engine.resume();
      const loop = engine.loop({ wave: 'noise' });
      loop.setVolume(1, 0.1);
      loop.setFreq(100);
      loop.setFilterFreq(100);
      loop.stop();
      loop.stop(1);
    }).not.toThrow();
    expect(engine.unlocked).toBe(false);
    expect(FakeAudioContext.instances).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('hands out one shared, frozen silent loop', () => {
    const engine = createNullAudio();
    expect(engine.loop({})).toBe(SILENT_LOOP);
    expect(Object.isFrozen(SILENT_LOOP)).toBe(true);
  });
});
