import { describe, expect, it } from 'vitest';
import type { MusicTrack, SfxName, ToneOptions, WaveShape } from './api';
import {
  LoopVoice,
  MUSIC_TRACKS,
  midiToFreq,
  noteFreq,
  noteToMidi,
  SFX_NAMES,
  semitoneRatio,
  sfxDuration,
  sfxVoices,
  stepAtOrAfter,
  toneEnd,
} from './audio-synth';

/** Every name in api.ts. Written out again so that a recipe cannot go missing unnoticed. */
const ALL_SFX: SfxName[] = [
  'ui.tap',
  'ui.back',
  'ui.toggle',
  'ui.open',
  'ui.close',
  'ui.error',
  'game.start',
  'game.success',
  'game.failure',
  'game.milestone',
  'game.collect',
  'game.bonus',
  'game.hit',
  'game.tick',
  'game.lock',
  'game.launch',
  'warn.low',
  'warn.critical',
  'info.fact',
  'quiz.right',
  'quiz.wrong',
  'medal',
];
const ALL_TRACKS: MusicTrack[] = ['hub', 'drift', 'pulse', 'tension', 'wonder'];

/** The same loudness correction the synth applies per wave shape. */
const WAVE_TRIM: Record<WaveShape, number> = {
  sine: 1,
  triangle: 1,
  square: 0.4,
  sawtooth: 0.5,
  noise: 0.7,
};

/** Level of one voice at time `t`, following the envelope the synth schedules. */
function envelopeAt(tone: ToneOptions, t: number): number {
  const start = tone.delay ?? 0;
  const attack = tone.attack ?? 0.005;
  const release = tone.release ?? 0.08;
  const peak = (tone.volume ?? 0.5) * WAVE_TRIM[tone.wave ?? 'sine'];
  const releaseStart = Math.max(start + attack, start + tone.duration - release);
  if (t < start) return 0;
  if (t < start + attack) return (peak * (t - start)) / attack;
  if (t < releaseStart) return peak;
  return peak * Math.exp(-(t - releaseStart) / (release / 6));
}

/**
 * The highest level a recipe can reach if all of its voices line up: the sum of the envelopes.
 * Filters only ever take energy away, so the real peak is at or below this number.
 */
function loudestMoment(voices: readonly ToneOptions[]): number {
  let loudest = 0;
  for (let t = 0; t < 2; t += 0.0005) {
    let sum = 0;
    for (const voice of voices) sum += envelopeAt(voice, t);
    loudest = Math.max(loudest, sum);
  }
  return loudest;
}

function isTonal(voices: readonly ToneOptions[]): boolean {
  return voices.every((voice) => (voice.wave ?? 'sine') === 'sine' || voice.wave === 'triangle');
}

/** Name of the scale step (0 = C ... 11 = B) closest to a frequency. */
function pitchClass(freq: number): number {
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  return ((midi % 12) + 12) % 12;
}

describe('note tables', () => {
  it('maps MIDI numbers to equal-tempered frequencies', () => {
    expect(midiToFreq(69)).toBe(440);
    expect(midiToFreq(81)).toBeCloseTo(880, 9);
    expect(midiToFreq(57)).toBeCloseTo(220, 9);
    expect(midiToFreq(60)).toBeCloseTo(261.6256, 3);
    expect(midiToFreq(72) / midiToFreq(60)).toBeCloseTo(2, 12);
  });

  it('reads note names, sharps, flats and octaves', () => {
    expect(noteToMidi('C4')).toBe(60);
    expect(noteToMidi('A4')).toBe(69);
    expect(noteToMidi('B3')).toBe(59);
    expect(noteToMidi('F#5')).toBe(78);
    expect(noteToMidi('Bb3')).toBe(58);
    expect(noteToMidi('C-1')).toBe(0);
    expect(noteToMidi('G9')).toBe(127);
    expect(noteToMidi('E#4')).toBe(noteToMidi('F4'));
  });

  it.each(['', 'H2', 'C', 'c4', 'C#', 'C4 ', '4C', 'Cb'])('rejects the typo "%s"', (name) => {
    expect(() => noteToMidi(name)).toThrow(/Unknown note name/);
    expect(() => noteFreq(name)).toThrow();
  });

  it('gives the frequency of a note name', () => {
    expect(noteFreq('A4')).toBe(440);
    expect(noteFreq('A5')).toBeCloseTo(880, 9);
    expect(noteFreq('C5')).toBeCloseTo(523.2511, 3);
    expect(noteFreq('E6')).toBeCloseTo(1318.5102, 3);
  });

  it('converts semitones to a frequency factor', () => {
    expect(semitoneRatio(0)).toBe(1);
    expect(semitoneRatio(12)).toBe(2);
    expect(semitoneRatio(-12)).toBe(0.5);
    expect(semitoneRatio(7)).toBeCloseTo(1.498307, 6);
    expect(noteFreq('C4') * semitoneRatio(4)).toBeCloseTo(noteFreq('E4'), 9);
  });
});

