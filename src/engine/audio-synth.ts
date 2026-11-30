/**
 * The sound book: every sound the game can make, and the code that builds it.
 *
 * Nothing here is recorded. Each sound is a short recipe of oscillators and filtered noise that
 * the Web Audio API plays live, which keeps the download tiny and lets a game bend a sound on
 * the spot (a higher pitch for a combo, panned to where it happened).
 *
 * This file only describes and builds sounds. It never owns an AudioContext: every function is
 * handed the context and the node to play into. The engine (audio.ts) passes the live context;
 * a test can pass an OfflineAudioContext and inspect the rendered samples.
 *
 * Musical ground rule: every effect uses notes of the C major pentatonic scale (C D E G A) and
 * every music bed stays on the white keys (C major / A minor). Any effect is therefore in tune
 * with any bed, whenever it happens to play.
 *
 * Reading order: notes -> one voice -> sound effects -> loops -> music beds.
 */

import type {
  FilterOptions,
  LoopHandle,
  LoopOptions,
  MusicTrack,
  Rng,
  SfxName,
  SfxOptions,
  ToneOptions,
  WaveShape,
} from './api';
import { clamp } from './math';
import { createRng } from './rng';

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

const SEMITONES_ABOVE_C: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const NOTE_NAME = /^([A-G])([#b]?)(-?\d+)$/;

/** Frequency in Hz of a MIDI note number: 69 is A4 (440 Hz) and +12 is one octave up. */
export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/**
 * MIDI number of a note name such as "C4" (middle C, 60), "F#5" or "Bb3".
 * Throws on a name it cannot read, so a typo in a recipe fails loudly instead of playing 0 Hz.
 */
export function noteToMidi(name: string): number {
  const match = NOTE_NAME.exec(name);
  const semitones = match ? SEMITONES_ABOVE_C[match[1] ?? ''] : undefined;
  if (!match || semitones === undefined) throw new Error(`Unknown note name "${name}"`);
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  return (Number(match[3]) + 1) * 12 + semitones + accidental;
}

/** Frequency in Hz of a note name such as "A4" (440). Recipes use names: they read like music. */
export function noteFreq(name: string): number {
  return midiToFreq(noteToMidi(name));
}

/** The factor that moves a frequency by a number of semitones (12 doubles it, -12 halves it). */
export function semitoneRatio(semitones: number): number {
  return 2 ** (semitones / 12);
}

// ---------------------------------------------------------------------------
// One voice
// ---------------------------------------------------------------------------

const DEFAULT_TONE_VOLUME = 0.5;
const DEFAULT_ATTACK = 0.005;
const DEFAULT_RELEASE = 0.08;
/** Fades shorter than this are heard as a click. */
const MIN_FADE = 0.001;
/** Longest single tone. A typo such as `duration: 600` must not hold a voice for ten minutes. */
const MAX_TONE_SECONDS = 20;
/** A voice below this level is inaudible and not worth building. */
const SILENT = 0.0005;
const MIN_FREQ = 20;
const MAX_FREQ = 20000;
/** Largest pitch shift a sound effect accepts, in semitones. */
const MAX_PITCH_SHIFT = 36;

/**
 * The release is an exponential fade (it sounds like a string ringing out). This many "time
 * constants" fit into the release time, which puts the sound about 52 dB down, as good as
 * silent, when its `duration` is over.
 */
const RELEASE_TIME_CONSTANTS = 6;

/**
 * Loudness correction per wave shape, so that the same `volume` sounds roughly equally loud for
 * every wave. Buzzy waves (square, sawtooth) and noise carry far more energy than a sine of the
 * same height, most of it where ears are most sensitive.
 */
const WAVE_TRIM: Readonly<Record<WaveShape, number>> = {
  sine: 1,
  triangle: 1,
  square: 0.4,
  sawtooth: 0.5,
  noise: 0.7,
};

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function tuned(freq: number, pitchRatio: number): number {
  return clamp(freq * pitchRatio, MIN_FREQ, MAX_FREQ);
}

/**
 * How long after the nominal end the source keeps running. The fade continues during this
 * tail, so that switching the source off happens at a level nobody can hear.
 */
function tail(release: number): number {
  return clamp(release * 0.3, 0.02, 0.25);
}

function toneStart(tone: ToneOptions, when: number): number {
  return Math.max(0, finiteOr(when, 0) + Math.max(0, finiteOr(tone.delay, 0)));
}

function toneLength(tone: ToneOptions): number {
  return clamp(finiteOr(tone.duration, 0), 0, MAX_TONE_SECONDS);
}

function toneAttack(tone: ToneOptions, length: number): number {
  return clamp(finiteOr(tone.attack, DEFAULT_ATTACK), MIN_FADE, length);
}

function toneRelease(tone: ToneOptions, length: number): number {
  return clamp(finiteOr(tone.release, DEFAULT_RELEASE), MIN_FADE, length);
}

/**
 * The context time at which a tone scheduled at `when` has completely finished, fade included.
 * The engine uses it to know how many voices are sounding without asking the audio nodes.
 */
export function toneEnd(tone: ToneOptions, when: number): number {
  const length = toneLength(tone);
  return toneStart(tone, when) + length + tail(toneRelease(tone, length));
}

// --- White noise -----------------------------------------------------------

const NOISE_SECONDS = 2;
const NOISE_SEED = 0x5eed;
/** Each noise player starts this much further into the buffer, so no two sound identical. */
const NOISE_STRIDE_SECONDS = 0.61803;

interface NoiseBank {
  readonly buffer: AudioBuffer;
  /** How many noise players have started; decides where the next one starts reading. */
  uses: number;
}

const noiseBanks = new WeakMap<BaseAudioContext, NoiseBank>();

function noiseBank(ctx: BaseAudioContext): NoiseBank {
  let bank = noiseBanks.get(ctx);
  if (!bank) {
    const buffer = ctx.createBuffer(1, Math.ceil(NOISE_SECONDS * ctx.sampleRate), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    const rng = createRng(NOISE_SEED);
    for (let i = 0; i < samples.length; i++) samples[i] = rng.next() * 2 - 1;
    bank = { buffer, uses: 0 };
    noiseBanks.set(ctx, bank);
  }
  return bank;
}

/** Creates a looping noise player. Every one starts reading at a different place in the buffer. */
function noiseSource(ctx: BaseAudioContext, when: number): AudioBufferSourceNode {
  const bank = noiseBank(ctx);
  const source = ctx.createBufferSource();
  source.buffer = bank.buffer;
  source.loop = true;
  source.start(when, (bank.uses * NOISE_STRIDE_SECONDS) % NOISE_SECONDS);
  bank.uses += 1;
  return source;
}

/**
 * Two seconds of white noise, generated once per audio context and shared by every noise voice.
 *
 * It is filled from a seeded generator, never the browser's own, so a sound renders to the same
 * samples on every run. The engine calls this while unlocking, which moves the one-off cost of
 * filling the buffer away from the first sound that needs it.
 */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  return noiseBank(ctx).buffer;
}

// --- Building a voice -------------------------------------------------------

/**
 * Builds and schedules the nodes of one voice:
 *
 *   source (oscillator or noise) -> [filter] -> gain (volume envelope) -> [panner] -> destination
 *
 * `pitchRatio`, `volumeScale` and `panShift` let a sound effect transpose, soften and move all of
 * its voices without creating changed copies of the recipe.
 */
function playVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  tone: ToneOptions,
  when: number,
  pitchRatio: number,
  volumeScale: number,
  panShift: number,
): void {
  const wave: WaveShape = tone.wave ?? 'sine';
  const length = toneLength(tone);
  const pan = clamp(finiteOr(tone.pan, 0) + panShift, -1, 1);
  const panned = pan !== 0 && typeof ctx.createStereoPanner === 'function';
  // A panner plays a centred sound 3 dB quieter than no panner at all (that is how equal-power
  // panning works). Making up for it keeps a sound equally loud whether or not a game pans it.
  const panMakeup = panned ? Math.SQRT2 : 1;
  // A volume that is not a number is a bug in the caller: stay silent instead of guessing.
  const volume = tone.volume === undefined ? DEFAULT_TONE_VOLUME : finiteOr(tone.volume, 0);
  const peak = clamp(volume, 0, 1) * volumeScale * WAVE_TRIM[wave] * panMakeup;
  // Written as "not greater than" so that NaN (an unknown wave, a broken number) also bails out.
  if (!(length > 0) || !(peak > SILENT)) return;

  let attack = toneAttack(tone, length);
  let release = toneRelease(tone, length);
  if (attack + release > length) {
    const squeeze = length / (attack + release);
    attack *= squeeze;
    release *= squeeze;
  }
  const start = toneStart(tone, when);
  const end = start + length;
  const attackEnd = start + attack;
  // Never before the attack has finished: rounding could otherwise put the fade a hair too
  // early, and Web Audio would then replace the attack with a click.
  const releaseStart = Math.max(attackEnd, end - release);
  const stopAt = end + tail(release);

  let source: AudioScheduledSourceNode;
  if (wave === 'noise') {
    source = noiseSource(ctx, start);
  } else {
    const freq = finiteOr(tone.freq, 0);
    if (!(freq > 0)) return;
    const oscillator = ctx.createOscillator();
    oscillator.type = wave;
    // Set the plain value too: engines use it for the first samples before the event applies.
    oscillator.frequency.value = tuned(freq, pitchRatio);
    oscillator.frequency.setValueAtTime(tuned(freq, pitchRatio), start);
    const freqEnd = finiteOr(tone.freqEnd, 0);
    if (freqEnd > 0) {
      oscillator.frequency.exponentialRampToValueAtTime(tuned(freqEnd, pitchRatio), end);
    }
    oscillator.start(start);
    source = oscillator;
  }
  source.stop(stopAt);

  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, attackEnd);
  gain.gain.setTargetAtTime(0, releaseStart, release / RELEASE_TIME_CONSTANTS);

  let filter: BiquadFilterNode | null = null;
  const shape = tone.filter;
  const cutoff = shape ? finiteOr(shape.freq, 0) : 0;
  if (shape && cutoff > 0) {
    filter = ctx.createBiquadFilter();
    filter.type = shape.type;
    // Web Audio reads Q as a plain Q for bandpass but as decibels of resonance for the others.
    filter.Q.value = clamp(finiteOr(shape.q, shape.type === 'bandpass' ? 1 : 0), 0.0001, 30);
    filter.frequency.value = tuned(cutoff, pitchRatio);
    filter.frequency.setValueAtTime(tuned(cutoff, pitchRatio), start);
    const cutoffEnd = finiteOr(shape.freqEnd, 0);
    if (cutoffEnd > 0) {
      filter.frequency.exponentialRampToValueAtTime(tuned(cutoffEnd, pitchRatio), end);
    }
  }

  let panner: StereoPannerNode | null = null;
  if (panned) {
    panner = ctx.createStereoPanner();
    panner.pan.value = pan;
  }

  if (filter) {
    source.connect(filter);
    filter.connect(gain);
  } else {
    source.connect(gain);
  }
  if (panner) {
    gain.connect(panner);
    panner.connect(destination);
  } else {
    gain.connect(destination);
  }

  // Without this the finished nodes would stay wired to the mixer for the whole session.
  source.onended = () => {
    source.disconnect();
    if (filter) filter.disconnect();
    gain.disconnect();
    if (panner) panner.disconnect();
  };
}

