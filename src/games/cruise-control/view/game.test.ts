// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cruiseControlContent } from '@/content/games/cruise-control';
import { FIXED_DT, type Viewport } from '@/engine/api';
import { createRng } from '@/engine/rng';
import type { GameContext, GameSettings, MiniGame, SessionOutcome } from '@/logic/api';
import { InputHandler } from '@/logic/input-handler';
import { ObjectiveTracker } from '@/logic/objective-tracker';
import { createFakeAudio, FakeKeys, FakePointers } from '@/logic/test-fakes';
import cruiseControl from '../index';
import { CONFIG } from '../logic/config';
import { TEACH_TOPICS } from '../logic/sim';
import { MIN_GAP_SECONDS } from './teaching';

const VIEW: Viewport = {
  width: 390,
  height: 844,
  dpr: 2,
  safe: { x: 0, y: 104, width: 390, height: 500 },
};

/**
 * A 2D context that accepts every call. The few methods whose results are used
 * (gradients, image data, text width, the transform) return small stand-ins.
 */
function fakeContext(): CanvasRenderingContext2D {
  const state: Record<string, unknown> = { globalAlpha: 1, lineWidth: 1, font: '10px sans-serif' };
  const special: Record<string, (...args: unknown[]) => unknown> = {
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    createImageData: (width, height) => ({
      width,
      height,
      data: new Uint8ClampedArray((width as number) * (height as number) * 4),
    }),
    getTransform: () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }),
    measureText: (text) => ({ width: String(text).length * 7 }),
  };
  const context = new Proxy(state, {
    get(target, property) {
      if (typeof property !== 'string') return undefined;
      if (property in target) return target[property];
      return (...args: unknown[]): unknown => special[property]?.(...args);
    },
    set(target, property, value) {
      if (typeof property === 'string') target[property] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  state.canvas = { width: 780, height: 1688 };
  return context;
}

/** Path2D does not exist in happy-dom: a stand-in that accepts every path command. */
class FakePath2D {
  constructor() {
    // biome-ignore lint/correctness/noConstructorReturn: the stand-in accepts any path command
    return new Proxy(this, {
      get: (target, property) =>
        property in target ? Reflect.get(target, property) : () => undefined,
    });
  }
}

beforeEach(() => {
  vi.stubGlobal('Path2D', FakePath2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => fakeContext() as unknown as RenderingContext,
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(seed = 5, settings: Partial<GameSettings> = {}, firstPlay = true) {
  const pointers = new FakePointers();
  const keys = new FakeKeys();
  const input = new InputHandler(pointers, keys);
  const audio = createFakeAudio();
  const haptics = { pulse: vi.fn() };
  const panel = document.createElement('div');
  const overlay = document.createElement('div');
  const canvas = document.createElement('canvas');
  const record = {
    plays: 0,
    wins: 0,
    bestScore: null,
    bestSeconds: null,
    medal: null,
    briefingSeen: !firstPlay,
  };
  const tracker = new ObjectiveTracker({
    gameId: 'cruise-control',
    seed,
    medals: cruiseControlContent.medals,
    record,
    isKnownTopic: (id) => id in cruiseControlContent.topics,
  });
  const liveSettings = {
    quality: 'high' as 'high' | 'low',
    reducedMotion: false,
    highContrast: false,
    relaxedPace: false,
    ...settings,
  };
  const rng = createRng(seed);
  const context: GameContext = {
    gameId: 'cruise-control',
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
    haptics,
    settings: liveSettings,
    session: tracker,
    firstPlay,
    record,
  };

  const outcomes: SessionOutcome[] = [];
  tracker.sessionEnded.connect((end) => outcomes.push(end.outcome));
  const topics: { id: string; blocking: boolean; at: number }[] = [];
  tracker.topicRaised.connect((topic) =>
    topics.push({ id: topic.topicId, blocking: topic.blocking, at: tracker.elapsed }),
  );
  const rejected: (string | undefined)[] = [];
  tracker.actionRejected.connect((text) => rejected.push(text));
  const toasts: string[] = [];
  tracker.toastRequested.connect((toast) => toasts.push(toast.text));

  const game: MiniGame = cruiseControl.create(context);
  game.resize(VIEW);

  return {
    game,
    tracker,
    input,
    keys,
    pointers,
    audio,
    panel,
    overlay,
    canvas,
    outcomes,
    topics,
    rejected,
    toasts,
    settings: liveSettings,
    /** What the session controller does on BEGIN_PLAY. */
    begin(): void {
      game.start();
      input.setEnabled(true);
    },
    /** Plays `seconds` of game time the way the controller does (render every 4th step). */
    advance(seconds: number, render = false): void {
      const steps = Math.round(seconds / FIXED_DT);
      for (let step = 0; step < steps; step++) {
        tracker.tick(FIXED_DT);
        game.update(FIXED_DT);
        if (render && step % 4 === 0)
          game.render({ alpha: 0, time: step * FIXED_DT, dt: 4 * FIXED_DT });
      }
    },
    button(selector: string): HTMLButtonElement {
      const element = panel.querySelector(selector);
      if (!(element instanceof HTMLButtonElement)) throw new Error(`no button ${selector}`);
      return element;
    },
  };
}

describe('cruise control: the module', () => {
  it('is the cruise-control game with a picture for every how-to step', () => {
    expect(cruiseControl.id).toBe('cruise-control');
    const arts = cruiseControlContent.briefing.steps.map((step) => step.art);
    expect(Object.keys(cruiseControl.illustrations ?? {}).sort()).toEqual([...arts].sort());
    const g = fakeContext();
    for (const draw of Object.values(cruiseControl.illustrations ?? {})) {
      for (const time of [0, 0.5, 2.7, 5.9, 61]) {
        expect(() => draw(g, 320, 170, time)).not.toThrow();
        expect(() => draw(g, 280, 150, time)).not.toThrow();
      }
    }
  });

  it('uses the medals of the rules', () => {
    expect(cruiseControlContent.medals).toEqual(CONFIG.medals);
  });

  it('has text for every outcome and every teaching moment of the rules', () => {
    for (const reason of ['default', 'low-reserve']) {
      expect(cruiseControlContent.outcomes.success).toHaveProperty(reason);
    }
    for (const reason of ['default', 'xenon-empty', 'frozen', 'late']) {
      expect(cruiseControlContent.outcomes.failure).toHaveProperty(reason);
    }
    for (const topic of TEACH_TOPICS) expect(cruiseControlContent.topics).toHaveProperty(topic);
  });
});

describe('cruise control: a session', () => {
  it('declares battery, xenon, warmth and navigation meters, and starts nothing before start()', () => {
    const h = setup();
    expect(h.tracker.resources.map((meter) => meter.def.id)).toEqual([
      'battery',
      'xenon',
      'warmth',
      'nav',
    ]);
    const xenon = h.tracker.resources[1];
    expect(xenon?.def.max).toBe(CONFIG.engine.xenonTankKg);
    expect(xenon?.def.failWhenEmpty).toBeUndefined();
    expect(h.audio.log).toEqual([]);
    expect(h.tracker.objective).toBe('');
    expect(h.canvas.getAttribute('aria-label')).toContain('Cruise 1');
  });

  it('builds the control deck and the text overlay', () => {
    const h = setup();
    expect(h.panel.querySelectorAll('button').length).toBe(6);
    expect(h.button('.pm-cc-backup').hidden).toBe(true);
    expect(h.overlay.querySelector('.pm-cc-head')).not.toBeNull();
    h.game.destroy();
    expect(h.panel.children.length).toBe(0);
    expect(h.overlay.children.length).toBe(0);
  });

  it('starts the music and asks the player to start the engine', () => {
    const h = setup();
    h.begin();
    expect(h.audio.log).toContain('music drift');
    expect(h.tracker.objective).toBe(cruiseControlContent.strings['objective.start']);
  });

  it('raises the engine with the plus button and with the Up arrow, one step per press', () => {
    const h = setup();
    h.begin();
    h.button('.pm-cc-step[data-dir="up"]').click();
    h.advance(FIXED_DT);
    h.keys.keyDown('ArrowUp');
    h.keys.keyUp('ArrowUp');
    h.advance(FIXED_DT);
    h.game.render({ alpha: 0, time: 0, dt: FIXED_DT });
    expect(h.panel.querySelectorAll('.pm-cc-level[data-on="true"]').length).toBe(2);
    expect(h.audio.log.filter((entry) => entry === 'sfx game.lock').length).toBe(2);
    expect(h.tracker.objective).toBe(cruiseControlContent.strings['objective.cruise1']);
  });

  it('switches heaters, science and check-in from the deck and from the keyboard', () => {
    const h = setup();
    h.begin();
    h.button('.pm-cc-sys[data-load="heaters"]').click();
    h.keys.keyDown('KeyS');
    h.keys.keyUp('KeyS');
    h.advance(FIXED_DT);
    h.game.render({ alpha: 0, time: 0, dt: FIXED_DT });
    expect(h.button('.pm-cc-sys[data-load="heaters"]').dataset.level).toBe('1');
    expect(h.button('.pm-cc-sys[data-load="science"]').getAttribute('aria-pressed')).toBe('true');
    h.keys.keyDown('KeyC');
    h.keys.keyUp('KeyC');
    h.advance(FIXED_DT);
    h.game.render({ alpha: 0, time: 0, dt: FIXED_DT });
    expect(h.button('.pm-cc-sys[data-load="radio"]').getAttribute('aria-disabled')).toBe('true');
  });

  it('explains a refused action instead of ignoring it', () => {
    const h = setup();
    h.begin();
    h.keys.keyDown('KeyC');
    h.keys.keyUp('KeyC');
    h.advance(FIXED_DT);
    h.button('.pm-cc-sys[data-load="radio"]').click();
    h.advance(FIXED_DT);
    h.keys.keyDown('KeyB');
    h.keys.keyUp('KeyB');
    h.advance(FIXED_DT);
    expect(h.rejected).toEqual([
      cruiseControlContent.strings['reject.checkin.in-progress'],
      cruiseControlContent.strings['reject.backup'],
    ]);
  });

  it('ignores the controls while input is closed (paused)', () => {
    const h = setup();
    h.game.start();
    h.button('.pm-cc-step[data-dir="up"]').click();
    h.advance(1);
    h.game.render({ alpha: 0, time: 0, dt: FIXED_DT });
    expect(h.panel.querySelectorAll('.pm-cc-level[data-on="true"]').length).toBe(0);
  });

  it('draws every chapter of the cruise without errors, in every look', () => {
    const h = setup(3);
    h.begin();
    h.game.debugAutoplay?.('win');
    h.settings.reducedMotion = true;
    h.advance(60, true);
    h.settings.quality = 'low';
    h.settings.highContrast = true;
    h.advance(60, true);
    h.settings.reducedMotion = false;
    h.game.resize({ ...VIEW, height: 568, safe: { x: 0, y: 104, width: 320, height: 260 } });
    h.advance(80, true);
    expect(h.outcomes).toHaveLength(1);
    h.advance(3, true);
  });
});

describe('cruise control: teaching', () => {
  it('raises topics with gaps of at least MIN_GAP_SECONDS, never twice, and only known ones', () => {
    const h = setup(7, {}, false);
    h.begin();
    h.game.debugAutoplay?.('win');
    h.advance(300);
    const ids = h.topics.map((topic) => topic.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(cruiseControlContent.topics).toHaveProperty(id);
    const queued = h.topics.filter((topic) => topic.id !== 'cruise-control.arrival');
    for (let i = 1; i < queued.length; i++) {
      const gap = (queued[i]?.at ?? 0) - (queued[i - 1]?.at ?? 0);
      expect(gap).toBeGreaterThanOrEqual(MIN_GAP_SECONDS - 1);
    }
    expect(ids).toContain('cruise-control.thrust');
    expect(ids).toContain('cruise-control.gravity-assist');
    expect(ids[ids.length - 1]).toBe('cruise-control.arrival');
  });

  it('opens one blocking panel for the valve problem on a first play, and none for a bot', () => {
    const first = setup(4, {}, true);
    first.begin();
    first.game.debugAutoplay?.('win');
    first.advance(300);
    expect(first.topics.filter((topic) => topic.blocking)).toEqual([]);

    const player = setup(4, {}, true);
    player.begin();
    // A player who starts the engine and waits for the valve problem.
    player.keys.keyDown('ArrowUp');
    player.keys.keyUp('ArrowUp');
    player.advance(CONFIG.anomaly.month * CONFIG.clock.secondsPerMonth + 1);
    const blocking = player.topics.filter((topic) => topic.blocking);
    expect(blocking.map((topic) => topic.id)).toEqual(['cruise-control.pressure-anomaly']);
    player.game.render({ alpha: 0, time: 0, dt: FIXED_DT });
    expect(player.button('.pm-cc-backup').hidden).toBe(false);
    expect(player.tracker.objective).toBe(cruiseControlContent.strings['objective.anomaly']);
  });
});

describe('cruise control: test autoplay', () => {
  it("'win' reaches the asteroid for seeds 1 to 20", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const h = setup(seed);
      h.begin();
      h.game.debugAutoplay?.('win');
      h.advance(300);
      expect(h.outcomes, `seed ${seed}`).toHaveLength(1);
      expect(h.outcomes[0]?.result, `seed ${seed}`).toBe('success');
      expect(h.outcomes[0]?.stats.length).toBeLessThanOrEqual(5);
      h.game.destroy();
    }
  }, 60_000);

  it("'lose' fails for seeds 1 to 20", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const h = setup(seed);
      h.begin();
      h.game.debugAutoplay?.('lose');
      h.advance(300);
      expect(h.outcomes, `seed ${seed}`).toHaveLength(1);
      expect(h.outcomes[0]?.result, `seed ${seed}`).toBe('failure');
      h.game.destroy();
    }
  }, 60_000);

  it("'win' also arrives with the relaxed pace", () => {
    const h = setup(11, { relaxedPace: true });
    h.begin();
    h.game.debugAutoplay?.('win');
    h.advance(300);
    expect(h.outcomes[0]?.result).toBe('success');
    expect(h.outcomes[0]?.elapsedSeconds).toBeGreaterThan(200);
  }, 30_000);
});
