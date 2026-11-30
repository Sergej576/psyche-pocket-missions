/**
 * PLACEHOLDER GAME: a tiny but complete mini-game.
 *
 * It stands in for a real game until that game is finished, and it stays in the
 * project as a worked example of the mini-game contract (MiniGameModule, MiniGame
 * and GameContext in api.ts). The whole game: tap the circle five times before
 * the time runs out.
 *
 * What to copy from it when you write a real game:
 *   create()   declare the HUD meters, build the controls, listen to input.
 *              Start nothing here: no sounds, no timers.
 *   start()    play begins: choose the music, say what the objective is.
 *   update()   the rules, in fixed steps. Uses only numbers that belong to the
 *              session and context.rng, so the same seed and the same input always
 *              give the same game (SNFR-08).
 *   render()   draws the current state and changes nothing.
 *   destroy()  takes back everything create() set up.
 *
 * What NOT to copy: a real game keeps its rules in src/games/<id>/logic/, takes
 * every word from its content file and builds its buttons with the UI kit. This
 * file lives in the logic layer, which may not import the presentation layer, so
 * it does those few things by hand.
 */

import type { GameId } from '@/content/model';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { PointerSample, Unsubscribe, Viewport } from '@/engine/api';
import { TAU } from '@/engine/math';
import type {
  ActionEvent,
  GameContext,
  Illustration,
  MiniGame,
  MiniGameModule,
  RenderFrame,
} from './api';

/**
 * PLACEHOLDER TEXT. A real game has no text in its code: it imports its strings
 * from src/content/games/<id>.ts, where the sponsor can review them.
 */
const TEXT = {
  timeLabel: 'Time',
  tapsLabel: 'Taps left',
  secondsUnit: 's',
  objective: 'Tap the circle five times',
  milestone: 'More than halfway there',
  miss: 'Tap inside the circle',
  widen: 'Hold to widen',
  statTaps: 'Taps',
  statTimeLeft: 'Time left',
} as const;

// The rules, as named numbers.
const TAPS_TO_WIN = 5;
const MILESTONE_TAPS = 3;
const TIME_LIMIT_SECONDS = 30;
/** With the "relaxed pace" setting the clock runs at this fraction of its speed. */
const RELAXED_CLOCK_RATE = 0.6;
const POINTS_PER_TAP = 300;
const POINTS_PER_SECOND_LEFT = 60;
/** Radius of the circle in CSS px: its 88 px width is well above the 48 px minimum target. */
const TARGET_RADIUS = 44;
/** How much larger the circle is while the "widen" control is held. */
const WIDE_FACTOR = 1.4;
/** The circle stays this far (as a fraction of the play area) away from the edges. */
const EDGE_MARGIN = 0.2;
/** The test bot taps once per this many update steps (24 steps are 0.4 seconds). */
const BOT_TAP_STEPS = 24;
/** A core topic that exists in the catalogue whichever game this placeholder stands in for. */
const TOPIC_ID = 'core.mission';
/** Seconds the ring around the circle takes to fade after a tap (cosmetic). */
const RING_SECONDS = 0.4;
const STAR_COUNT = 40;

/** The keys that press a focused button. */
function isPressKey(event: KeyboardEvent): boolean {
  return event.key === ' ' || event.key === 'Enter';
}

/** Draws the circle that the game is about. Shared by the game and its briefing pictures. */
function drawTarget(g: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  g.beginPath();
  g.arc(x, y, radius, 0, TAU);
  g.fillStyle = WORLD_COLORS.psycheMid;
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = UI_COLORS.highlight;
  g.stroke();
}

/**
 * Briefing pictures, by the `art` key of the how-to steps in the game's content.
 * Each one is a small loop that explains one step without words.
 */
const ILLUSTRATIONS: Readonly<Record<string, Illustration>> = {
  // Tap the circle: a ring spreads out from it once per second.
  'step-1': (g, width, height, time) => {
    const radius = Math.min(width, height) * 0.2;
    drawTarget(g, width / 2, height / 2, radius);
    const spread = time % 1;
    g.beginPath();
    g.arc(width / 2, height / 2, radius * (1 + spread), 0, TAU);
    g.globalAlpha = 1 - spread;
    g.strokeStyle = UI_COLORS.text1;
    g.stroke();
    g.globalAlpha = 1;
  },
  // Hold to widen: the circle grows and shrinks.
  'step-2': (g, width, height, time) => {
    const wide = time % 2 < 1 ? WIDE_FACTOR : 1;
    drawTarget(g, width / 2, height / 2, Math.min(width, height) * 0.2 * wide);
  },
  // Watch the time: an arc around the circle runs down.
  'step-3': (g, width, height, time) => {
    const radius = Math.min(width, height) * 0.2;
    drawTarget(g, width / 2, height / 2, radius);
    g.beginPath();
    g.arc(width / 2, height / 2, radius * 1.4, -TAU / 4, -TAU / 4 + TAU * (1 - (time % 4) / 4));
    g.strokeStyle = UI_COLORS.warn;
    g.stroke();
  },
};