/**
 * Schedules one synthesized voice on any audio context.
 *
 * The voice starts at `when + tone.delay` (seconds on the context's clock), rises to
 * `tone.volume` within the attack time, holds, and then rings out exponentially so that it is
 * silent when `tone.duration` is over. All nodes disconnect themselves when the voice ends.
 *
 * Unusable numbers (NaN, negative lengths, zero volume) silently produce no sound.
 */
export function scheduleTone(
  ctx: BaseAudioContext,
  destination: AudioNode,
  tone: ToneOptions,
  when: number,
): void {
  playVoice(ctx, destination, tone, when, 1, 1, 0);
}

// ---------------------------------------------------------------------------
// Sound effects
// ---------------------------------------------------------------------------

// Small builders that keep the recipes below short. Each returns plain ToneOptions.

/** Shorthand for one voice: wave, pitch, length, volume, then anything else by name. */
function voice(
  wave: WaveShape,
  freq: number,
  duration: number,
  volume: number,
  extra: Partial<ToneOptions> = {},
): ToneOptions {
  return { wave, freq, duration, volume, ...extra };
}

/** A struck note: at full level almost at once, then ringing out for the rest of its length. */
function ping(
  wave: WaveShape,
  freq: number,
  duration: number,
  volume: number,
  extra: Partial<ToneOptions> = {},
): ToneOptions {
  const attack = extra.attack ?? 0.002;
  return { wave, freq, duration, volume, attack, release: duration - attack, ...extra };
}

