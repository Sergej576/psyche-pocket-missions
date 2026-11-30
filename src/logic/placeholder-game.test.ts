// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXED_DT, type Viewport } from '@/engine/api';
import { createRng } from '@/engine/rng';
import type { GameContext, GameSettings, MiniGame, SessionOutcome } from './api';
import { InputHandler } from './input-handler';
import { ObjectiveTracker } from './objective-tracker';
import { createPlaceholderModule } from './placeholder-game';
import { createFakeAudio, createFakeContext2D, FakeKeys, FakePointers } from './test-fakes';

const VIEW: Viewport = {
  width: 360,
  height: 640,
  dpr: 2,
  safe: { x: 0, y: 60, width: 360, height: 460 },
};
/** Centre of the play area, where the circle starts. */
const CENTER = { x: 180, y: 290 };
const TOPICS = ['core.mission'];

/** Signals catch what listeners throw; a test that expects no error checks this spy. */
const errorLog = vi.spyOn(console, 'error');

afterEach(() => {
  expect(errorLog).not.toHaveBeenCalled();
});

function setup(seed = 7, settings: Partial<GameSettings> = {}) {
  const pointers = new FakePointers();
  const keys = new FakeKeys();
  const input = new InputHandler(pointers, keys);
  const audio = createFakeAudio();
  const haptics = { pulse: vi.fn() };
  const panel = document.createElement('div');
  const overlay = document.createElement('div');
  const record = {
    plays: 0,
    wins: 0,
    bestScore: null,
    bestSeconds: null,
    medal: null,
    briefingSeen: false,
  };
  const tracker = new ObjectiveTracker({
    gameId: 'laser-link',
    seed,
    medals: { bronze: 1500, silver: 2400, gold: 3200 },
    record,
    isKnownTopic: (id) => TOPICS.includes(id),
  });
  const liveSettings = {
    quality: 'high' as const,
    reducedMotion: false,
    highContrast: false,
    relaxedPace: false,
    ...settings,
  };
  const g = createFakeContext2D();
  const rng = createRng(seed);
  const context: GameContext = {
    gameId: 'laser-link',
    seed,
    rng,
    fxRng: rng.fork('fx'),
    canvas: document.createElement('canvas'),
    g,
    view: VIEW,
    panel,
    overlay,
    input,
    audio,
    haptics,
    settings: liveSettings,
    session: tracker,
    firstPlay: true,
    record,
  };

  const log: string[] = [];
  tracker.milestoneReached.connect((text) => log.push(`milestone ${text}`));
  tracker.topicRaised.connect((topic) => log.push(`topic ${topic.topicId}`));
  tracker.actionRejected.connect((text) => log.push(`rejected ${text}`));
  const outcomes: SessionOutcome[] = [];
  tracker.sessionEnded.connect((end) => outcomes.push(end.outcome));

  const game: MiniGame = createPlaceholderModule('laser-link').create(context);
  game.resize(VIEW);

  /** A second generator on the same seed predicts where the circle goes after each tap. */
  const oracle = createRng(seed);
  const target = { ...CENTER };
  const moveTarget = (): void => {
    target.x = VIEW.safe.x + VIEW.safe.width * oracle.range(0.2, 0.8);
    target.y = VIEW.safe.y + VIEW.safe.height * oracle.range(0.2, 0.8);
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
    g,
    log,
    outcomes,
    settings: liveSettings,
    target,
    /** What the controller does on BEGIN_PLAY. */
    begin(): void {
      game.start();
      input.setEnabled(true);
    },
    /** Simulates `seconds` of play the way the controller does. */
    advance(seconds: number): void {
      const steps = Math.round(seconds / FIXED_DT);
      for (let step = 0; step < steps; step++) {
        tracker.tick(FIXED_DT);
        game.update(FIXED_DT);
      }
    },
    /** A quick tap on the canvas. */
    tap(x: number, y: number): void {
      pointers.touch(1, x, y);
      pointers.lift(1);
    },
    /** Taps the middle of the circle, wherever it is now. */
    tapTarget(): void {
      pointers.touch(1, target.x, target.y);
      pointers.lift(1);
      moveTarget();
    },
    button(): HTMLButtonElement {
      const button = panel.querySelector('button');
      if (!button) throw new Error('the game has no button in the panel');
      return button;
    },
  };
}