class PlaceholderGame implements MiniGame {
  private readonly context: GameContext;
  private view: Viewport;
  /** The background gradient. Made in resize() and reused: render() creates no objects. */
  private sky: CanvasGradient | null = null;
  private readonly button: HTMLButtonElement;
  /** "Stop listening" functions for everything connected in the constructor. */
  private readonly disconnectors: Unsubscribe[];
  /** Cosmetic background: positions as fractions of the canvas, so they survive a resize. */
  private readonly stars: readonly { x: number; y: number; size: number }[];

  // The state of the rules. Everything else can be worked out from these numbers.
  private taps = 0;
  private timeLeft = TIME_LIMIT_SECONDS;
  /** Where the circle is inside the play area, as fractions (0..1) of its width and height. */
  private targetU = 0.5;
  private targetV = 0.5;
  private bot: 'win' | 'lose' | null = null;
  private botSteps = 0;

  /** Seconds of game time since the last tap on the circle, for the fading ring. */
  private ringAge = RING_SECONDS;

  constructor(context: GameContext) {
    this.context = context;
    this.view = context.view;
    const { session, input, fxRng } = context;

    // 1. The HUD meters. "time" ends the session by itself when it reaches zero;
    //    "attempts" shows how many taps are still to go, as pips.
    session.defineResources([
      {
        id: 'time',
        label: TEXT.timeLabel,
        icon: 'time',
        max: TIME_LIMIT_SECONDS,
        initial: TIME_LIMIT_SECONDS,
        unit: TEXT.secondsUnit,
        warnBelow: 0.4,
        criticalBelow: 0.2,
        failWhenEmpty: 'default',
      },
      {
        id: 'attempts',
        label: TEXT.tapsLabel,
        icon: 'attempts',
        max: TAPS_TO_WIN,
        initial: TAPS_TO_WIN,
        display: 'pips',
      },
    ]);

    // 2. Cosmetic randomness comes from fxRng and never from the gameplay rng.
    this.stars = Array.from({ length: STAR_COUNT }, () => ({
      x: fxRng.next(),
      y: fxRng.next(),
      size: fxRng.range(0.6, 1.6),
    }));

    // 3. A control in the bottom panel. It only tells the input handler "pressed"
    //    and "released"; the game reads the action with input.isHeld('widen').
    //    (A real game: button() and bindHold() from '@/ui/kit'.)
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'pm-button pm-button--secondary pm-button--md';
    this.button.textContent = TEXT.widen;
    const press = (): void => input.press('widen');
    const release = (): void => input.release('widen');
    this.button.addEventListener('pointerdown', press);
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) {
      this.button.addEventListener(type, release);
    }
    this.button.addEventListener('keydown', (event) => {
      if (isPressKey(event) && !event.repeat) press();
    });
    this.button.addEventListener('keyup', (event) => {
      if (isPressKey(event)) release();
    });
    context.panel.appendChild(this.button);