/** A plucked note: a triangle wave whose brightness fades while it rings. */
function pluck(note: string, delay: number, duration: number, volume: number): ToneOptions {
  const freq = noteFreq(note);
  const filter: FilterOptions = {
    type: 'lowpass',
    freq: Math.min(freq * 5, 5000),
    freqEnd: freq * 1.5,
  };
  return ping('triangle', freq, duration, volume, { delay, attack: 0.004, filter });
}

/** A small bell: a pure tone plus a quieter, shorter one an octave above (the "ting"). */
function bell(note: string, delay: number, duration: number, volume: number): ToneOptions[] {
  const freq = noteFreq(note);
  return [
    ping('sine', freq, duration, volume, { delay, attack: 0.004 }),
    ping('sine', freq * 2, duration * 0.5, volume * 0.22, { delay, attack: 0.003 }),
  ];
}

/** A tiny high glint, used for sparkle tails. */
function glint(note: string, delay: number, volume: number, pan: number): ToneOptions {
  return ping('sine', noteFreq(note), 0.26, volume, { delay, pan, attack: 0.003 });
}

/** A burst of filtered noise: clicks, thumps and whooshes. */
function burst(
  duration: number,
  volume: number,
  filter: FilterOptions,
  attack = 0.002,
  release = duration - attack,
): ToneOptions {
  return { wave: 'noise', freq: 0, duration, volume, attack, release, filter };
}

/** An even beep with soft edges, used by the two warning sounds. */
function beep(
  wave: WaveShape,
  note: string,
  delay: number,
  duration: number,
  volume: number,
): ToneOptions {
  return voice(wave, noteFreq(note), duration, volume, {
    delay,
    attack: 0.01,
    release: duration * 0.5,
  });
}

/** One urgent beep: a brighter wave than the calm one, with a quiet fifth above it. */
function urgentBeep(delay: number): ToneOptions[] {
  return [beep('triangle', 'A5', delay, 0.1, 0.32), beep('sine', 'E6', delay, 0.1, 0.1)];
}

/** A dull, low knock. The lowpassed square keeps some body on small phone speakers. */
function thud(delay: number, volume: number): ToneOptions {
  const filter: FilterOptions = { type: 'lowpass', freq: 1200, freqEnd: 450 };
  return ping('square', 220, 0.11, volume, {
    freqEnd: 150,
    delay,
    attack: 0.004,
    release: 0.1,
    filter,
  });
}

/** A soft, muffled note that droops from one pitch to another: sighs and "uh-oh"s. */
function droop(
  from: string,
  to: string,
  duration: number,
  volume: number,
  extra: Partial<ToneOptions>,
): ToneOptions {
  const freq = noteFreq(from);
  const filter: FilterOptions = { type: 'lowpass', freq: freq * 3.4, freqEnd: freq * 1.7 };
  return voice('triangle', freq, duration, volume, { freqEnd: noteFreq(to), filter, ...extra });
}

/** One note of the medal chord: a sawtooth behind a lowpass that opens, like soft brass. */
function fanfare(note: string, delay: number): ToneOptions {
  const freq = noteFreq(note);
  const filter: FilterOptions = { type: 'lowpass', freq: freq * 1.5, freqEnd: freq * 4 };
  return voice('sawtooth', freq, 0.82, 0.34, { delay, attack: 0.03, release: 0.5, filter });
}

/** The tiny rising blip shared by game.collect and game.bonus. */
const COLLECT_BLIP = voice('sine', 880, 0.09, 0.25, {
  freqEnd: 1320,
  attack: 0.003,
  release: 0.05,
});

/**
 * The recipe of every built-in effect: a list of voices in exactly the format games pass to
 * `audio.tones()`. To change how an effect sounds, change its numbers here.
 *
 * Loudness is balanced so that no effect jumps out. The levels were tuned by rendering every
 * effect and measuring it (peaks of roughly 0.25 to 0.45 at full volume); a unit test adds up
 * the envelopes of each recipe to catch a volume that gets out of line.
 */