describe('placeholder game: the module', () => {
  it('carries the id it was made for', () => {
    expect(createPlaceholderModule('orbit-ops').id).toBe('orbit-ops');
    expect(createPlaceholderModule('cruise-control').id).toBe('cruise-control');
  });

  it('has a briefing picture for each how-to step of the games', () => {
    const { illustrations } = createPlaceholderModule('laser-link');
    expect(Object.keys(illustrations ?? {})).toEqual(['step-1', 'step-2', 'step-3']);
    const g = createFakeContext2D();
    for (const draw of Object.values(illustrations ?? {})) {
      for (const time of [0, 0.4, 1.7, 3.9, 60])
        expect(() => draw(g, 160, 120, time)).not.toThrow();
    }
    expect(g.calls.arc).toBeGreaterThan(0);
  });
});

describe('placeholder game: create()', () => {
  it('declares a time meter that ends the session and a pips meter for the taps', () => {
    const { tracker } = setup();
    expect(tracker.resources.map((state) => state.def)).toEqual([
      expect.objectContaining({
        id: 'time',
        icon: 'time',
        max: 30,
        initial: 30,
        failWhenEmpty: 'default',
      }),
      expect.objectContaining({
        id: 'attempts',
        icon: 'attempts',
        max: 5,
        initial: 5,
        display: 'pips',
      }),
    ]);
  });

  it('adds one button to the panel and nothing to the overlay', () => {
    const h = setup();
    expect(h.panel.children.length).toBe(1);
    expect(h.button().type).toBe('button');
    expect(h.button().textContent).not.toBe('');
    expect(h.overlay.children.length).toBe(0);
  });

  it('starts nothing before start() is called', () => {
    const h = setup();
    expect(h.audio.log).toEqual([]);
    expect(h.tracker.objective).toBe('');
    expect(h.log).toEqual([]);
  });

  it('can draw its starting state right away', () => {
    const h = setup();
    expect(() => h.game.render({ alpha: 0, time: 0, dt: 0 })).not.toThrow();
    expect(h.g.calls.fillRect).toBeGreaterThan(0);
    expect(h.g.calls.arc).toBeGreaterThan(0);
  });
});