    // 4. Input. The keys make the game playable without a pointer.
    input.bindKeys({ tap: ['KeyT'], widen: ['KeyW'] });
    this.disconnectors = [
      input.pointerDown.connect(this.onPointerDown),
      input.onAction('tap', this.onTapAction),
    ];
  }

  start(): void {
    const { audio, session } = this.context;
    audio.setMusic('drift');
    session.setObjective(TEXT.objective);
  }

  update(dt: number): void {
    const { session, settings } = this.context;
    this.ringAge += dt;
    // update() keeps being called during the outro, when the rules stand still.
    if (session.ended) return;

    this.timeLeft -= dt * (settings.relaxedPace ? RELAXED_CLOCK_RATE : 1);
    // At zero the tracker fails the session with the meter's failWhenEmpty reason.
    session.setResource('time', this.timeLeft);

    if (this.bot === 'win') {
      // Counted in whole steps: adding up fractions of a second would drift.
      this.botSteps += 1;
      if (this.botSteps >= BOT_TAP_STEPS) {
        this.botSteps = 0;
        this.hit();
      }
    }
  }

  render(frame: RenderFrame): void {
    const { g, settings } = this.context;
    const { width, height } = this.view;

    // Backgrounds cover the whole canvas, also the parts under the HUD and the panel.
    g.fillStyle = this.sky ?? UI_COLORS.space1;
    g.fillRect(0, 0, width, height);
    g.fillStyle = WORLD_COLORS.starCool;
    for (const star of this.stars) {
      // frame.time drives animation that is only for the eye, such as this twinkle.
      // It is left out when the player asked for less motion.
      g.globalAlpha = settings.reducedMotion ? 0.8 : 0.7 + 0.3 * Math.sin(frame.time + star.x * 40);
      g.fillRect(star.x * width, star.y * height, star.size, star.size);
    }
    g.globalAlpha = 1;

    // Everything the player must see or touch stays inside view.safe.
    const radius = this.targetRadius();
    drawTarget(g, this.targetX(), this.targetY(), radius);
    if (settings.highContrast) {
      g.lineWidth = 2;
      g.strokeStyle = UI_COLORS.text1;
      g.beginPath();
      g.arc(this.targetX(), this.targetY(), radius + 5, 0, TAU);
      g.stroke();
    }

    // Feedback for a tap: a ring that spreads and fades.
    if (this.ringAge < RING_SECONDS && !settings.reducedMotion) {
      const spread = this.ringAge / RING_SECONDS;
      g.globalAlpha = 1 - spread;
      g.lineWidth = 3;
      g.strokeStyle = UI_COLORS.good;
      g.beginPath();
      g.arc(this.targetX(), this.targetY(), radius * (1 + spread), 0, TAU);
      g.stroke();
      g.globalAlpha = 1;
    }
  }

  resize(view: Viewport): void {
    this.view = view;
    // Whatever depends on the size is prepared here, once, and not in every frame.
    this.sky = this.context.g.createLinearGradient(0, 0, 0, view.height);
    this.sky.addColorStop(0, UI_COLORS.space1);
    this.sky.addColorStop(1, UI_COLORS.space2);
  }

  debugAutoplay(policy: 'win' | 'lose'): void {
    // 'lose' needs no bot at all: nobody taps, and the clock does the rest.
    this.bot = policy;
    this.botSteps = 0;
  }

  destroy(): void {
    for (const disconnect of this.disconnectors) disconnect();
    this.disconnectors.length = 0;
    // Its listeners go with it: nothing else holds on to the button.
    this.button.remove();
  }

  private readonly onPointerDown = (sample: PointerSample): void => {
    if (this.bot !== null) return;
    const dx = sample.x - this.targetX();
    const dy = sample.y - this.targetY();
    const radius = this.targetRadius();
    if (dx * dx + dy * dy <= radius * radius) {
      this.hit();
    } else {
      // An action that is not possible: standard feedback, and nothing changes (SNFR-09).
      this.context.session.reject(TEXT.miss);
    }
  };

  private readonly onTapAction = (event: ActionEvent): void => {
    // Keys send 'press' and then 'release'; one tap per key press.
    if (event.phase !== 'release' && this.bot === null) this.hit();
  };

  /** One successful tap, whoever made it: the pointer, the keyboard or the test bot. */
  private hit(): void {
    const { session, rng, audio, haptics } = this.context;
    if (session.ended) return;
    this.taps += 1;
    this.ringAge = 0;
    audio.sfx('game.collect');
    haptics.pulse('tap');

    session.setProgress(this.taps / TAPS_TO_WIN);
    session.setResource('attempts', TAPS_TO_WIN - this.taps);
    session.setScore(this.taps * POINTS_PER_TAP);
    if (this.taps === 1) session.psycheEvent(TOPIC_ID);
    if (this.taps === MILESTONE_TAPS) session.milestone(TEXT.milestone);

    if (this.taps === TAPS_TO_WIN) {
      // Rounded, not cut off: after many small steps 28 seconds may be stored as 27.999999.
      const secondsLeft = Math.round(this.timeLeft);
      session.complete({
        score: this.taps * POINTS_PER_TAP + secondsLeft * POINTS_PER_SECOND_LEFT,
        stats: [
          { label: TEXT.statTaps, value: String(this.taps) },
          { label: TEXT.statTimeLeft, value: `${secondsLeft} ${TEXT.secondsUnit}` },
        ],
      });
      return;
    }
    // Where the circle goes next is part of the rules, so it comes from context.rng.
    this.targetU = rng.range(EDGE_MARGIN, 1 - EDGE_MARGIN);
    this.targetV = rng.range(EDGE_MARGIN, 1 - EDGE_MARGIN);
  }

  private targetX(): number {
    return this.view.safe.x + this.view.safe.width * this.targetU;
  }

  private targetY(): number {
    return this.view.safe.y + this.view.safe.height * this.targetV;
  }

  private targetRadius(): number {
    return TARGET_RADIUS * (this.context.input.isHeld('widen') ? WIDE_FACTOR : 1);
  }
}

/**
 * Creates a stand-in module for one of the four games:
 *
 *     // src/games/laser-link/index.ts
 *     export default createPlaceholderModule('laser-link');
 */
export function createPlaceholderModule(id: GameId): MiniGameModule {
  return {
    id,
    create: (context) => new PlaceholderGame(context),
    illustrations: ILLUSTRATIONS,
  };
}
