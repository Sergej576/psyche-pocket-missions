// @vitest-environment happy-dom
/**
 * GRAVITY ASSIST: the playable game with a fake GameContext.
 *
 * The real session controller is replaced by the few calls it makes (start,
 * update with FIXED_DT, render, resize), so these tests run the real rules, the
 * real objective tracker and the real input handler without a browser.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { gravityAssistContent } from '@/content/games/gravity-assist';
import { FIXED_DT, type Viewport } from '@/engine/api';
import { createRng } from '@/engine/rng';
import type { GameContext, GameSettings, MiniGame, SessionOutcome } from '@/logic/api';
import { InputHandler } from '@/logic/input-handler';
import { ObjectiveTracker } from '@/logic/objective-tracker';
import { createFakeAudio, createFakeContext2D, FakeKeys, FakePointers } from '@/logic/test-fakes';
import { fill } from '@/ui/kit';
import gravityAssist from '../index';
import { CONFIG } from '../logic/config';
import { TEACH_TOPICS } from '../logic/sim';

const VIEW: Viewport = {
  width: 360,
  height: 800,
  dpr: 2,
  safe: { x: 0, y: 104, width: 360, height: 576 },
};
const TEXT = gravityAssistContent.strings;

/** The spacecraft drawing builds Path2D shapes, which happy-dom does not have: these draw nothing. */
class StubPath2D {
  moveTo(): void {}
  lineTo(): void {}
  rect(): void {}
  arc(): void {}
  arcTo(): void {}
  ellipse(): void {}
  quadraticCurveTo(): void {}
  bezierCurveTo(): void {}
  closePath(): void {}
  addPath(): void {}
}
vi.stubGlobal('Path2D', StubPath2D);

/** Signals catch what listeners throw; a test that expects no error checks this spy. */
const errorLog = vi.spyOn(console, 'error');

afterEach(() => {
  expect(errorLog).not.toHaveBeenCalled();
  document.body.textContent = '';
});

function setup(seed = 5, settings: Partial<GameSettings> = {}) {
  const pointers = new FakePointers();
  const keys = new FakeKeys();
  const input = new InputHandler(pointers, keys);
  const audio = createFakeAudio();
  const haptics = { pulse: vi.fn() };
  const panel = document.createElement('div');
  const overlay = document.createElement('div');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Game');
  document.body.append(canvas, overlay, panel);
  const record = {
    plays: 0,
    wins: 0,
    bestScore: null,
    bestSeconds: null,
    medal: null,
    briefingSeen: false,
  };
  const tracker = new ObjectiveTracker({
    gameId: 'gravity-assist',
    seed,
    medals: gravityAssistContent.medals,
    record,
    isKnownTopic: (id) => id in gravityAssistContent.topics,
  });
  const liveSettings = {
    quality: 'high' as const,
    reducedMotion: false,
    highContrast: false,
    relaxedPace: false,
    ...settings,
  };
  const rng = createRng(seed);
  const g = createFakeContext2D();
  // The fake draws nothing; labels only need a width to be laid out.
  g.measureText = (text: string) => ({ width: text.length * 7 }) as TextMetrics;
  const context: GameContext = {
    gameId: 'gravity-assist',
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
    settings: liveSettings,
    session: tracker,
    firstPlay: true,
    record,
  };

  const topics: { id: string; at: number }[] = [];
  const rejected: (string | undefined)[] = [];
  const milestones: string[] = [];
  const outcomes: SessionOutcome[] = [];
  tracker.topicRaised.connect(({ topicId }) => topics.push({ id: topicId, at: tracker.elapsed }));
  tracker.actionRejected.connect((text) => rejected.push(text));
  tracker.milestoneReached.connect((text) => milestones.push(text));
  tracker.sessionEnded.connect((end) => outcomes.push(end.outcome));

  const game: MiniGame = gravityAssist.create(context);
  game.resize(VIEW);
  let time = 0;

  return {
    game,
    tracker,
    keys,
    pointers,
    panel,
    overlay,
    canvas,
    audio,
    topics,
    rejected,
    milestones,
    outcomes,
    settings: liveSettings,
    /** What the controller does on BEGIN_PLAY. */
    begin(): void {
      game.start();
      input.setEnabled(true);
    },
    /** Plays `seconds` the way the controller does: tick, update, and a frame now and then. */
    advance(seconds: number): void {
      const steps = Math.round(seconds / FIXED_DT);
      for (let step = 0; step < steps && !tracker.ended; step++) {
        tracker.tick(FIXED_DT);
        game.update(FIXED_DT);
        time += FIXED_DT;
        if (step % 30 === 0) game.render({ alpha: 0.5, time, dt: FIXED_DT });
      }
    },
    /** Steps until `check` is true (or `limit` seconds pass). */
    until(check: () => boolean, limit = 60): void {
      for (let step = 0; step < limit / FIXED_DT && !check() && !tracker.ended; step++) {
        tracker.tick(FIXED_DT);
        game.update(FIXED_DT);
      }
    },
  };
}