describe('placeholder game: play', () => {
  it('chooses its music and objective in start()', () => {
    const h = setup();
    h.begin();
    expect(h.audio.log).toEqual(['music drift']);
    expect(h.tracker.objective).not.toBe('');
  });

  it('counts a tap on the circle: 20% progress, one tap fewer, points', () => {
    const h = setup();
    h.begin();
    h.tapTarget();
    expect(h.tracker.progress).toBeCloseTo(0.2, 12);
    expect(h.tracker.getResource('attempts')).toBe(4);
    expect(h.tracker.score).toBe(300);
    expect(h.audio.log).toContain('sfx game.collect');
    expect(h.context.haptics.pulse).toHaveBeenCalledWith('tap');
  });

  it('teaches one topic, on the first tap', () => {
    const h = setup();
    h.begin();
    h.tapTarget();
    h.tapTarget();
    expect(h.log.filter((line) => line.startsWith('topic'))).toEqual(['topic core.mission']);
  });

  it('celebrates a milestone at 60%', () => {
    const h = setup();
    h.begin();
    h.tapTarget();
    h.tapTarget();
    expect(h.log.some((line) => line.startsWith('milestone'))).toBe(false);
    h.tapTarget();
    expect(h.tracker.progress).toBeCloseTo(0.6, 12);
    expect(h.log.filter((line) => line.startsWith('milestone'))).toHaveLength(1);
  });

  it('completes at 100% with a result', () => {
    const h = setup();
    h.begin();
    h.advance(2);
    for (let tap = 0; tap < 5; tap++) h.tapTarget();

    expect(h.outcomes).toHaveLength(1);
    expect(h.outcomes[0]).toMatchObject({
      result: 'success',
      reasonId: 'default',
      progress: 1,
      // 5 taps x 300, plus 28 seconds left x 60.
      score: 1500 + 28 * 60,
      medal: 'silver',
      elapsedSeconds: 2,
      topics: ['core.mission'],
    });
    expect(h.outcomes[0]?.stats).toHaveLength(2);
    expect(h.tracker.getResource('attempts')).toBe(0);
  });

  it('rejects a tap outside the circle without changing anything', () => {
    const h = setup();
    h.begin();
    h.tap(20, 80);
    h.tap(CENTER.x + 60, CENTER.y);
    expect(h.log).toHaveLength(2);
    expect(h.log.every((line) => line.startsWith('rejected '))).toBe(true);
    expect(h.tracker.progress).toBe(0);
    expect(h.tracker.getResource('attempts')).toBe(5);
    expect(h.tracker.score).toBe(0);
  });

  it('counts a tap anywhere within the circle', () => {
    const h = setup();
    h.begin();
    h.tap(CENTER.x + 43, CENTER.y);
    expect(h.tracker.getResource('attempts')).toBe(4);
  });

  it('moves the circle after a tap, staying clear of the edges', () => {
    const h = setup();
    h.begin();
    h.tapTarget();
    expect(h.target).not.toEqual(CENTER);
    // The old spot no longer counts (unless the new one happens to overlap it).
    const dx = h.target.x - CENTER.x;
    const dy = h.target.y - CENTER.y;
    if (dx * dx + dy * dy > 44 * 44) {
      h.tap(CENTER.x, CENTER.y);
      expect(h.tracker.getResource('attempts')).toBe(4);
    }
    for (let tap = 0; tap < 3; tap++) {
      expect(h.target.x).toBeGreaterThanOrEqual(72);
      expect(h.target.x).toBeLessThanOrEqual(288);
      expect(h.target.y).toBeGreaterThanOrEqual(60 + 92);
      expect(h.target.y).toBeLessThanOrEqual(60 + 368);
      h.tapTarget();
    }
    expect(h.tracker.getResource('attempts')).toBe(1);
  });

  it('ignores input before play begins', () => {
    const h = setup();
    h.tap(CENTER.x, CENTER.y);
    h.keys.keyDown('KeyT');
    expect(h.tracker.progress).toBe(0);
    expect(h.log).toEqual([]);
  });
});

describe('placeholder game: the clock', () => {
  it('drains the time meter as play goes on', () => {
    const h = setup();
    h.begin();
    h.advance(10);
    expect(h.tracker.getResource('time')).toBeCloseTo(20, 6);
    expect(h.tracker.ended).toBe(false);
  });

  it('fails the session when the time is up', () => {
    const h = setup();
    h.begin();
    h.advance(29.9);
    expect(h.tracker.ended).toBe(false);
    h.advance(0.2);
    expect(h.outcomes).toHaveLength(1);
    expect(h.outcomes[0]).toMatchObject({
      result: 'failure',
      reasonId: 'default',
      medal: null,
      progress: 0,
    });
    expect(h.outcomes[0]?.elapsedSeconds).toBeCloseTo(30, 1);
  });

  it('runs slower with the relaxed pace setting, also when it changes during play', () => {
    const relaxed = setup(7, { relaxedPace: true });
    relaxed.begin();
    relaxed.advance(10);
    expect(relaxed.tracker.getResource('time')).toBeCloseTo(24, 6);

    const h = setup();
    h.begin();
    h.advance(10);
    h.settings.relaxedPace = true;
    h.advance(10);
    expect(h.tracker.getResource('time')).toBeCloseTo(30 - 10 - 6, 6);
  });

  it('keeps accepting update() during the outro without changing the result', () => {
    const h = setup();
    h.begin();
    for (let tap = 0; tap < 5; tap++) h.tapTarget();
    const time = h.tracker.getResource('time');
    h.advance(1.2);
    expect(h.tracker.getResource('time')).toBe(time);
    expect(h.outcomes).toHaveLength(1);
  });
});