describe('sound effect recipes', () => {
  it('has a recipe for every SfxName, and nothing else', () => {
    expect([...SFX_NAMES].sort()).toEqual([...ALL_SFX].sort());
    expect(Object.isFrozen(SFX_NAMES)).toBe(true);
  });

  it('lists the five music beds', () => {
    expect([...MUSIC_TRACKS].sort()).toEqual([...ALL_TRACKS].sort());
    expect(Object.isFrozen(MUSIC_TRACKS)).toBe(true);
  });

  it('freezes the recipes, because every play shares the same objects', () => {
    for (const name of ALL_SFX) {
      const voices = sfxVoices(name);
      expect(Object.isFrozen(voices)).toBe(true);
      for (const voice of voices) {
        expect(Object.isFrozen(voice)).toBe(true);
        if (voice.filter) expect(Object.isFrozen(voice.filter)).toBe(true);
      }
    }
    const tap = sfxVoices('ui.tap')[0] as ToneOptions;
    expect(() => {
      tap.volume = 1;
    }).toThrow(TypeError);
  });

  it('returns no voices for a name it does not know', () => {
    expect(sfxVoices('no.such.sound' as SfxName)).toEqual([]);
    expect(sfxDuration('no.such.sound' as SfxName)).toBe(0);
  });

  describe.each(ALL_SFX)('%s', (name) => {
    const voices = sfxVoices(name);

    it('is made of a few well-formed voices', () => {
      expect(voices.length).toBeGreaterThanOrEqual(1);
      // A whole effect has to fit into the polyphony budget twice over.
      expect(voices.length).toBeLessThanOrEqual(12);
      for (const voice of voices) {
        const attack = voice.attack ?? 0.005;
        const release = voice.release ?? 0.08;
        expect(voice.duration).toBeGreaterThan(0);
        expect(voice.duration).toBeLessThanOrEqual(1.5);
        expect(voice.volume ?? 0.5).toBeGreaterThan(0);
        expect(voice.volume ?? 0.5).toBeLessThanOrEqual(1);
        expect(voice.delay ?? 0).toBeGreaterThanOrEqual(0);
        expect(attack).toBeGreaterThanOrEqual(0.001);
        expect(release).toBeGreaterThanOrEqual(0.005);
        expect(attack + release).toBeLessThanOrEqual(voice.duration + 1e-9);
        expect(Math.abs(voice.pan ?? 0)).toBeLessThanOrEqual(1);
      }
    });

    it('stays in the soft part of the hearing range', () => {
      for (const voice of voices) {
        if (voice.wave !== 'noise') {
          for (const freq of [voice.freq, voice.freqEnd ?? voice.freq]) {
            expect(freq).toBeGreaterThanOrEqual(40);
            expect(freq).toBeLessThanOrEqual(4000);
          }
          // Anything above 2 kHz is only ever a faint glint on top of a lower note.
          if (voice.freq > 2000) expect(voice.volume ?? 0.5).toBeLessThanOrEqual(0.1);
        }
        if (voice.filter) {
          for (const freq of [voice.filter.freq, voice.filter.freqEnd ?? voice.filter.freq]) {
            expect(freq).toBeGreaterThanOrEqual(100);
            expect(freq).toBeLessThanOrEqual(8000);
          }
        }
        // Buzzy waves are only allowed behind a filter.
        if (voice.wave === 'square' || voice.wave === 'sawtooth') {
          expect(voice.filter?.type).toBe('lowpass');
        }
      }
    });

    it('is about as loud as every other effect', () => {
      const loudest = loudestMoment(voices);
      expect(loudest).toBeGreaterThanOrEqual(0.2);
      // Filtered noise and filtered sawtooths lose a lot on the way, hence the wide upper limit.
      expect(loudest).toBeLessThanOrEqual(1.2);
      // For plain sines and triangles the sum of the envelopes is close to the real peak.
      if (isTonal(voices)) expect(loudest).toBeLessThanOrEqual(0.5);
    });
  });

  it('keeps every effect short, with the lengths the design asks for', () => {
    for (const name of ALL_SFX) expect(sfxDuration(name)).toBeLessThanOrEqual(1.5);
    expect(sfxDuration('ui.tap')).toBeLessThanOrEqual(0.1);
    expect(sfxDuration('ui.back')).toBeLessThanOrEqual(0.12);
    expect(sfxDuration('game.tick')).toBeLessThanOrEqual(0.06);
    expect(sfxDuration('game.collect')).toBeLessThanOrEqual(0.15);
    expect(sfxDuration('game.success')).toBeGreaterThan(0.8);
    expect(sfxDuration('game.success')).toBeLessThan(1.2);
    expect(sfxDuration('game.launch')).toBeGreaterThan(0.9);
    expect(sfxDuration('game.launch')).toBeLessThan(1.3);
    expect(sfxDuration('medal')).toBeGreaterThan(1.1);
    expect(sfxDuration('medal')).toBeLessThan(1.5);
  });

  it('plays the happy chimes on the C major pentatonic scale', () => {
    const pentatonic = new Set([0, 2, 4, 7, 9]); // C D E G A
    for (const name of [
      'game.start',
      'game.success',
      'game.milestone',
      'quiz.right',
      'medal',
    ] as const) {
      for (const voice of sfxVoices(name)) {
        if (voice.wave === 'noise') continue;
        expect(pentatonic.has(pitchClass(voice.freq)), `${name}: ${voice.freq} Hz`).toBe(true);
      }
    }
  });

  it('makes game.success rise and game.failure fall', () => {
    const starts = (name: SfxName) =>
      sfxVoices(name)
        .filter((voice) => voice.volume !== undefined && voice.volume >= 0.2)
        .sort((a, b) => (a.delay ?? 0) - (b.delay ?? 0))
        .map((voice) => voice.freq);
    const success = starts('game.success');
    expect(success.length).toBeGreaterThanOrEqual(4);
    expect([...success].sort((a, b) => a - b)).toEqual(success);

    const sigh = sfxVoices('game.failure').filter((voice) => voice.freq > 200);
    expect(sigh).toHaveLength(2);
    for (const voice of sigh) expect(voice.freqEnd).toBeLessThan(voice.freq);
    expect(sigh[1]?.freq).toBeLessThan(sigh[0]?.freq ?? 0);
  });

  it('makes warn.critical clearly more insistent than warn.low', () => {
    const beepTimes = (name: SfxName) =>
      Array.from(new Set(sfxVoices(name).map((voice) => voice.delay ?? 0))).sort((a, b) => a - b);
    const calm = beepTimes('warn.low');
    const urgent = beepTimes('warn.critical');
    expect(calm).toHaveLength(2);
    expect(urgent).toHaveLength(3);
    // Faster ...
    expect((urgent[1] ?? 0) - (urgent[0] ?? 0)).toBeLessThan((calm[1] ?? 0) - (calm[0] ?? 0));
    // ... higher ...
    const lowest = (name: SfxName) => Math.min(...sfxVoices(name).map((voice) => voice.freq));
    expect(lowest('warn.critical')).toBeGreaterThan(lowest('warn.low') * 1.25);
    // ... and a little, but not much, louder.
    const ratio = loudestMoment(sfxVoices('warn.critical')) / loudestMoment(sfxVoices('warn.low'));
    expect(ratio).toBeGreaterThan(1.2);
    expect(ratio).toBeLessThan(2);
  });

  it('builds game.bonus on top of game.collect', () => {
    const collect = sfxVoices('game.collect');
    const bonus = sfxVoices('game.bonus');
    expect(bonus.length).toBeGreaterThan(collect.length);
    expect(bonus[0]).toEqual(collect[0]);
  });
});

