// @vitest-environment happy-dom
/**
 * Laser Link as the app runs it: the real game module on a fake GameContext (the
 * real input handler and objective tracker, a canvas that draws nothing).
 *
 * The most important promise is the one the test hooks rely on: the built-in bots
 * win (and lose) every one of the seeds 1..20, from the first step to the outcome.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { laserLinkContent } from '@/content/games/laser-link';
import { FIXED_DT, type Viewport } from '@/engine/api';
import { createRng } from '@/engine/rng';
import type { GameContext, GameRecord, GameSettings, SessionOutcome } from '@/logic/api';
import { InputHandler } from '@/logic/input-handler';
import { ObjectiveTracker } from '@/logic/objective-tracker';
import { createFakeAudio, createFakeContext2D, FakeKeys, FakePointers } from '@/logic/test-fakes';
import laserLink from '../index';
import { CONFIG } from '../logic/config';
import type { LaserLinkGame } from './game';
import { GAP, URGENT_GAP } from './teaching';

const VIEW: Viewport = {
  width: 390,
  height: 844,
  dpr: 2,
  safe: { x: 0, y: 104, width: 390, height: 620 },
};
const KNOWN_TOPICS = Object.keys(laserLinkContent.topics);

/** A path that accepts every drawing call (happy-dom has no Path2D). */
class FakePath2D {
  constructor() {
    // biome-ignore lint/correctness/noConstructorReturn: a stand-in that answers every method call
    return new Proxy(this, {
      get: (target, key) => (key in target ? Reflect.get(target, key) : () => undefined),
    });
  }
}

/** Pixel data of the given size, for the parts of the art that paint pixel by pixel. */
function imageData(width: number, height: number): ImageData {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) } as ImageData;
}

/** The shared fake 2D context, plus pixel data (the space backdrop paints its sky with it). */
function fakeContext(): CanvasRenderingContext2D {
  const base = createFakeContext2D();
  return new Proxy(base, {
    get(target, key) {
      if (key === 'createImageData') {
        return (width: number | ImageData, height?: number) =>
          typeof width === 'number'
            ? imageData(width, height ?? 1)
            : imageData(width.width, width.height);
      }
      if (key === 'getImageData') {
        return (_x: number, _y: number, width: number, height: number) => imageData(width, height);
      }
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      return Reflect.get(target, key);
    },
    set(target, key, value) {
      return Reflect.set(target, key, value);
    },
  });
}