describe('placeholder game: the hold control and the keyboard', () => {
  it('widens the circle while the panel button is held', () => {
    const h = setup();
    h.begin();
    const nearMiss = { x: CENTER.x + 55, y: CENTER.y };

    h.tap(nearMiss.x, nearMiss.y);
    expect(h.tracker.getResource('attempts')).toBe(5);

    h.button().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(h.input.isHeld('widen')).toBe(true);
    h.tap(nearMiss.x, nearMiss.y);
    expect(h.tracker.getResource('attempts')).toBe(4);

    h.button().dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    expect(h.input.isHeld('widen')).toBe(false);
  });

  it('lets go when the pointer leaves the button or the button loses focus', () => {
    const h = setup();
    h.begin();
    for (const ending of ['pointercancel', 'pointerleave', 'blur']) {
      h.button().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      expect(h.input.isHeld('widen')).toBe(true);
      h.button().dispatchEvent(new Event(ending));
      expect(h.input.isHeld('widen'), ending).toBe(false);
    }
  });

  it('holds with Space or Enter on the focused button', () => {
    const h = setup();
    h.begin();
    for (const key of [' ', 'Enter']) {
      h.button().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      expect(h.input.isHeld('widen'), key).toBe(true);
      h.button().dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
      expect(h.input.isHeld('widen'), key).toBe(false);
    }
    h.button().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(h.input.isHeld('widen')).toBe(false);
  });

  it('does not let the button hold anything while the game is paused', () => {
    const h = setup();
    h.begin();
    h.input.setEnabled(false);
    h.button().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(h.input.isHeld('widen')).toBe(false);
  });

  it('counts one tap per key press', () => {
    const h = setup();
    h.begin();
    h.keys.keyDown('KeyT');
    expect(h.tracker.getResource('attempts')).toBe(4);
    h.keys.keyDown('KeyT', true);
    h.keys.keyUp('KeyT');
    expect(h.tracker.getResource('attempts')).toBe(4);
  });

  it('can be played with the keyboard alone', () => {
    const h = setup();
    h.begin();
    h.keys.keyDown('KeyW');
    expect(h.input.isHeld('widen')).toBe(true);
    h.keys.keyUp('KeyW');
    for (let tap = 0; tap < 5; tap++) {
      h.keys.keyDown('KeyT');
      h.keys.keyDown('KeyT', true);
      h.keys.keyUp('KeyT');
    }
    expect(h.outcomes[0]?.result).toBe('success');
  });
});

describe('placeholder game: rendering', () => {
  it('draws without changing the state of the session', () => {
    const h = setup();
    h.begin();
    h.tapTarget();
    h.advance(0.5);
    const before = {
      time: h.tracker.getResource('time'),
      attempts: h.tracker.getResource('attempts'),
      progress: h.tracker.progress,
      score: h.tracker.score,
    };
    for (let frame = 0; frame < 30; frame++) {
      h.game.render({ alpha: 0.5, time: frame / 60, dt: 1 / 60 });
    }
    expect({
      time: h.tracker.getResource('time'),
      attempts: h.tracker.getResource('attempts'),
      progress: h.tracker.progress,
      score: h.tracker.score,
    }).toEqual(before);
    // The circle is where it was: a tap on it still counts.
    h.tapTarget();
    expect(h.tracker.getResource('attempts')).toBe(3);
  });

  it('draws in every combination of the display settings', () => {
    for (const reducedMotion of [false, true]) {
      for (const highContrast of [false, true]) {
        const h = setup(3, { reducedMotion, highContrast });
        h.begin();
        h.tapTarget();
        h.advance(0.1);
        expect(() => h.game.render({ alpha: 0, time: 1, dt: 1 / 60 })).not.toThrow();
      }
    }
  });

  it('follows a resize', () => {
    const h = setup();
    h.begin();
    const wide: Viewport = {
      width: 800,
      height: 400,
      dpr: 1,
      safe: { x: 100, y: 0, width: 600, height: 300 },
    };
    h.game.resize(wide);
    // The circle is in the middle of the new play area.
    h.tap(400, 150);
    expect(h.tracker.getResource('attempts')).toBe(4);
    expect(() => h.game.render({ alpha: 0, time: 0, dt: 0 })).not.toThrow();
  });
});