describe('toneEnd', () => {
  const tone: ToneOptions = { freq: 440, duration: 0.5, release: 0.1 };

  it('is the start plus the length plus a short tail for the fade', () => {
    const end = toneEnd(tone, 2);
    expect(end).toBeGreaterThan(2.5);
    expect(end).toBeLessThan(2.6);
  });

  it('adds the delay of the tone', () => {
    expect(toneEnd({ ...tone, delay: 0.25 }, 2)).toBeCloseTo(toneEnd(tone, 2) + 0.25, 9);
  });

  it('gives a long release a longer tail, within limits', () => {
    const short = toneEnd({ freq: 440, duration: 1, release: 0.01 }, 0);
    const long = toneEnd({ freq: 440, duration: 1, release: 1 }, 0);
    expect(short).toBeCloseTo(1.02, 9);
    expect(long).toBeCloseTo(1.25, 9);
  });

  it('caps absurd lengths so a typo cannot hold a voice for minutes', () => {
    expect(toneEnd({ freq: 440, duration: 6000 }, 0)).toBeLessThanOrEqual(21);
  });

  it('survives unusable numbers', () => {
    expect(toneEnd({ freq: 440, duration: Number.NaN }, 1)).toBeCloseTo(1.02, 9);
    expect(toneEnd({ freq: 440, duration: -3, delay: -5 }, 1)).toBeCloseTo(1.02, 9);
    expect(
      Number.isFinite(toneEnd({ freq: 440, duration: 1, delay: Number.NaN }, Number.NaN)),
    ).toBe(true);
  });
});