const SFX: Readonly<Record<SfxName, readonly ToneOptions[]>> = {
  // Very short soft "tok" with a faint tick on top.
  'ui.tap': [
    ping('sine', 740, 0.07, 0.3, { freqEnd: 520 }),
    ping('triangle', 1480, 0.03, 0.06, { attack: 0.001 }),
  ],
  // The same gesture, lower: "going back" sounds like stepping down.
  'ui.back': [
    ping('sine', 520, 0.085, 0.32, { freqEnd: 350 }),
    ping('triangle', 1040, 0.03, 0.05, { attack: 0.001 }),
  ],
  // Two-step tick, like a switch travelling and landing.
  'ui.toggle': [ping('sine', 880, 0.04, 0.3), ping('sine', 1175, 0.06, 0.3, { delay: 0.065 })],
  // Airy sweep upwards: something unfolds.
  'ui.open': [
    burst(0.2, 0.75, { type: 'bandpass', freq: 500, freqEnd: 2800, q: 1.2 }, 0.04, 0.14),
    voice('sine', 330, 0.18, 0.14, { freqEnd: 660, attack: 0.03, release: 0.12 }),
  ],
  // The mirror image: it folds away.
  'ui.close': [
    burst(0.2, 0.42, { type: 'bandpass', freq: 2800, freqEnd: 500, q: 1.2 }, 0.02, 0.16),
    voice('sine', 660, 0.18, 0.14, { freqEnd: 330, attack: 0.02, release: 0.14 }),
  ],
  // Dull double knock: clearly "no", never alarming.
  'ui.error': [thud(0, 0.8), thud(0.14, 0.72)],

  // Quick rising three-note figure: C - E - G.
  'game.start': [
    pluck('C5', 0, 0.2, 0.26),
    pluck('E5', 0.085, 0.2, 0.26),
    pluck('G5', 0.17, 0.42, 0.26),
    ...bell('G5', 0.17, 0.42, 0.1),
  ],
  // The "upbeat chime": a bright C major arpeggio with a sparkle tail.
  'game.success': [
    ...bell('C5', 0, 0.3, 0.26),
    ...bell('E5', 0.075, 0.3, 0.26),
    ...bell('G5', 0.15, 0.34, 0.26),
    ...bell('C6', 0.225, 0.62, 0.28),
    glint('E6', 0.38, 0.07, -0.4),
    glint('G6', 0.47, 0.06, 0.4),
    glint('C7', 0.56, 0.05, -0.3),
    glint('G6', 0.65, 0.04, 0.3),
  ],
  // A soft sigh: two notes that droop, resting on a low thud. Sympathetic, not punishing.
  'game.failure': [
    droop('A4', 'G#4', 0.32, 0.28, { attack: 0.03, release: 0.2 }),
    droop('F4', 'D4', 0.6, 0.28, { delay: 0.27, attack: 0.03, release: 0.45 }),
    ping('triangle', noteFreq('D3'), 0.4, 0.24, {
      freqEnd: noteFreq('G2'),
      delay: 0.27,
      attack: 0.006,
    }),
  ],
  // Two-note chime, a fifth apart.
  'game.milestone': [...bell('G5', 0, 0.3, 0.26), ...bell('D6', 0.12, 0.6, 0.26)],
  // Tiny rising blip. The pitch option moves it up a scale for combos.
  'game.collect': [COLLECT_BLIP],
  // The collect blip followed by a sparkle.
  'game.bonus': [
    COLLECT_BLIP,
    glint('G6', 0.08, 0.1, -0.3),
    glint('C7', 0.15, 0.08, 0.3),
    glint('E7', 0.22, 0.05, -0.2),
  ],
  // Short thump: a crack of noise that closes down over a falling knock.
  'game.hit': [
    burst(0.14, 0.78, { type: 'bandpass', freq: 1200, freqEnd: 250, q: 0.7 }),
    ping('triangle', 330, 0.09, 0.24, { freqEnd: 150 }),
    ping('sine', 150, 0.14, 0.22, { freqEnd: 60, release: 0.12 }),
  ],
  // Clock tick.
  'game.tick': [
    burst(0.02, 0.9, { type: 'bandpass', freq: 2600, q: 2.5 }, 0.001),
    ping('triangle', 1000, 0.03, 0.22, { attack: 0.001 }),
  ],
  // Satisfying latch: a click, a wooden clunk and a short confirming tone.
  'game.lock': [
    burst(0.025, 0.5, { type: 'bandpass', freq: 1800, q: 2 }, 0.001),
    ping('triangle', 300, 0.07, 0.36, { freqEnd: 190 }),
    ...bell('C6', 0.035, 0.22, 0.24),
  ],
  // Rising whoosh over a growing rumble, with a faint tone that climbs two octaves.
  'game.launch': [
    burst(1, 0.68, { type: 'bandpass', freq: 300, freqEnd: 3400, q: 0.6 }, 0.55, 0.4),
    voice('sawtooth', 55, 1, 0.34, {
      freqEnd: 110,
      attack: 0.2,
      release: 0.5,
      filter: { type: 'lowpass', freq: 500, freqEnd: 1600 },
    }),
    voice('triangle', 110, 0.95, 0.14, { freqEnd: 440, attack: 0.4, release: 0.4 }),
  ],

  // Calm two-beep attention tone.
  'warn.low': [beep('sine', 'E5', 0, 0.15, 0.27), beep('sine', 'E5', 0.21, 0.15, 0.27)],
  // The urgent sound for low resources: three quick, brighter, higher beeps.
  'warn.critical': [...urgentBeep(0), ...urgentBeep(0.13), ...urgentBeep(0.26)],
  // Soft glassy ding: a high pure tone with a faint, slightly out-of-tune overtone like glass.
  'info.fact': [
    ping('sine', noteFreq('E6'), 0.7, 0.24, { attack: 0.004 }),
    ping('sine', noteFreq('E5'), 0.5, 0.08, { attack: 0.006 }),
    ping('sine', noteFreq('E6') * 2.76, 0.22, 0.03),
  ],

  // Two bright rising pairs: "correct!".
  'quiz.right': [
    pluck('C5', 0, 0.16, 0.16),
    pluck('E5', 0, 0.16, 0.16),
    ...bell('G5', 0.1, 0.4, 0.15),
    ...bell('C6', 0.1, 0.4, 0.15),
  ],
  // A soft "uh-oh": two dull notes stepping down.
  'quiz.wrong': [
    droop('G4', 'G4', 0.14, 0.36, { attack: 0.006, release: 0.1 }),
    droop('E4', 'Eb4', 0.3, 0.36, { delay: 0.15, attack: 0.006, release: 0.26 }),
  ],

  // Short fanfare: three pickup notes into a held, blooming C major chord and a sparkle.
  medal: [
    pluck('G4', 0, 0.14, 0.3),
    pluck('C5', 0.11, 0.14, 0.3),
    pluck('E5', 0.22, 0.14, 0.3),
    fanfare('C5', 0.34),
    fanfare('E5', 0.34),
    fanfare('G5', 0.34),
    ...bell('C6', 0.34, 0.8, 0.22),
    glint('E6', 0.62, 0.06, -0.4),
    glint('G6', 0.74, 0.05, 0.4),
    glint('C7', 0.86, 0.04, 0.2),
  ],
};

// Every play of an effect uses these same objects. Frozen, so that code which tries to tweak a
// recipe in place fails on the spot instead of quietly changing the sound for everyone.
for (const voices of Object.values(SFX)) {
  for (const tone of voices) {
    if (tone.filter) Object.freeze(tone.filter);
    Object.freeze(tone);
  }
  Object.freeze(voices);
}

const NO_VOICES: readonly ToneOptions[] = Object.freeze([]);

/** Every built-in sound effect name, for menus, tests and sound-check screens. */
export const SFX_NAMES: readonly SfxName[] = Object.freeze(Object.keys(SFX) as SfxName[]);

/**
 * The voices that make up a built-in effect (empty for an unknown name). They are frozen: to
 * build a variation, copy a voice (`{ ...voice, volume: 0.2 }`) and play it with `tones()`.
 */
export function sfxVoices(name: SfxName): readonly Readonly<ToneOptions>[] {
  return SFX[name] ?? NO_VOICES;
}

/** Length of a built-in effect in seconds, from its start until its last voice has faded out. */
export function sfxDuration(name: SfxName): number {
  const voices = sfxVoices(name);
  let longest = 0;
  for (let i = 0; i < voices.length; i++) {
    const voice = voices[i];
    if (voice) longest = Math.max(longest, toneEnd(voice, 0));
  }
  return longest;
}

