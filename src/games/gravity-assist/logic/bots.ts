/**
 * GRAVITY ASSIST: scripted players.
 *
 * The bots play the real rules through the same Input a person produces, so that
 * automated tests can show the game is winnable (expert), fair to a beginner
 * (casual), not winnable by ignoring its lesson (careless) and not winnable by
 * doing nothing (idle). See balance.test.ts for the measured results.
 *
 * FAIR PLAY. A bot may only use what a player can see on the screen: the
 * navigation estimate (`state.estimate`), the xenon gauge, the distance to Mars,
 * the speed, the clock and the stage's published numbers (target, atmosphere
 * limit, which way Mars travels). It must never read the true path: the
 * spacecraft's velocity, `ship.toGoKm` (which follows from it), the stage's
 * hidden `navBias` or its true `startAimKm`. bots.test.ts enforces this.
 */

import type { Rng } from '@/engine/api';
import { FIXED_DT } from '@/engine/api';
import { createRng } from '@/engine/rng';
import { CONFIG } from './config';
import { createInput, type Input, type State, thrustHoursForAimShift } from './sim';

/** The four scripted players. */
export type BotPolicy = 'expert' | 'casual' | 'careless' | 'idle';

/** All policies, for loops in tests and tools. */
export const BOT_POLICIES: readonly BotPolicy[] = ['expert', 'casual', 'careless', 'idle'];

/** What a bot is allowed to look at: the game state (and of that, only the visible parts). */
export interface BotView {
  readonly state: Readonly<State>;
}

/**
 * A scripted player: called once before every step, returns the buttons it holds.
 * The returned object is reused between calls.
 */
export type Bot = (sim: BotView) => Input;

/**
 * How the bots behave. Gameplay values: they describe pretend players, not the
 * mission. Times are play seconds, distances km of aim offset.
 */
export const BOT_TUNING = {
  expert: {
    /** Keeps the whole uncertainty ribbon at least this far outside the atmosphere limit. */
    clearanceKm: 300,
    /** Ignores aim errors smaller than this... */
    minDeadBandKm: 120,
    /** ...or smaller than this share of the current uncertainty (chasing noise wastes xenon). */
    deadBandPerUncertainty: 0.35,
  },
  casual: {
    /** Reads the screen for this long before touching anything ("reacts about a second late"). */
    reactionSeconds: [1.0, 1.6],
    /** Lets go of the button this long after the forecast reached the target: the overshoot. */
    releaseLagSeconds: [0.15, 0.45],
    /** Pause before it looks at the forecast again after a burn. */
    restSeconds: [0.6, 1.0],
    /** Content as soon as the forecast shows this many stars: then it stops trimming for good. */
    satisfiedStars: 2,
    /** Chance that its first push of an approach goes the wrong way ("small mistakes")... */
    wrongWayChance: 0.12,
    /** ...for this long before it notices. */
    wrongWaySeconds: [0.25, 0.45],
  },
  careless: {
    /** Believes closer is always better: dives until the forecast is below this altitude (km). */
    diveAltitudeKm: 400,
  },
} as const;

const ACCEL = CONFIG.thrust.accelKmS2;

/** Clears both buttons. */
function release(input: Input): void {
  input.thrustLeft = false;
  input.thrustRight = false;
}

/**
 * Presses the button that moves the aim offset up (+1: farther behind Mars) or
 * down (-1: towards Mars and on to the front side). "Behind Mars" is the side the
 * planet is moving away from, so which button that is depends on `marsSide`.
 */
function push(input: Input, state: Readonly<State>, aimDirection: number): void {
  if (-state.stage.marsSide * aimDirection > 0) input.thrustRight = true;
  else input.thrustLeft = true;
}

/**
 * How far the forecast moves per play second of thrust, judged from the distance
 * to Mars the way a player would ("the farther out, the more a nudge does").
 */
function aimRate(state: Readonly<State>): number {
  return ((ACCEL * state.ship.distanceKm) / state.stage.vInfKmS) * state.approachTimeScale;
}

/** A number that changes whenever a new approach begins. */
function approachKey(state: Readonly<State>): number {
  return state.stage.number * 1000 + state.stage.attempt;
}

/**
 * EXPERT: plays close to the best possible way.
 *
 * Works out from the forecast how far the aim must move and starts the engine at
 * once (early nudges are cheap). While the estimate is still fuzzy it keeps the
 * whole uncertainty ribbon outside the atmosphere and ignores errors smaller than
 * the fuzz; as the estimate sharpens it trims, but only when the xenon allows.
 */
