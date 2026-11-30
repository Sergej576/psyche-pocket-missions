// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTENT } from '@/content';
import { orbitOpsContent } from '@/content/games/orbit-ops';
import { FIXED_DT, type Viewport } from '@/engine/api';
import { createRng } from '@/engine/rng';
import type { GameContext, GameSettings, MiniGame, SessionOutcome } from '@/logic/api';
import { InputHandler } from '@/logic/input-handler';
import { ObjectiveTracker } from '@/logic/objective-tracker';
import { createFakeAudio, FakeKeys, FakePointers } from '@/logic/test-fakes';
import orbitOps from '../index';
import { CONFIG } from '../logic/config';
import { REASON_IDS, TEACH_TOPICS } from '../logic/sim';

const VIEW: Viewport = {
  width: 360,
  height: 640,
  dpr: 2,
  safe: { x: 0, y: 104, width: 360, height: 230 },
};

/** Signals swallow what listeners throw; a test that expects no error checks this spy. */
const errorLog = vi.spyOn(console, 'error');

/**
 * A 2D context that accepts everything and draws nothing, with the few results
 * the drawing code reads (gradients, image data, text widths). It counts calls
 * by name only, so a whole session of frames stays cheap.
 */
function fake2D(): CanvasRenderingContext2D & { readonly calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const state: Record<string | symbol, unknown> = { calls, canvas: { width: 300, height: 150 } };
  const gradient = { addColorStop: (): void => undefined };
  const results: Record<string, (...args: number[]) => unknown> = {
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createImageData: (width = 1, height = 1) => ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    }),
    measureText: () => ({ width: 40 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  return new Proxy(state, {
    get(target, name) {
      if (name in target || typeof name === 'symbol') return target[name];
      return (...args: number[]): unknown => {
        calls[name] = (calls[name] ?? 0) + 1;
        return results[name]?.(...args);
      };
    },
    set(target, name, value) {
      target[name] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & { readonly calls: Record<string, number> };
}

/** Stand-in for Path2D (missing in happy-dom): the spacecraft drawing builds its shapes with it. */
class NoPath2D {
  moveTo(): void {}
  lineTo(): void {}
  bezierCurveTo(): void {}
  quadraticCurveTo(): void {}
  arc(): void {}
  arcTo(): void {}
  ellipse(): void {}
  rect(): void {}
  closePath(): void {}
  addPath(): void {}
}

beforeEach(() => {
  // happy-dom has no canvas drawing; the shared art paints into hidden canvases.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => fake2D()) as never);
  vi.stubGlobal('Path2D', NoPath2D);
});

afterEach(() => {
  vi.unstubAllGlobals();
  expect(errorLog).not.toHaveBeenCalled();
  document.body.replaceChildren();
});

function setup(seed: number, settings: Partial<GameSettings> = {}, firstPlay = false) {
  const pointers = new FakePointers();
  const keys = new FakeKeys();
  const input = new InputHandler(pointers, keys);
  const audio = createFakeAudio();
  const haptics = { pulse: vi.fn() };
  const panel = document.createElement('div');
  const overlay = document.createElement('div');
  const canvas = document.createElement('canvas');
  document.body.append(canvas, panel, overlay);
  const record = {
    plays: 0,
    wins: 0,
    bestScore: null,
    bestSeconds: null,
    medal: null,
    briefingSeen: !firstPlay,
  };
  const tracker = new ObjectiveTracker({
    gameId: 'orbit-ops',
    seed,
    medals: orbitOpsContent.medals,
    record,
    isKnownTopic: (id) => id in CONTENT.topics,
  });
  const live = {
    quality: 'high' as const,
    reducedMotion: false,
    highContrast: false,
    relaxedPace: false,
    ...settings,
  };
  const rng = createRng(seed);
  const g = fake2D();
  const context: GameContext = {
    gameId: 'orbit-ops',
    seed,
    rng,
    fxRng: rng.fork('fx'),
    canvas,
    g,
    view: VIEW,
    panel,
    overlay,
    input,
    audio,
    haptics,
    settings: live,
    session: tracker,
    firstPlay,
    record,
  };

  const log: string[] = [];
  tracker.toastRequested.connect(({ text }) => log.push(`toast ${text}`));
  tracker.actionRejected.connect((text) => log.push(`rejected ${text}`));
  tracker.milestoneReached.connect((text) => log.push(`milestone ${text}`));
  const topics: { topicId: string; blocking: boolean }[] = [];
  tracker.topicRaised.connect((topic) => topics.push(topic));
  const outcomes: SessionOutcome[] = [];
  let outroSteps = 0;
  tracker.sessionEnded.connect((end) => {
    outcomes.push(end.outcome);
    outroSteps = Math.round(end.outroSeconds / FIXED_DT);
  });

  const game: MiniGame = orbitOps.create(context);
  game.resize(VIEW);

  let time = 0;
  return {
    game,
    context,
    tracker,
    input,
    keys,
    panel,
    overlay,
    canvas,
    g,
    log,
    topics,
    outcomes,
    /** What the session controller does on BEGIN_PLAY. */
    begin(): void {
      game.start();
      input.setEnabled(true);
    },
    /** Plays `seconds` like the controller: ticks while running, then the outro. Returns seconds used. */
    run(seconds: number): number {
      const steps = Math.round(seconds / FIXED_DT);
      for (let step = 0; step < steps; step++) {
        if (tracker.ended) {
          if (outroSteps <= 0) return step * FIXED_DT;
          outroSteps -= 1;
        } else {
          tracker.tick(FIXED_DT);
        }
        game.update(FIXED_DT);
        time += FIXED_DT;
        if (step % 30 === 0) game.render({ alpha: 0, time, dt: FIXED_DT * 30 });
      }
      return seconds;
    },
    press(code: string): void {
      keys.keyDown(code);
      keys.keyUp(code);
    },
  };
}

describe('Orbit Ops: autoplay (the test hooks use the same path)', () => {
  it("'win' reaches a successful outcome on seeds 1..20 within 300 s", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = setup(seed);
      s.begin();
      s.game.debugAutoplay?.('win');
      const used = s.run(300);
      expect(s.outcomes, `seed ${seed}`).toHaveLength(1);
      expect(s.outcomes[0]?.result, `seed ${seed}`).toBe('success');
      expect(used, `seed ${seed}`).toBeLessThan(300);
      s.game.destroy();
    }
  });

  it("'lose' reaches a failed outcome on seeds 1..20 within 300 s", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = setup(seed);
      s.begin();
      s.game.debugAutoplay?.('lose');
      const used = s.run(300);
      expect(s.outcomes, `seed ${seed}`).toHaveLength(1);
      expect(s.outcomes[0]?.result, `seed ${seed}`).toBe('failure');
      expect(s.outcomes[0]?.reasonId).toBe('goals-unmet');
      expect(used, `seed ${seed}`).toBeLessThan(300);
      s.game.destroy();
    }
  });

  it('is deterministic: the same seed gives the same result', () => {
    const scores = [7, 7].map((seed) => {
      const s = setup(seed);
      s.begin();
      s.game.debugAutoplay?.('win');
      s.run(300);
      s.game.destroy();
      return s.outcomes[0]?.score;
    });
    expect(scores[0]).toBe(scores[1]);
  });

  it('reports at most five stat lines, the medal thresholds of the rules and a known reason', () => {
    const s = setup(1);
    s.begin();
    s.game.debugAutoplay?.('win');
    s.run(300);
    const outcome = s.outcomes[0] as SessionOutcome;
    expect(outcome.stats.length).toBeLessThanOrEqual(5);
    expect(Object.keys(orbitOpsContent.outcomes.success)).toContain(outcome.reasonId);
    expect(outcome.topics).toContain('orbit-ops.weigh-the-evidence');
    s.game.destroy();
  });
});