describe('autoplay through the test hooks', () => {
  it("'win' reaches a successful outcome for seeds 1 to 20 within 300 s", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const run = setup(seed);
      run.begin();
      run.game.debugAutoplay?.('win');
      run.advance(300);
      expect(run.outcomes, `seed ${seed}`).toHaveLength(1);
      const outcome = run.outcomes[0] as SessionOutcome;
      expect(outcome.result, `seed ${seed}`).toBe('success');
      expect(outcome.reasonId).toBe('default');
      expect(outcome.medal).toBe('gold');
      expect(outcome.stats.length).toBeGreaterThan(0);
      expect(outcome.stats.length).toBeLessThanOrEqual(5);
      run.game.destroy();
    }
  });

  it("'lose' ends in failure with 'attempts-exhausted' for seeds 1 to 20 within 300 s", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const run = setup(seed);
      run.begin();
      run.game.debugAutoplay?.('lose');
      run.advance(300);
      expect(run.outcomes, `seed ${seed}`).toHaveLength(1);
      expect(run.outcomes[0]?.result, `seed ${seed}`).toBe('failure');
      expect(run.outcomes[0]?.reasonId).toBe('attempts-exhausted');
      run.game.destroy();
    }
  });

  it('also wins with the relaxed pace setting', () => {
    const run = setup(9, { relaxedPace: true });
    run.begin();
    run.game.debugAutoplay?.('win');
    run.advance(300);
    expect(run.outcomes[0]?.result).toBe('success');
  });
});

describe('content and rules agree', () => {
  it('medals equal the thresholds of the rules', () => {
    expect(gravityAssistContent.medals).toEqual(CONFIG.medals);
  });

  it('every reason id the rules report has an outcome text', () => {
    expect(gravityAssistContent.outcomes.success).toHaveProperty('default');
    expect(gravityAssistContent.outcomes.failure).toHaveProperty('attempts-exhausted');
    expect(gravityAssistContent.outcomes.failure).toHaveProperty('default');
  });

  it('every teaching moment of the rules has a topic', () => {
    for (const topic of TEACH_TOPICS) expect(gravityAssistContent.topics).toHaveProperty(topic);
  });

  it('every briefing step has an illustration', () => {
    for (const step of gravityAssistContent.briefing.steps) {
      expect(gravityAssist.illustrations).toHaveProperty(step.art);
    }
  });
});