describe('stepAtOrAfter (music scheduler maths)', () => {
  it('finds the first grid step at or after a time', () => {
    expect(stepAtOrAfter(10, 0.5, 10)).toBe(0);
    expect(stepAtOrAfter(10, 0.5, 10.01)).toBe(1);
    expect(stepAtOrAfter(10, 0.5, 10.5)).toBe(1);
    expect(stepAtOrAfter(10, 0.5, 12.3)).toBe(5);
  });

  it('never goes back before the first step', () => {
    expect(stepAtOrAfter(10, 0.5, 3)).toBe(0);
  });

  it('is not thrown off by rounding errors of the audio clock', () => {
    // 0.1 + 0.2 is 0.30000000000000004 in floating point: still step 3, not step 4.
    expect(stepAtOrAfter(0, 0.1, 0.1 + 0.2)).toBe(3);
    for (let step = 0; step < 500; step++) {
      expect(stepAtOrAfter(7.3, 0.3, 7.3 + step * 0.3)).toBe(step);
    }
  });
});

describe('LoopVoice before it has an audio context', () => {
  it('accepts every call without sounding or throwing', () => {
    const loop = new LoopVoice({ wave: 'sawtooth', freq: 80, volume: 0.2 });
    expect(loop.started).toBe(false);
    expect(loop.stopped).toBe(false);
    expect(() => {
      loop.setVolume(0.5, 0.1);
      loop.setFreq(120);
      loop.setFilterFreq(900, 0);
      loop.setVolume(Number.NaN);
    }).not.toThrow();
  });

  it('stays stopped once stopped', () => {
    const loop = new LoopVoice();
    loop.stop();
    expect(loop.stopped).toBe(true);
    expect(() => {
      loop.stop(0.5);
      loop.setVolume(1);
      loop.setFreq(440);
      loop.setFilterFreq(440);
    }).not.toThrow();
    expect(loop.started).toBe(false);
  });
});