describe('Orbit Ops: content matches the rules', () => {
  it('uses the medal thresholds of the rules', () => {
    expect(orbitOpsContent.medals).toEqual(CONFIG.medals);
  });

  it('has an outcome text for every reason id the rules can end with', () => {
    const all = {
      ...orbitOpsContent.outcomes.success,
      ...orbitOpsContent.outcomes.failure,
    };
    for (const reason of REASON_IDS) expect(all[reason], reason).toBeDefined();
  });

  it('has a topic for every teaching moment of the rules', () => {
    for (const topic of TEACH_TOPICS) {
      expect(orbitOpsContent.topics[`orbit-ops.${topic}`], topic).toBeDefined();
    }
    expect(orbitOpsContent.topics['orbit-ops.instruments']).toBeDefined();
  });

  it('has a picture for every step of the briefing', () => {
    for (const step of orbitOpsContent.briefing.steps) {
      expect(orbitOps.illustrations?.[step.art], step.art).toBeTypeOf('function');
    }
  });
});

describe('Orbit Ops: playing by hand', () => {
  it('builds the planner and the scene text before play starts', () => {
    const s = setup(1);
    expect(s.panel.querySelectorAll('.pm-oo-orbit')).toHaveLength(4);
    expect(s.panel.querySelectorAll('.pm-oo-cell')).toHaveLength(CONFIG.mission.blockCount);
    expect(s.canvas.getAttribute('aria-label')).toContain('orbit A');
    const fly = s.panel.querySelector('.pm-oo-fly') as HTMLButtonElement;
    expect(fly.getAttribute('aria-disabled')).toBeNull();
    expect(fly.textContent).toContain('A');
    s.game.destroy();
  });

  it('flies a block with the keyboard and refuses a locked orbit with a reason', () => {
    const s = setup(1);
    s.begin();
    s.run(0.1);
    // B is locked at the start: picking it is refused, and Fly is disabled with the reason.
    s.press('Digit2');
    expect(s.log.some((line) => line.startsWith('rejected') && line.includes('B'))).toBe(true);
    const fly = s.panel.querySelector('.pm-oo-fly') as HTMLButtonElement;
    expect(fly.getAttribute('aria-disabled')).toBe('true');
    expect(s.panel.querySelector('.pm-oo-status')?.textContent).toContain('8%');
    const pressed = s.panel.querySelector('.pm-oo-orbit[data-orbit="B"]');
    expect(pressed?.getAttribute('aria-pressed')).toBe('true');

    // Back to A and fly: the block plays for its 3.5 seconds.
    s.press('KeyA');
    s.press('Enter');
    s.run(0.2);
    expect(s.tracker.progress).toBeGreaterThan(0);
    s.run(CONFIG.time.blockSeconds);
    // B is open now: choose it and fly with the button.
    expect(s.log.some((line) => line.startsWith('toast') && line.includes('B'))).toBe(true);
    s.press('Digit2');
    (s.panel.querySelector('.pm-oo-fly') as HTMLButtonElement).click();
    s.run(0.1);
    expect(s.tracker.getResource('xenon')).toBe(CONFIG.xenon.tank - 1);
    expect(s.panel.querySelector('.pm-oo-cell')?.textContent).toContain('A');
    s.game.destroy();
  });

  it('a tap on an orbit button previews it without spending anything', () => {
    const s = setup(1);
    s.begin();
    s.run(0.1);
    s.press('Enter');
    s.run(CONFIG.time.blockSeconds + 0.2);
    const button = s.panel.querySelector('.pm-oo-orbit[data-orbit="B"]') as HTMLButtonElement;
    button.click();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(
      s.panel.querySelector('.pm-oo-goal[data-goal="maps"] .pm-oo-goal__gain')?.textContent,
    ).toMatch(/^\+\d+$/);
    expect(s.tracker.getResource('xenon')).toBe(CONFIG.xenon.tank);
    s.game.destroy();
  });

  it('teaches the sunlight as its one blocking topic for first-time players, and paces the rest', () => {
    const s = setup(1, {}, true);
    s.begin();
    s.run(0.1);
    s.press('Enter');
    s.run(CONFIG.time.blockSeconds + 0.5);
    const blocking = s.topics.filter((topic) => topic.blocking);
    expect(blocking.map((topic) => topic.topicId)).toEqual(['orbit-ops.sideways-spin']);
    s.game.destroy();
  });

  it('never raises two non-blocking topics within 15 seconds of play', () => {
    const s = setup(3);
    s.begin();
    const raisedAt: number[] = [];
    s.tracker.topicRaised.connect(() => raisedAt.push(s.tracker.elapsed));
    s.game.debugAutoplay?.('win');
    s.run(300);
    // The last two notes are raised together at the very end, on purpose.
    const during = raisedAt.slice(0, -2);
    for (let i = 1; i < during.length; i++) {
      expect((during[i] as number) - (during[i - 1] as number)).toBeGreaterThanOrEqual(14.9);
    }
    s.game.destroy();
  });

  it('gives a bigger xenon tank in relaxed mode and still wins', () => {
    const s = setup(4, { relaxedPace: true });
    expect(s.tracker.getResource('xenon')).toBe(CONFIG.relaxed.xenonTank);
    s.begin();
    s.game.debugAutoplay?.('win');
    s.run(300);
    expect(s.outcomes[0]?.result).toBe('success');
    s.game.destroy();
  });

  it('keeps drawing with reduced motion, low quality and high contrast', () => {
    const s = setup(5, { reducedMotion: true, quality: 'low', highContrast: true });
    s.begin();
    s.game.debugAutoplay?.('win');
    s.run(300);
    expect(s.outcomes[0]?.result).toBe('success');
    expect(s.g.calls.ellipse ?? 0).toBeGreaterThan(0);
    s.game.destroy();
  });

  it('removes its controls and overlay when destroyed', () => {
    const s = setup(2);
    s.begin();
    s.run(1);
    s.game.destroy();
    expect(s.panel.childElementCount).toBe(0);
    expect(s.overlay.childElementCount).toBe(0);
  });
});