beforeEach(() => {
  // happy-dom draws nothing: give every canvas a context that accepts every call.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeContext() as unknown as RenderingContext,
  );
  vi.stubGlobal('Path2D', FakePath2D);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

interface Harness {
  game: LaserLinkGame;
  context: GameContext;
  tracker: ObjectiveTracker;
  input: InputHandler;
  pointers: FakePointers;
  keys: FakeKeys;
  audio: ReturnType<typeof createFakeAudio>;
  panel: HTMLElement;
  overlay: HTMLElement;
  settings: { -readonly [K in keyof GameSettings]: GameSettings[K] };
  /** Topics raised, with the play time (seconds) at which each was raised. */
  topics: { id: string; at: number }[];
  milestones: string[];
  toasts: string[];
  outcomes: SessionOutcome[];
  begin(): void;
  /** Simulates play the way the session controller does; stops at the outcome. */
  advance(seconds: number): void;
  /** Plays until the session has ended and its outro is over (at most 320 s). */
  playToEnd(): SessionOutcome | undefined;
}

function setup(seed: number, settings: Partial<GameSettings> = {}, firstPlay = true): Harness {
  const pointers = new FakePointers();
  const keys = new FakeKeys();
  const input = new InputHandler(pointers, keys);
  const audio = createFakeAudio();
  const panel = document.createElement('div');
  const overlay = document.createElement('div');
  const record: GameRecord = {
    plays: 0,
    wins: 0,
    bestScore: null,
    bestSeconds: null,
    medal: null,
    briefingSeen: !firstPlay,
  };
  const tracker = new ObjectiveTracker({
    gameId: 'laser-link',
    seed,
    medals: laserLinkContent.medals,
    record,
    isKnownTopic: (id) => KNOWN_TOPICS.includes(id),
  });
  const liveSettings = {
    quality: 'high' as 'high' | 'low',
    reducedMotion: false,
    highContrast: false,
    relaxedPace: false,
    ...settings,
  };
  const rng = createRng(seed);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Game');
  const context: GameContext = {
    gameId: 'laser-link',
    seed,
    rng,
    fxRng: rng.fork('fx'),
    canvas,
    g: fakeContext(),
    view: VIEW,
    panel,
    overlay,
    input,
    audio,
    haptics: { pulse: vi.fn() },
    settings: liveSettings,
    session: tracker,
    firstPlay,
    record,
  };

  const topics: { id: string; at: number }[] = [];
  const milestones: string[] = [];
  const toasts: string[] = [];
  const outcomes: SessionOutcome[] = [];
  tracker.topicRaised.connect(({ topicId }) => topics.push({ id: topicId, at: tracker.elapsed }));
  tracker.milestoneReached.connect((text) => milestones.push(text));
  tracker.toastRequested.connect(({ text }) => toasts.push(text));
  let outroLeft = Number.POSITIVE_INFINITY;
  tracker.sessionEnded.connect((end) => {
    outcomes.push(end.outcome);
    outroLeft = Math.round(end.outroSeconds / FIXED_DT);
  });

  const game = laserLink.create(context) as LaserLinkGame;
  game.resize(VIEW);

  const advance = (seconds: number): void => {
    const steps = Math.round(seconds / FIXED_DT);
    for (let step = 0; step < steps && outroLeft > 0; step++) {
      if (!tracker.ended) tracker.tick(FIXED_DT);
      else outroLeft -= 1;
      game.update(FIXED_DT);
      if (tracker.ended) input.setEnabled(false);
    }
  };

  return {
    game,
    context,
    tracker,
    input,
    pointers,
    keys,
    audio,
    panel,
    overlay,
    settings: liveSettings,
    topics,
    milestones,
    toasts,
    outcomes,
    begin(): void {
      game.start();
      input.setEnabled(true);
    },
    advance,
    playToEnd(): SessionOutcome | undefined {
      advance(320);
      return outcomes[0];
    },
  };
}

const SEEDS = Array.from({ length: 20 }, (_, index) => index + 1);

describe('laser link: the module', () => {
  it('is the laser-link game with a picture for every briefing step', () => {
    expect(laserLink.id).toBe('laser-link');
    const arts = laserLinkContent.briefing.steps.map((step) => step.art);
    expect(Object.keys(laserLink.illustrations ?? {}).sort()).toEqual([...arts].sort());
  });
});

describe('laser link: create()', () => {
  it('declares the passes (pips) and the time of the pass as HUD meters', () => {
    const h = setup(5);
    const defs = h.tracker.resources.map((state) => state.def);
    expect(defs).toEqual([
      expect.objectContaining({ id: 'passes', icon: 'attempts', display: 'pips', max: 6 }),
      expect.objectContaining({ id: 'time', icon: 'time', max: CONFIG.pass.seconds }),
    ]);
    // The last pass warns: 1 of 6 is below the threshold, 2 of 6 is not.
    const passes = defs[0];
    expect(1 / 6).toBeLessThan(passes?.warnBelow ?? 0);
    expect(2 / 6).toBeGreaterThan(passes?.warnBelow ?? 1);
    expect(defs[1]?.warnBelow).toBeCloseTo(8 / CONFIG.pass.seconds, 9);
  });

  it('gives relaxed mode its longer pass', () => {
    const h = setup(5, { relaxedPace: true });
    expect(h.tracker.resources[1]?.def.max).toBe(CONFIG.pass.relaxedSeconds);
  });

  it('builds the control deck and the overlay, and starts no sound before start()', () => {
    const h = setup(5);
    const buttons = h.panel.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    for (const button of Array.from(buttons)) {
      expect(button.getAttribute('aria-label')).toBeTruthy();
    }
    expect(h.panel.textContent).toContain(laserLinkContent.strings['file.first-light']);
    expect(h.overlay.children.length).toBeGreaterThan(0);
    expect(h.audio.log).toEqual([]);
    expect(h.tracker.objective).toBe('');
  });

  it('can draw its starting state before play begins (behind the briefing)', () => {
    const h = setup(5);
    expect(() => h.game.render({ alpha: 0, time: 0, dt: 0 })).not.toThrow();
  });

  it('describes the playfield for screen readers', () => {
    const h = setup(5);
    const label = h.context.canvas.getAttribute('aria-label') ?? '';
    expect(label).toContain(laserLinkContent.strings['stage.first-light']);
  });
});

describe('laser link: the built-in bots (used by the test hooks)', () => {
  it.each(SEEDS)('autoplay "win" succeeds on seed %i', (seed) => {
    const h = setup(seed);
    h.begin();
    h.game.debugAutoplay?.('win');
    const outcome = h.playToEnd();
    expect(outcome?.result).toBe('success');
    expect(['flawless', 'all-files']).toContain(outcome?.reasonId);
    expect(outcome?.progress).toBe(1);
    expect(outcome?.stats).toHaveLength(5);
    expect(outcome?.score).toBe(h.game.state.score);
  });

  it.each(SEEDS)('autoplay "lose" fails on seed %i', (seed) => {
    const h = setup(seed);
    h.begin();
    h.game.debugAutoplay?.('lose');
    const outcome = h.playToEnd();
    expect(outcome?.result).toBe('failure');
    expect(outcome?.reasonId).toBe('passes-exhausted');
    expect(outcome?.medal).toBeNull();
  });

  it('also loses in relaxed mode', () => {
    for (const seed of [1, 2, 3]) {
      const h = setup(seed, { relaxedPace: true });
      h.begin();
      h.game.debugAutoplay?.('lose');
      expect(h.playToEnd()?.result).toBe('failure');
    }
  });

  it('plays the same session twice for the same seed', () => {
    const play = (): SessionOutcome | undefined => {
      const h = setup(11);
      h.begin();
      h.game.debugAutoplay?.('win');
      return h.playToEnd();
    };
    const first = play();
    const second = play();
    expect(second?.score).toBe(first?.score);
    expect(second?.elapsedSeconds).toBe(first?.elapsedSeconds);
  });

  it('celebrates each received file with a milestone', () => {
    const h = setup(3);
    h.begin();
    h.game.debugAutoplay?.('win');
    h.playToEnd();
    expect(h.milestones).toEqual([
      laserLinkContent.strings['milestone.first-light'],
      laserLinkContent.strings['milestone.cat-video'],
      laserLinkContent.strings['milestone.deep-space'],
      laserLinkContent.strings['milestone.farthest-link'],
    ]);
  });
});

describe('laser link: steering', () => {
  it('moves the aim 1 px for every px the finger moves, wherever the finger is', () => {
    const h = setup(5);
    h.begin();
    h.advance(0.1);
    const before = h.game.state.aim;
    const scale = VIEW.safe.width / 2 - Math.min(34, Math.max(20, VIEW.safe.width * 0.065));
    h.pointers.touch(1, 50, 600);
    h.pointers.drag(1, 80, 610);
    h.advance(FIXED_DT);
    expect(h.game.state.aim - before).toBeCloseTo(30 / scale, 6);
    h.pointers.drag(1, 60, 600);
    h.pointers.lift(1);
    h.advance(FIXED_DT);
    expect(h.game.state.aim - before).toBeCloseTo(10 / scale, 6);
  });

  it('steers with the arrow keys and A/D, and slowly with Shift', () => {
    const h = setup(5);
    h.begin();
    h.keys.keyDown('ArrowRight');
    h.advance(0.5);
    h.keys.keyUp('ArrowRight');
    const fast = h.game.state.aim;
    expect(fast).toBeGreaterThan(0.2);

    h.keys.keyDown('KeyA');
    h.advance(0.5);
    h.keys.keyUp('KeyA');
    expect(h.game.state.aim).toBeLessThan(fast - 0.2);

    const start = h.game.state.aim;
    h.keys.keyDown('ShiftLeft');
    h.keys.keyDown('KeyD');
    h.advance(0.5);
    h.keys.keyUp('KeyD');
    h.keys.keyUp('ShiftLeft');
    const fine = h.game.state.aim - start;
    expect(fine).toBeGreaterThan(0);
    expect(fine).toBeLessThan(0.1);
  });

  it('steers while a deck button is held', () => {
    const h = setup(5);
    h.begin();
    const [left] = Array.from(h.panel.querySelectorAll('button'));
    left?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 3 }));
    h.advance(0.5);
    left?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 3 }));
    expect(h.game.state.aim).toBeLessThan(-0.2);
    const held = h.game.state.aim;
    h.advance(0.3);
    expect(h.game.state.aim).toBe(held);
  });

  it('ignores the player while a bot plays', () => {
    const h = setup(5);
    h.begin();
    h.game.debugAutoplay?.('lose');
    h.keys.keyDown('ArrowRight');
    h.pointers.touch(1, 10, 500);
    h.pointers.drag(1, 300, 500);
    h.advance(0.2);
    // The careless bot follows the telescope; it is never pushed to the far right.
    expect(h.game.state.aim).toBeLessThan(0.9);
  });
});