/**
 * Schedules a built-in sound effect on any audio context, starting at `when` (seconds on the
 * context's clock).
 *
 * Options: `volume` scales the whole effect, `pitch` transposes it in semitones (filters move
 * along, so the character stays the same) and `pan` shifts it left or right.
 */
export function scheduleSfx(
  ctx: BaseAudioContext,
  destination: AudioNode,
  name: SfxName,
  when: number,
  options?: SfxOptions,
): void {
  const voices = sfxVoices(name);
  const volume = options?.volume === undefined ? 1 : clamp(finiteOr(options.volume, 0), 0, 1);
  const pitchRatio = semitoneRatio(
    clamp(finiteOr(options?.pitch, 0), -MAX_PITCH_SHIFT, MAX_PITCH_SHIFT),
  );
  const pan = clamp(finiteOr(options?.pan, 0), -1, 1);
  for (let i = 0; i < voices.length; i++) {
    const voice = voices[i];
    if (voice) playVoice(ctx, destination, voice, when, pitchRatio, volume, pan);
  }
}

// ---------------------------------------------------------------------------
// Loops
// ---------------------------------------------------------------------------

const DEFAULT_LOOP_FREQ = 110;
const DEFAULT_LOOP_VOLUME = 0.25;
const DEFAULT_LOOP_FADE_IN = 0.15;
const DEFAULT_LOOP_FADE_OUT = 0.12;
const DEFAULT_LOOP_RAMP = 0.05;
/** Shortest change of a running loop; anything faster clicks. */
const MIN_LOOP_RAMP = 0.005;
const MAX_LOOP_RAMP = 30;

/**
 * Turns "be there within `seconds`" into the time constant setTargetAtTime() wants. The value
 * glides towards its target and has covered 95% of the way after `seconds`.
 */
function glide(seconds: number | undefined, fallback: number): number {
  return clamp(finiteOr(seconds, fallback), MIN_LOOP_RAMP, MAX_LOOP_RAMP) / 3;
}

/**
 * A continuous sound (engine hum, wind, alarm drone) that a game shapes while it plays.
 *
 * The voice is created "on paper" first and only becomes audio nodes when start() is called.
 * That is what lets a game ask for a loop before the browser has unlocked audio: the handle
 * remembers every change, and the engine starts it as soon as it can.
 *
 * Every change glides instead of jumping, so nothing clicks. All methods are safe to call at
 * any time, including after stop().
 */
export class LoopVoice implements LoopHandle {
  private readonly wave: WaveShape;
  private readonly filterShape: FilterOptions | undefined;
  private readonly fadeIn: number;
  private volume: number;
  private freq: number;
  private filterFreq: number;

  private ctx: BaseAudioContext | null = null;
  private source: AudioScheduledSourceNode | null = null;
  private level: AudioParam | null = null;
  private pitch: AudioParam | null = null;
  private cutoff: AudioParam | null = null;
  private ended = false;

  /**
   * @param options What to play. Left-out values default to a sine wave at 110 Hz with volume
   *   0.25 and a fade-in of 0.15 s. A filter's `freqEnd` has no meaning for a loop and is ignored.
   */
  constructor(options: LoopOptions = {}) {
    this.wave = options.wave !== undefined && options.wave in WAVE_TRIM ? options.wave : 'sine';
    this.filterShape = options.filter;
    this.fadeIn = finiteOr(options.fadeIn, DEFAULT_LOOP_FADE_IN);
    this.volume = clamp(finiteOr(options.volume, DEFAULT_LOOP_VOLUME), 0, 1);
    this.freq = clamp(finiteOr(options.freq, DEFAULT_LOOP_FREQ), MIN_FREQ, MAX_FREQ);
    this.filterFreq = clamp(finiteOr(options.filter?.freq, 1000), MIN_FREQ, MAX_FREQ);
  }

  /** True once stop() has been called. A stopped loop never sounds again. */
  get stopped(): boolean {
    return this.ended;
  }

  /** True once start() has built the audio nodes. */
  get started(): boolean {
    return this.ctx !== null;
  }

  /**
   * Builds the nodes and fades the loop in, using the latest volume and frequencies. Does
   * nothing when the loop was already started or stopped.
   */
  start(ctx: BaseAudioContext, destination: AudioNode): void {
    if (this.ended || this.ctx) return;
    this.ctx = ctx;
    const now = ctx.currentTime;

    let source: AudioScheduledSourceNode;
    if (this.wave === 'noise') {
      source = noiseSource(ctx, now);
    } else {
      const oscillator = ctx.createOscillator();
      oscillator.type = this.wave;
      oscillator.frequency.value = this.freq;
      oscillator.start(now);
      this.pitch = oscillator.frequency;
      source = oscillator;
    }

    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(this.volume * WAVE_TRIM[this.wave], now, glide(this.fadeIn, 0));
    this.level = gain.gain;

    let filter: BiquadFilterNode | null = null;
    const shape = this.filterShape;
    if (shape) {
      filter = ctx.createBiquadFilter();
      filter.type = shape.type;
      filter.Q.value = clamp(finiteOr(shape.q, shape.type === 'bandpass' ? 1 : 0), 0.0001, 30);
      filter.frequency.value = this.filterFreq;
      this.cutoff = filter.frequency;
      source.connect(filter);
      filter.connect(gain);
    } else {
      source.connect(gain);
    }
    gain.connect(destination);

    source.onended = () => {
      source.disconnect();
      if (filter) filter.disconnect();
      gain.disconnect();
    };
    this.source = source;
  }

  /** Changes the loudness (0..1), gliding there within `rampSeconds` (default 0.05). */
  setVolume(volume: number, rampSeconds?: number): void {
    if (this.ended) return;
    const next = clamp(finiteOr(volume, this.volume), 0, 1);
    if (next === this.volume) return;
    this.volume = next;
    if (this.ctx && this.level) {
      const target = next * WAVE_TRIM[this.wave];
      this.level.setTargetAtTime(
        target,
        this.ctx.currentTime,
        glide(rampSeconds, DEFAULT_LOOP_RAMP),
      );
    }
  }