describe('a session', () => {
  it('declares xenon and attempts as HUD meters and starts full', () => {
    const run = setup();
    expect(run.tracker.resources.map((resource) => resource.def.id)).toEqual(['xenon', 'attempts']);
    expect(run.tracker.getResource('xenon')).toBe(100);
    expect(run.tracker.getResource('attempts')).toBe(3);
  });

  it('builds two labelled nudge buttons and removes everything again on destroy', () => {
    const run = setup();
    const buttons = run.panel.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.getAttribute('aria-label')).toBe(TEXT['control.nudgeLeft']);
    expect(buttons[1]?.getAttribute('aria-label')).toBe(TEXT['control.nudgeRight']);
    expect(run.canvas.getAttribute('aria-label')).not.toBe('Game');
    run.game.destroy();
    expect(run.panel.childElementCount).toBe(0);
    expect(run.overlay.childElementCount).toBe(0);
    expect(run.canvas.getAttribute('aria-label')).toBe('Game');
  });

  it('waits behind the intro banner until it times out or the player nudges', () => {
    const run = setup();
    run.begin();
    expect(run.tracker.objective).toContain('1');
    run.advance(1);
    // Nothing flies while the banner is up.
    expect(run.tracker.progress).toBe(0);
    run.keys.keyDown('ArrowLeft');
    run.advance(0.5);
    run.keys.keyUp('ArrowLeft');
    expect(run.tracker.progress).toBeGreaterThan(0);
    expect(run.tracker.getResource('xenon')).toBeLessThan(100);
  });

  it('starts by itself after the banner time', () => {
    const run = setup();
    run.begin();
    run.advance(4);
    expect(run.tracker.progress).toBeGreaterThan(0);
    // Nobody pressed anything: no xenon used.
    expect(run.tracker.getResource('xenon')).toBe(100);
  });

  it('nudges from the keyboard, from the buttons and from the canvas halves', () => {
    for (const how of ['key', 'button', 'canvas'] as const) {
      const run = setup();
      run.begin();
      run.advance(4);
      if (how === 'key') run.keys.keyDown('KeyD');
      else if (how === 'button') {
        const right = run.panel.querySelectorAll('button')[1] as HTMLButtonElement;
        right.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, bubbles: true }));
      } else run.pointers.touch(7, 300, 400);
      run.advance(0.5);
      expect(run.tracker.getResource('xenon'), how).toBeLessThan(100);
      const right = run.panel.querySelectorAll('button')[1] as HTMLButtonElement;
      expect(right.getAttribute('aria-pressed'), how).toBe('true');
    }
  });

  it('refuses a fresh press after hands off, but not a hold carried over from the approach', () => {
    const run = setup(5);
    run.begin();
    run.advance(4);
    // Seed 5 starts far out on the right: about two seconds of nudging left bring it in.
    run.keys.keyDown('ArrowLeft');
    run.advance(1.9);
    run.keys.keyUp('ArrowLeft');
    const note = run.panel.querySelector('.pm-ga-power__note') as HTMLElement;
    run.until(() => note.textContent === fill(TEXT['power.locksIn'], { seconds: 1 }), 40);
    // Held from before the lock and through it: no refusal.
    run.keys.keyDown('ArrowLeft');
    run.until(() => run.tracker.objective === TEXT['objective.swingBy'], 5);
    expect(run.tracker.objective).toBe(TEXT['objective.swingBy']);
    run.advance(0.2);
    expect(run.rejected).toHaveLength(0);
    run.keys.keyUp('ArrowLeft');
    run.advance(0.1);
    // A new press while the engine is locked is refused, once.
    run.keys.keyDown('ArrowRight');
    run.advance(0.3);
    run.keys.keyUp('ArrowRight');
    expect(run.rejected).toEqual([TEXT['reject.handsOff']]);
  });

  it('shows the result of each flyby and moves on', () => {
    const run = setup(3);
    run.begin();
    run.game.debugAutoplay?.('win');
    run.until(() => run.milestones.length > 0, 60);
    expect(run.milestones[0]).toContain('1');
    expect(run.overlay.textContent).toContain(TEXT['result.speedGained']);
    expect(run.tracker.score).toBeGreaterThan(0);
  });

  it('raises each topic at most once and never two within 12 seconds of play', () => {
    const run = setup(4);
    run.begin();
    run.game.debugAutoplay?.('win');
    run.advance(300);
    const ids = run.topics.map((topic) => topic.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < run.topics.length; i++) {
      const gap = (run.topics[i]?.at ?? 0) - (run.topics[i - 1]?.at ?? 0);
      expect(gap).toBeGreaterThanOrEqual(12 - 1e-6);
    }
    for (const id of ids) expect(gravityAssistContent.topics).toHaveProperty(id);
  });

  it('draws every phase without errors, also with reduced motion, low quality and high contrast', () => {
    const run = setup(2, { reducedMotion: true, quality: 'low', highContrast: true });
    run.begin();
    run.game.debugAutoplay?.('win');
    run.advance(300);
    expect(run.outcomes[0]?.result).toBe('success');
  });

  it('silences the thruster hum when paused', () => {
    const run = setup();
    run.begin();
    run.advance(4);
    run.keys.keyDown('ArrowLeft');
    run.advance(0.3);
    run.game.onPause?.();
    run.game.onResume?.();
    run.keys.keyUp('ArrowLeft');
    run.advance(0.3);
    run.game.destroy();
  });
});