describe('laser link: what the HUD hears', () => {
  it('counts the link down, then names the file being downloaded', () => {
    const h = setup(5);
    h.begin();
    h.advance(FIXED_DT);
    expect(h.tracker.objective).toContain('3');
    h.advance(CONFIG.pass.leadInSeconds);
    expect(h.tracker.objective).toContain('1');
    expect(h.tracker.objective).toContain('4');
  });

  it('counts the seconds of the pass down and passes down after a failed pass', () => {
    const h = setup(2);
    h.begin();
    h.advance(CONFIG.pass.leadInSeconds + 10);
    const time = h.tracker.getResource('time');
    expect(time).toBeGreaterThanOrEqual(CONFIG.pass.seconds - 11);
    expect(time).toBeLessThanOrEqual(CONFIG.pass.seconds - 9);
    expect(h.tracker.getResource('passes')).toBe(6);
    // Nobody steers: the first pass runs out.
    h.advance(CONFIG.pass.seconds);
    expect(h.tracker.getResource('passes')).toBe(5);
    expect(h.toasts.length).toBeGreaterThan(0);
  });

  it('raises only known topics, never twice, at a calm pace', () => {
    for (const seed of [1, 4, 9]) {
      const h = setup(seed);
      h.begin();
      h.game.debugAutoplay?.('win');
      h.playToEnd();
      const ids = h.topics.map((topic) => topic.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(KNOWN_TOPICS).toContain(id);
      // The closing topic comes with the last file; every other pair is paced.
      const paced = h.topics.filter((topic) => topic.id !== 'laser-link.demo-complete');
      for (let i = 1; i < paced.length; i++) {
        const gap = (paced[i]?.at ?? 0) - (paced[i - 1]?.at ?? 0);
        expect(gap).toBeGreaterThanOrEqual(URGENT_GAP - 1e-6);
      }
      expect(ids).toContain('laser-link.demo-complete');
      expect(ids.length).toBeGreaterThanOrEqual(6);
    }
  });

  it('teaches aiming ahead early when the player follows the telescope', () => {
    const h = setup(3);
    h.begin();
    h.game.debugAutoplay?.('lose');
    h.advance(20);
    expect(h.topics[0]?.id).toBe('laser-link.point-ahead');
    expect(h.topics[0]?.at).toBeLessThan(15);
    expect(GAP).toBeGreaterThan(URGENT_GAP);
  });
});

describe('laser link: drawing', () => {
  it('draws every phase in every combination of the display settings', () => {
    for (const reducedMotion of [false, true]) {
      for (const highContrast of [false, true]) {
        for (const quality of ['high', 'low'] as const) {
          const h = setup(4, { reducedMotion, highContrast, quality }, !reducedMotion);
          h.begin();
          h.game.debugAutoplay?.('win');
          for (let frame = 0; frame < 12; frame++) {
            h.advance(17);
            expect(() => h.game.render({ alpha: 0.5, time: frame, dt: 1 / 60 })).not.toThrow();
          }
        }
      }
    }
  });

  it('follows a resize', () => {
    const h = setup(5);
    const small: Viewport = {
      width: 320,
      height: 568,
      dpr: 2,
      safe: { x: 0, y: 104, width: 320, height: 370 },
    };
    h.game.resize(small);
    expect(() => h.game.render({ alpha: 0, time: 0, dt: 0 })).not.toThrow();
  });

  it('takes no randomness from Math.random', () => {
    const random = vi.spyOn(Math, 'random');
    const h = setup(6);
    h.begin();
    h.game.debugAutoplay?.('win');
    for (let i = 0; i < 20; i++) {
      h.advance(2);
      h.game.render({ alpha: 0, time: i, dt: 1 / 60 });
    }
    expect(random).not.toHaveBeenCalled();
  });
});

describe('laser link: sound and touch feedback', () => {
  it('chooses the "pulse" music when play begins', () => {
    const h = setup(5);
    h.begin();
    expect(h.audio.log).toContain('music pulse');
  });

  it('hums while the link is open, plays cues for events, and goes quiet on pause', () => {
    const h = setup(5);
    const hum = { setVolume: vi.fn(), setFreq: vi.fn(), setFilterFreq: vi.fn(), stop: vi.fn() };
    const loop = vi.spyOn(h.context.audio, 'loop').mockReturnValue(hum);
    const tone = vi.spyOn(h.context.audio, 'tone');
    const tones = vi.spyOn(h.context.audio, 'tones');
    h.game.debugAutoplay?.('win');
    expect(loop).not.toHaveBeenCalled();
    h.begin();
    expect(loop).toHaveBeenCalledTimes(1);
    h.advance(12);
    // Received pulses blip, the open link and the lock have their own cues.
    expect(tone.mock.calls.length).toBeGreaterThan(20);
    expect(tones.mock.calls.length).toBeGreaterThanOrEqual(2);
    const louder = hum.setVolume.mock.calls.some(([volume]) => (volume as number) > 0);
    expect(louder).toBe(true);
    h.game.onPause?.();
    expect(hum.setVolume).toHaveBeenLastCalledWith(0, expect.any(Number));
    h.game.destroy();
    expect(hum.stop).toHaveBeenCalled();
  });

  it('gives a haptic pulse for a received file', () => {
    const h = setup(3);
    h.begin();
    h.game.debugAutoplay?.('win');
    h.advance(40);
    expect(h.context.haptics.pulse).toHaveBeenCalledWith('success');
  });
});

describe('laser link: destroy()', () => {
  it('takes back everything it set up', () => {
    const h = setup(5);
    h.begin();
    h.advance(1);
    h.game.destroy();
    expect(h.panel.children.length).toBe(0);
    expect(h.overlay.children.length).toBe(0);
    expect(h.context.canvas.getAttribute('aria-label')).toBe('Game');
    const aim = h.game.state.aim;
    h.pointers.touch(1, 10, 500);
    h.pointers.drag(1, 200, 500);
    h.keys.keyDown('ArrowRight');
    expect(h.game.state.aim).toBe(aim);
  });
});