  /** Changes the pitch in Hz, gliding there within `rampSeconds`. No effect on noise. */
  setFreq(freq: number, rampSeconds?: number): void {
    if (this.ended) return;
    const next = clamp(finiteOr(freq, this.freq), MIN_FREQ, MAX_FREQ);
    if (next === this.freq) return;
    this.freq = next;
    if (this.ctx && this.pitch) {
      this.pitch.setTargetAtTime(next, this.ctx.currentTime, glide(rampSeconds, DEFAULT_LOOP_RAMP));
    }
  }

  /** Moves the filter cutoff in Hz, gliding there within `rampSeconds`. Needs a filter. */
  setFilterFreq(freq: number, rampSeconds?: number): void {
    if (this.ended) return;
    const next = clamp(finiteOr(freq, this.filterFreq), MIN_FREQ, MAX_FREQ);
    if (next === this.filterFreq) return;
    this.filterFreq = next;
    if (this.ctx && this.cutoff) {
      this.cutoff.setTargetAtTime(
        next,
        this.ctx.currentTime,
        glide(rampSeconds, DEFAULT_LOOP_RAMP),
      );
    }
  }

  /** Fades out within `fadeSeconds` (default 0.12) and frees the voice. Safe to call twice. */
  stop(fadeSeconds?: number): void {
    if (this.ended) return;
    this.ended = true;
    if (!this.ctx || !this.source || !this.level) return;
    const fade = clamp(finiteOr(fadeSeconds, DEFAULT_LOOP_FADE_OUT), MIN_LOOP_RAMP, MAX_LOOP_RAMP);
    const now = this.ctx.currentTime;
    this.level.setTargetAtTime(0, now, fade / RELEASE_TIME_CONSTANTS);
    this.source.stop(now + fade + tail(fade));
  }
}

// ---------------------------------------------------------------------------
// Music beds
// ---------------------------------------------------------------------------

/**
 * The recipe of one ambient bed. A bed has two layers:
 * - a pad: a few sawtooth oscillators behind a lowpass filter, holding one chord at a time and
 *   swelling like slow breathing;
 * - plucks: single soft notes on a rhythmic grid, each one played or skipped by a dice roll.
 */
interface BedRecipe {
  /** Seconds between two pluck opportunities: the rhythmic grid of the bed. */
  readonly stepSeconds: number;
  /** How many grid steps each chord lasts. */
  readonly stepsPerChord: number;
  /** The chord loop. Each chord holds one frequency in Hz per pad oscillator, low to high. */
  readonly chords: readonly (readonly number[])[];
  /** Lowpass cutoff of the pad in Hz: low is dark and distant, high is bright. */
  readonly padCutoff: number;
  /** Loudness of the pad at the top of its swell. */
  readonly padLevel: number;
  /** 0..1: how much of the pad sinks away before each chord change. */
  readonly swell: number;
  /** Speed in Hz of an extra slow volume pulse on the pad; 0 for none. */
  readonly pulseHz: number;
  /** 'wander' strolls up and down `pluckNotes`; 'arpeggio' steps through the current chord. */
  readonly pluckStyle: 'wander' | 'arpeggio';
  /** The notes (Hz, low to high) a wandering pluck may land on. */
  readonly pluckNotes: readonly number[];
  /** Chance (0..1) that a grid step plays a pluck. */
  readonly pluckChance: number;
  readonly pluckWave: 'sine' | 'triangle';
  /** How long a pluck rings, in seconds. */
  readonly pluckSeconds: number;
  readonly pluckLevel: number;
  /** 0..1: how much of each pluck is sent into the echo. */
  readonly echo: number;
}

/** Turns "C3 G3 D4" into frequencies, so recipes can be written as note names. */
function notes(names: string): number[] {
  return names.split(' ').map(noteFreq);
}

const BEDS: Readonly<Record<MusicTrack, BedRecipe>> = {
  // Warm and inviting: C - Am - F - G with unhurried plucks in the middle register.
  hub: {
    stepSeconds: 0.5,
    stepsPerChord: 16,
    chords: [
      notes('C3 G3 D4 E4'),
      notes('A2 G3 C4 E4'),
      notes('F2 A3 C4 E4'),
      notes('G2 G3 C4 D4'),
    ],
    padCutoff: 1000,
    padLevel: 0.072,
    swell: 0.35,
    pulseHz: 0,
    pluckStyle: 'wander',
    pluckNotes: notes('C4 D4 E4 G4 A4 C5 D5 E5 G5 A5'),
    pluckChance: 0.38,
    pluckWave: 'triangle',
    pluckSeconds: 1.4,
    pluckLevel: 0.12,
    echo: 0.3,
  },
  // Sparse and calm: open, unresolved chords far apart, with a rare high note echoing away.
  drift: {
    stepSeconds: 1.6,
    stepsPerChord: 8,
    chords: [notes('A2 E3 B3 E4'), notes('F2 C3 A3 E4'), notes('G2 D3 A3 E4')],
    padCutoff: 800,
    padLevel: 0.075,
    swell: 0.5,
    pulseHz: 0,
    pluckStyle: 'wander',
    pluckNotes: notes('A4 C5 D5 E5 G5 A5 C6 D6 E6'),
    pluckChance: 0.28,
    pluckWave: 'sine',
    pluckSeconds: 3.2,
    pluckLevel: 0.105,
    echo: 0.5,
  },
  // Focus and action: a steady, gentle arpeggio through Am - F - C - G.
  pulse: {
    stepSeconds: 0.3,
    stepsPerChord: 16,
    chords: [
      notes('A2 E3 G3 C4'),
      notes('F2 E3 A3 C4'),
      notes('C3 E3 G3 D4'),
      notes('G2 D3 G3 D4'),
    ],
    padCutoff: 900,
    padLevel: 0.058,
    swell: 0.25,
    pulseHz: 0,
    pluckStyle: 'arpeggio',
    pluckNotes: [],
    pluckChance: 0.82,
    pluckWave: 'triangle',
    pluckSeconds: 0.5,
    pluckLevel: 0.115,
    echo: 0.2,
  },
  // Darker: a low A that never moves under shifting, uneasy chords, slowly pulsing.
  tension: {
    stepSeconds: 1.2,
    stepsPerChord: 8,
    chords: [
      notes('A2 E3 B3 C4'),
      notes('A2 F3 A3 C4'),
      notes('A2 F3 B3 D4'),
      notes('A2 E3 A3 B3'),
    ],
    padCutoff: 700,
    padLevel: 0.09,
    swell: 0.3,
    pulseHz: 0.4,
    pluckStyle: 'wander',
    pluckNotes: notes('A3 C4 D4 E4 G4 A4 C5 D5 E5'),
    pluckChance: 0.3,
    pluckWave: 'triangle',
    pluckSeconds: 2.2,
    pluckLevel: 0.105,
    echo: 0.4,
  },
  // Discovery: bright major chords that swell slowly, with high notes glinting above.
  wonder: {
    stepSeconds: 0.8,
    stepsPerChord: 12,
    chords: [
      notes('C3 G3 B3 E4'),
      notes('F2 A3 B3 E4'),
      notes('A2 G3 B3 E4'),
      notes('G2 G3 A3 D4'),
    ],
    padCutoff: 1500,
    padLevel: 0.07,
    swell: 0.65,
    pulseHz: 0,
    pluckStyle: 'wander',
    pluckNotes: notes('E5 G5 A5 C6 D6 E6 G6 A6'),
    pluckChance: 0.42,
    pluckWave: 'sine',
    pluckSeconds: 2.4,
    pluckLevel: 0.078,
    echo: 0.45,
  },
};