function createExpert(): Bot {
  const tuning = BOT_TUNING.expert;
  const input = createInput();
  /** 1 while raising the aim, -1 while lowering it, 0 with the engine off. */
  let burn = 0;

  return (sim) => {
    const state = sim.state;
    release(input);
    if (state.phase !== 'approach') {
      burn = 0;
      return input;
    }
    const stage = state.stage;
    const estimate = state.estimate;
    const uncertainty = estimate.halfWidthKm;
    // Never let the ribbon touch the atmosphere: the truth may be anywhere inside it.
    const safest = stage.atmosphereAimKm + tuning.clearanceKm + uncertainty;
    const goal = Math.max(stage.targetAimKm, safest);
    const error = goal - estimate.aimKm;

    if (burn !== 0) {
      // Let go when one more step would carry the forecast past the goal.
      const perStep = aimRate(state) * FIXED_DT;
      if (error * burn <= perStep * 0.5 || state.xenon <= 0) burn = 0;
    }
    if (burn === 0 && state.xenon > 0) {
      const deadBand = Math.max(tuning.minDeadBandKm, tuning.deadBandPerUncertainty * uncertainty);
      if (Math.abs(error) > deadBand) {
        const cost = thrustHoursForAimShift(
          error,
          state.ship.distanceKm,
          state.ship.speedKmS,
          stage.vInfKmS,
        );
        // A trim must be affordable; a failing forecast is worth every drop.
        if (cost <= state.xenon || estimate.stars === 0) burn = error > 0 ? 1 : -1;
      }
    }
    if (burn !== 0) push(input, state, burn);
    return input;
  };
}

/**
 * CASUAL: a plausible first-time player.
 *
 * Needs a second to read the screen, steers for the target, lets go of the button
 * a little late (so it overshoots and has to come back) and now and then starts
 * by pushing the wrong way. As soon as the forecast shows two stars it is content
 * and does not touch the controls again in that approach, although the estimate
 * keeps sharpening and may yet turn bad.
 */
function createCasual(rng: Rng): Bot {
  const tuning = BOT_TUNING.casual;
  const input = createInput();
  let key = -1;
  /** Play time at which it next looks at the forecast. */
  let lookAt = 0;
  /** Direction of the burn in progress (1 raise the aim, -1 lower it), 0 = engine off. */
  let burn = 0;
  /** Play time at which it lets go, or -1 while the forecast has not reached the target. */
  let releaseAt = -1;
  /** True once it has pushed a button in this approach. */
  let started = false;
  /** True once it has stopped looking for good. */
  let finished = false;

  return (sim) => {
    const state = sim.state;
    release(input);
    if (state.phase !== 'approach') {
      burn = 0;
      return input;
    }
    const stage = state.stage;
    if (approachKey(state) !== key) {
      key = approachKey(state);
      lookAt = state.time + rng.range(tuning.reactionSeconds[0], tuning.reactionSeconds[1]);
      burn = 0;
      started = false;
      finished = false;
    }
    const estimate = state.estimate;
    const error = stage.targetAimKm - estimate.aimKm;

    if (burn !== 0) {
      if (releaseAt < 0 && error * burn <= 0) {
        releaseAt =
          state.time + rng.range(tuning.releaseLagSeconds[0], tuning.releaseLagSeconds[1]);
      }
      if ((releaseAt >= 0 && state.time >= releaseAt) || state.xenon <= 0) {
        burn = 0;
        lookAt = state.time + rng.range(tuning.restSeconds[0], tuning.restSeconds[1]);
      } else {
        push(input, state, burn);
      }
      return input;
    }

    if (finished || state.time < lookAt) return input;
    if (estimate.stars >= tuning.satisfiedStars || state.xenon <= 0) {
      // "Looks fine": from here on it only watches ("stops trimming too early").
      finished = true;
      return input;
    }

    burn = error > 0 ? 1 : -1;
    releaseAt = -1;
    if (!started && rng.chance(tuning.wrongWayChance)) {
      // Mixed up the buttons: pushes the wrong way until it sees the forecast get worse.
      burn = -burn;
      releaseAt = state.time + rng.range(tuning.wrongWaySeconds[0], tuning.wrongWaySeconds[1]);
    }
    started = true;
    push(input, state, burn);
    return input;
  };
}

/**
 * CARELESS: ignores the lesson of the game.
 *
 * Thinks "closer to Mars means a bigger pull, so a bigger boost" and dives for the
 * lowest pass, at once and on whichever side it happens to be. It never crosses
 * to the trailing side, so it cannot get past the "wrong side" flyby, and where it
 * starts on the right side it bends the path too far or burns up.
 */
function createCareless(): Bot {
  const input = createInput();
  return (sim) => {
    const state = sim.state;
    release(input);
    if (state.phase !== 'approach' || state.xenon <= 0) return input;
    const estimate = state.estimate;
    if (estimate.altitudeKm > BOT_TUNING.careless.diveAltitudeKm) {
      // Towards Mars: shrink the aim offset, whatever its sign.
      push(input, state, estimate.aimKm > 0 ? -1 : 1);
    }
    return input;
  };
}

/** IDLE: never touches anything. Every flyby starts off target, so it must lose. */
function createIdle(): Bot {
  const input = createInput();
  return () => input;
}

/**
 * Creates a scripted player.
 *
 * @param policy Which player (see BotPolicy).
 * @param seed   Seed of the bot's own randomness (reaction times, mistakes). It
 *               never touches the game's random stream, so a bot cannot change
 *               what the session looks like.
 */
export function createBot(policy: BotPolicy, seed: number): Bot {
  switch (policy) {
    case 'expert':
      return createExpert();
    case 'casual':
      return createCasual(createRng(seed).fork('gravity-assist/bot/casual'));
    case 'careless':
      return createCareless();
    case 'idle':
      return createIdle();
  }
}