describe('placeholder game: the test bot', () => {
  it('wins when asked to', () => {
    const h = setup();
    h.begin();
    h.game.debugAutoplay?.('win');
    // One tap every 0.4 seconds: the fifth one comes after exactly two seconds.
    h.advance(1.9);
    expect(h.tracker.ended).toBe(false);
    expect(h.tracker.getResource('attempts')).toBe(1);
    h.advance(0.1);
    expect(h.outcomes[0]).toMatchObject({
      result: 'success',
      progress: 1,
      elapsedSeconds: 2,
      score: 1500 + 28 * 60,
    });
  });

  it('loses when asked to, by letting the time run out', () => {
    const h = setup();
    h.begin();
    h.game.debugAutoplay?.('lose');
    h.advance(31);
    expect(h.outcomes[0]).toMatchObject({ result: 'failure', progress: 0 });
  });

  it('keeps the player out while the bot plays', () => {
    const h = setup();
    h.begin();
    h.game.debugAutoplay?.('lose');
    h.tap(CENTER.x, CENTER.y);
    h.tap(5, 70);
    h.keys.keyDown('KeyT');
    expect(h.tracker.getResource('attempts')).toBe(5);
    expect(h.log).toEqual([]);
  });
});

describe('placeholder game: repeatable sessions', () => {
  function playThrough(seed: number): { outcome: SessionOutcome | undefined; path: string[] } {
    const h = setup(seed);
    const path: string[] = [];
    h.begin();
    for (let tap = 0; tap < 5; tap++) {
      h.advance(0.75);
      path.push(`${h.target.x.toFixed(3)},${h.target.y.toFixed(3)}`);
      h.tapTarget();
    }
    return { outcome: h.outcomes[0], path };
  }

  it('gives the same session for the same seed and the same input', () => {
    const first = playThrough(2024);
    const second = playThrough(2024);
    expect(first.outcome?.result).toBe('success');
    expect(second).toEqual(first);
  });

  it('gives a different session for a different seed', () => {
    expect(playThrough(2025).path).not.toEqual(playThrough(2024).path);
  });

  it('takes its randomness from the context only', () => {
    const random = vi.spyOn(Math, 'random');
    const h = setup();
    h.begin();
    for (let tap = 0; tap < 5; tap++) {
      h.advance(0.3);
      h.game.render({ alpha: 0, time: tap, dt: 1 / 60 });
      h.tapTarget();
    }
    expect(h.outcomes).toHaveLength(1);
    expect(random).not.toHaveBeenCalled();
  });
});

describe('placeholder game: destroy()', () => {
  it('takes back everything it set up', () => {
    const h = setup();
    h.begin();
    const button = h.button();

    h.game.destroy();

    expect(h.panel.children.length).toBe(0);
    expect(h.overlay.children.length).toBe(0);
    // It no longer listens: a tap changes nothing and raises no feedback.
    h.tap(CENTER.x, CENTER.y);
    h.tap(5, 70);
    h.keys.keyDown('KeyT');
    expect(h.tracker.progress).toBe(0);
    expect(h.log).toEqual([]);
    expect(button.isConnected).toBe(false);
  });
});