/** Every music bed, for menus, tests and sound-check screens. */
export const MUSIC_TRACKS: readonly MusicTrack[] = Object.freeze(Object.keys(BEDS) as MusicTrack[]);

/** Tiny tuning offsets in cents, one per pad oscillator: slightly "out" makes a pad shimmer. */
const PAD_DETUNE_CENTS = [-7, 6, -4, 9] as const;
/** How quickly the pad slides to the notes of the next chord (a time constant in seconds). */
const PAD_GLIDE = 0.03;
/** Depth of the slow pulse on beds that have one: the pad dips to this fraction and back. */
const PULSE_FLOOR = 0.5;
/**
 * Order in which an arpeggio visits the notes of a chord: up the three upper ones and back.
 * The lowest note stays with the pad. In every chord of an arpeggio bed the upper notes belong
 * to the pentatonic scale, like all other plucks.
 */
const ARPEGGIO_ORDER = [1, 2, 3, 2] as const;
const ECHO_SECONDS = 0.38;
const ECHO_FEEDBACK = 0.38;
const ECHO_CUTOFF = 2200;
/** A scheduler that is later than this skips the missed steps instead of playing them late. */
const LATE_TOLERANCE = 0.05;

/**
 * Which grid step is the first one at or after `time`, for steps of `stepSeconds` that started
 * at `origin`. The scheduler uses it to skip ahead after the browser starved its timer (a
 * hidden tab), instead of firing every missed note at once.
 */
export function stepAtOrAfter(origin: number, stepSeconds: number, time: number): number {
  return Math.max(0, Math.ceil((time - origin) / stepSeconds - 1e-9));
}

/** A playing music bed. The engine keeps it fed with scheduleUntil() and ends it with stop(). */
export interface MusicBed {
  /** Which bed this is. */
  readonly track: MusicTrack;
  /**
   * Schedules every chord change and pluck that starts before `until` (context time). Call it
   * regularly with "now plus a little"; that is the whole look-ahead scheduler.
   */
  scheduleUntil(until: number): void;
  /**
   * Fades the bed out within `fadeSeconds` and then frees all of its nodes. Calling it again
   * with a shorter time hurries a fade that is already under way.
   */
  stop(fadeSeconds: number): void;
}

class Bed implements MusicBed {
  readonly track: MusicTrack;
  private readonly ctx: BaseAudioContext;
  private readonly recipe: BedRecipe;
  private readonly rng: Rng;
  private readonly sources: OscillatorNode[] = [];
  private readonly pads: OscillatorNode[] = [];
  /** Everything that must be disconnected when the bed has faded out. */
  private readonly nodes: AudioNode[] = [];
  private readonly padFilter: BiquadFilterNode;
  private readonly padGain: GainNode;
  private readonly pluckBus: GainNode;
  private readonly out: GainNode;
  /** One pluck description, rewritten for every pluck so the scheduler creates no garbage. */
  private readonly pluck: ToneOptions & { filter: FilterOptions };
  /** Context time of grid step 0. */
  private readonly origin: number;
  private step = 0;
  private chord = -1;
  /** Where the wandering melody currently stands in `pluckNotes`. */
  private walk: number;
  private stopped = false;
  /** Context time at which the fade-out is over (only meaningful once stopped). */
  private silentAt = 0;

  constructor(
    ctx: BaseAudioContext,
    destination: AudioNode,
    track: MusicTrack,
    rng: Rng,
    fadeInSeconds: number,
  ) {
    const recipe = BEDS[track];
    this.ctx = ctx;
    this.track = track;
    this.recipe = recipe;
    this.rng = rng;
    this.walk = Math.floor(recipe.pluckNotes.length / 2);
    this.pluck = {
      wave: recipe.pluckWave,
      freq: 440,
      duration: recipe.pluckSeconds,
      volume: 0,
      attack: 0.006,
      release: recipe.pluckSeconds - 0.006,
      pan: 0,
      filter: { type: 'lowpass', freq: 2000, freqEnd: 600 },
    };

    const now = ctx.currentTime;
    this.origin = now;

    this.out = this.keep(ctx.createGain());
    this.out.gain.value = 0;
    this.out.gain.setTargetAtTime(1, now, glide(fadeInSeconds, 0));
    this.out.connect(destination);

    // Pad: oscillators -> lowpass -> swell gain -> [pulse gain] -> out
    this.padFilter = this.keep(ctx.createBiquadFilter());
    this.padFilter.type = 'lowpass';
    this.padFilter.Q.value = 0;
    this.padFilter.frequency.value = recipe.padCutoff;
    this.padGain = this.keep(ctx.createGain());
    this.padGain.gain.value = recipe.padLevel * (1 - recipe.swell);
    this.padFilter.connect(this.padGain);

    const firstChord = recipe.chords[0] ?? [];
    for (let i = 0; i < firstChord.length; i++) {
      const oscillator = this.keep(ctx.createOscillator());
      oscillator.type = 'sawtooth';
      oscillator.frequency.value = firstChord[i] ?? 220;
      oscillator.detune.value = PAD_DETUNE_CENTS[i % PAD_DETUNE_CENTS.length] ?? 0;
      oscillator.connect(this.padFilter);
      oscillator.start(now);
      this.pads.push(oscillator);
      this.sources.push(oscillator);
    }

    if (recipe.pulseHz > 0) {
      // A slow sine wobbles the gain of an extra stage between PULSE_FLOOR and 1.
      const pulse = this.keep(ctx.createGain());
      const depth = this.keep(ctx.createGain());
      const wobble = this.keep(ctx.createOscillator());
      pulse.gain.value = (1 + PULSE_FLOOR) / 2;
      depth.gain.value = (1 - PULSE_FLOOR) / 2;
      wobble.frequency.value = recipe.pulseHz;
      wobble.connect(depth);
      depth.connect(pulse.gain);
      wobble.start(now);
      this.sources.push(wobble);
      this.padGain.connect(pulse);
      pulse.connect(this.out);
    } else {
      this.padGain.connect(this.out);
    }

    // Plucks: voices -> pluck bus -> out, plus a send into a soft feedback echo.
    this.pluckBus = this.keep(ctx.createGain());
    this.pluckBus.connect(this.out);
    if (recipe.echo > 0) {
      const send = this.keep(ctx.createGain());
      const delay = this.keep(ctx.createDelay(1));
      const damp = this.keep(ctx.createBiquadFilter());
      const feedback = this.keep(ctx.createGain());
      send.gain.value = recipe.echo;
      delay.delayTime.value = ECHO_SECONDS;
      damp.type = 'lowpass';
      damp.frequency.value = ECHO_CUTOFF;
      feedback.gain.value = ECHO_FEEDBACK;
      this.pluckBus.connect(send);
      send.connect(delay);
      delay.connect(damp);
      damp.connect(this.out);
      damp.connect(feedback);
      feedback.connect(delay);
    }
  }

  scheduleUntil(until: number): void {
    // An endless `until` would never let the loop below finish.
    if (this.stopped || !Number.isFinite(until)) return;
    const { stepSeconds } = this.recipe;
    const now = this.ctx.currentTime;
    if (this.origin + this.step * stepSeconds < now - LATE_TOLERANCE) {
      this.step = stepAtOrAfter(this.origin, stepSeconds, now);
    }
    for (;;) {
      const time = this.origin + this.step * stepSeconds;
      if (!(time < until)) break;
      this.playStep(this.step, time);
      this.step += 1;
    }
  }

  stop(fadeSeconds: number): void {
    const fade = clamp(finiteOr(fadeSeconds, 0), MIN_LOOP_RAMP, MAX_LOOP_RAMP);
    const now = this.ctx.currentTime;
    const end = now + fade + tail(fade);
    if (this.stopped && end >= this.silentAt) return;
    this.silentAt = end;
    this.out.gain.setTargetAtTime(0, now, fade / RELEASE_TIME_CONSTANTS);
    // When a fade is only being hurried, the oscillators keep their first stop time and run
    // on in silence for a moment: not every browser allows stop() to be called twice.
    if (this.stopped) return;
    this.stopped = true;
    for (const source of this.sources) source.stop(end);
    const first = this.sources[0];
    if (first) {
      first.onended = () => {
        for (const node of this.nodes) node.disconnect();
      };
    }
  }

  private keep<N extends AudioNode>(node: N): N {
    this.nodes.push(node);
    return node;
  }

  private playStep(step: number, time: number): void {
    const { recipe, rng } = this;
    const chordIndex = Math.floor(step / recipe.stepsPerChord) % recipe.chords.length;
    const chord = recipe.chords[chordIndex];
    if (!chord) return;
    const stepInChord = step % recipe.stepsPerChord;
    if (chordIndex !== this.chord) {
      this.chord = chordIndex;
      this.changeChord(chord, time);
    }
    if (!rng.chance(recipe.pluckChance)) return;

    let freq: number;
    let accent = rng.range(0.6, 0.9);
    if (recipe.pluckStyle === 'arpeggio') {
      const slot = ARPEGGIO_ORDER[step % ARPEGGIO_ORDER.length] ?? 1;
      // Chord notes are low: the arpeggio plays them two octaves up, now and then only one.
      freq = (chord[slot % chord.length] ?? 220) * (rng.chance(0.15) ? 2 : 4);
      if (stepInChord === 0) accent = 1;
    } else {
      const last = recipe.pluckNotes.length - 1;
      this.walk = clamp(this.walk + rng.int(-2, 2), 0, last);
      freq = recipe.pluckNotes[this.walk] ?? 440;
    }

    const pluck = this.pluck;
    pluck.freq = freq;
    pluck.volume = recipe.pluckLevel * accent;
    pluck.pan = rng.range(-0.5, 0.5);
    pluck.filter.freq = Math.min(freq * 4, 5000);
    pluck.filter.freqEnd = freq * 1.2;
    playVoice(this.ctx, this.pluckBus, pluck, time, 1, 1, 0);
  }

  /**
   * Retunes the pad to `chord` at `time` and schedules one "breath": the pad swells up, opens
   * its filter, and sinks back before the next chord arrives.
   */
  private changeChord(chord: readonly number[], time: number): void {
    const { recipe } = this;
    const span = recipe.stepSeconds * recipe.stepsPerChord;
    const sinkAt = time + span * 0.62;
    for (let i = 0; i < this.pads.length; i++) {
      const freq = chord[i];
      if (freq !== undefined) this.pads[i]?.frequency.setTargetAtTime(freq, time, PAD_GLIDE);
    }
    const gain = this.padGain.gain;
    gain.setTargetAtTime(recipe.padLevel, time, span * 0.12);
    gain.setTargetAtTime(recipe.padLevel * (1 - recipe.swell), sinkAt, span * 0.13);
    const cutoff = this.padFilter.frequency;
    cutoff.setTargetAtTime(recipe.padCutoff * 1.35, time, span * 0.15);
    cutoff.setTargetAtTime(recipe.padCutoff * 0.85, sinkAt, span * 0.13);
  }
}

/**
 * Starts a generative music bed on any audio context and fades it in within `fadeInSeconds`.
 *
 * The bed makes no sound decisions on its own clock: it only plays what scheduleUntil() asks
 * for. `rng` picks the notes, so a seeded generator gives the same music every run.
 */
export function startMusicBed(
  ctx: BaseAudioContext,
  destination: AudioNode,
  track: MusicTrack,
  rng: Rng,
  fadeInSeconds: number,
): MusicBed {
  return new Bed(ctx, destination, track, rng, fadeInSeconds);
}
