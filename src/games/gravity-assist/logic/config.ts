/**
 * GRAVITY ASSIST: every tunable number of the game, in one place.
 *
 * How to read the comments:
 *   "fact: <id>"      a real-world figure taken from the verified fact sheets
 *                     (facts-mission-asteroid.json / facts-spacecraft.json).
 *   "brief value"     a real-world reference value that came with the game brief
 *                     and is NOT in the fact sheets. Check it before quoting it.
 *   "derived"         calculated here from facts and brief values (the comment
 *                     says how).
 *   "gameplay value"  invented to make the game play well. Never show one of
 *                     these to the player as if it were a real mission number.
 *
 * Units: km, km/s, play seconds (what the player experiences) and simulated
 * seconds (what the spacecraft experiences; see timeScale). Xenon is counted in
 * hours of thrust it can still feed, not in kilograms: the game's engine is far
 * stronger than the real one, so real kilograms would be a made-up number.
 *
 * After changing anything here, run the tests of this folder: balance.test.ts
 * prints how the four test players fare and fails if the game got too easy, too
 * hard or too long.
 */

/**
 * Incoming speed of the real flyby relative to Mars, km/s. Derived: the planned
 * 19,848 km/h at 4,500 km altitude (fact: mars-flyby-happened) corresponds to
 * 4.42 km/s far from Mars (energy equation with the brief's GM and radius).
 */
const FLIGHT_DAY_V_INF_KM_S = 4.42;

/**
 * Angle between Mars's travel direction and the incoming path of the real flyby,
 * in degrees. Gameplay value, tuned so that the real altitude gives the real
 * +1,000 mph in this flat 2D model (the brief suggested about 26 degrees; 28.5
 * gives +1,004 mph). The real flyby also tilted the orbit by about 1 degree,
 * which a 2D model cannot show.
 */
const FLIGHT_DAY_ALPHA_DEG = 28.5;

/** Closest approach of the real flyby above the surface, km. fact: mars-flyby-happened */
const FLIGHT_DAY_ALTITUDE_KM = 4609;

/** The five flybys, in the order they are played. */
export type StageId = 'first-pass' | 'wrong-side' | 'fuzzy-fix' | 'thin-reserves' | 'flight-day';

/** A value drawn afresh for every attempt: uniform between the two numbers. */
export type Range = readonly [min: number, max: number];

/** How one of the five flybys is set up. All ranges are drawn from the session seed. */
export interface StageConfig {
  readonly id: StageId;
  /**
   * Speed of the spacecraft relative to Mars long before the flyby, in km/s (the
   * "hyperbolic excess speed"). Faster means Mars bends the path less.
   */
  readonly vInfKmS: Range;
  /**
   * Angle in degrees between Mars's direction of travel around the Sun and the
   * spacecraft's incoming direction. It decides how big the best boost is and at
   * which altitude it is found: the path should be bent by exactly this angle.
   */
  readonly alphaDeg: Range;
  /** Distance from Mars's centre at which the approach starts, in km. */
  readonly startDistanceKm: Range;
  /**
   * Where the spacecraft is aimed at the start, as a multiple of the stage's best
   * aim distance: 1 is the perfect aim point, bigger is too far out, between about
   * -0.6 and 0.6 hits the planet, negative passes IN FRONT of Mars. One of the
   * listed ranges is picked at random, then a value inside it.
   */
  readonly startAim: readonly Range[];
  /**
   * Xenon allowance as a multiple of what the whole correction (from the starting
   * aim to the target, plus the error the first estimate may have) costs when the
   * engine is started at once. 3 means "an immediate correction uses a third".
   */
  readonly allowanceFactor: Range;
  /** How far off the first navigation estimate may be, in km of aim distance (plus or minus). */
  readonly navHalfWidthKm: Range;
  /**
   * Altitude in km that the HUD presents as the target, or null to use the
   * altitude with the best boost.
   */
  readonly targetAltitudeKm: number | null;
}

export const CONFIG = {
  mars: {
    /** Radius of Mars in km. Brief value (not in the fact sheets). */
    radiusKm: 3390,
    /** Mars's gravitational parameter GM in km^3/s^2. Brief value (not in the fact sheets). */
    gmKm3S2: 42_828,
    /** Speed of Mars around the Sun in km/s. Brief value (not in the fact sheets). */
    orbitalSpeedKmS: 24.1,
    /** Flying lower than this altitude (km) counts as entering the atmosphere. Gameplay value. */
    atmosphereAltitudeKm: 150,
  },

  /**
   * "Hands off" distance in Mars radii: closer than this, thrust is refused.
   * Gameplay value. The idea is real: so close to the planet a gentle engine can
   * no longer move the flyby point.
   */
  handsOffRadii: 6,

  /** The flyby is judged when the spacecraft has left to this distance, in Mars radii. Gameplay value. */
  exitRadii: 12,

  /**
   * Time compression: simulated seconds that pass in one play second. Gameplay
   * values. At 1,800 one play second is half an hour of flight, so the last
   * 200,000 km before Mars (about 12 hours) take roughly 24 play seconds.
   */
  timeScale: {
    /** While the player can still steer. */
    approach: 1800,
    /** After "hands off": faster, so the swing around Mars takes about 5 play seconds. */
    swingBy: 2500,
  },

  /**
   * Each step is cut into this many equal sub-steps of the leapfrog integrator.
   * More sub-steps near Mars, where the path curves quickly. Gameplay values
   * (accuracy is checked in physics.test.ts).
   */
  subSteps: { approach: 2, swingBy: 8 },

  thrust: {
    /**
     * Sideways acceleration of the engine in km/s^2. Gameplay value: about 2,200
     * times the real push (the two figures below give 0.25 N / 2,747 kg), so that
     * a correction which would take the real spacecraft days of thrusting fits
     * into a few play seconds. With this value the forecast moves by about
     * 16,000 km per play second at the start of an approach and by a quarter of
     * that after three quarters of the way.
     */
    accelKmS2: 2.0e-4,
    /** Real maximum thrust in newtons, for comparison texts. fact: thrust-magnitude-aa-battery */
    realThrustNewtons: 0.25,
    /** Real spacecraft mass at launch in kg, for comparison texts. fact: launch-mass */
    realLaunchMassKg: 2747,
  },

  xenon: {
    /** The "xenon low" warning fires when this fraction of the allowance is left. Gameplay value. */
    lowFraction: 0.25,
  },

  nav: {
    /**
     * Shape of the shrinking uncertainty: 1 = in proportion to the distance still
     * to fly (an aiming error grows with distance, so this is the natural law).
     * Gameplay value. Keep it at 1: any other value needs a power function, whose
     * last digit differs between browsers, and the rules must not depend on that.
     */
    shrinkExponent: 1,
  },

  /** Failed flybys allowed before the session is lost. Gameplay value. */
  attempts: 3,

  /**
   * Share of the stage's best possible boost needed for each star rating; below
   * the one-star share the flyby fails. Gameplay values (fixed by the game brief).
   */
  stars: { three: 0.9, two: 0.7, one: 0.4 },

  /** Points. Gameplay values (fixed by the game brief). */
  score: {
    /** For each star of a passed stage. */
    perStar: 200,
    /** Up to this much for boost quality inside the star band. */
    quality: 150,
    /** Up to this much for xenon left over (in proportion to the allowance). */
    xenon: 100,
    /** For every attempt still unused when the last flyby is passed. */
    perUnusedAttempt: 150,
  },

  /**
   * Score needed for each medal (only awarded on success). Gameplay values, set
   * from 300 simulated sessions per bot (balance.test.ts): of the casual bot's
   * wins about 85 % reach bronze, 40 % silver and 15 % gold; the expert bot always
   * reaches gold. The highest possible score is 4,700.
   */
  medals: { bronze: 3000, silver: 3300, gold: 3500 },

  /** Play seconds the stage result stays up before the next approach starts. Gameplay value. */
  resultSeconds: 2.5,

  /**
   * Safety net: a flyby that is still running after this many play seconds is
   * judged on the spot from its predicted path. Never reached in normal play; it
   * exists so that the rules, not luck, guarantee that a session ends
   * (7 flybys at most, each shorter than maxStageSeconds + resultSeconds).
   * Gameplay value.
   */
  maxStageSeconds: 39.5,

  /** Play seconds before "hands off" at which the warning event fires. Gameplay value. */
  handsOffWarningSeconds: 3,

  /** What the "relaxed pace" setting changes. Gameplay values. */
  relaxed: {
    /** The approach is played this many times slower (about 30 % more time to react). */
    timeStretch: 1.3,
    /** Xenon allowances are multiplied by this. */
    xenonBonus: 1.2,
    /** The navigation uncertainty is multiplied by this. */
    navFactor: 0.8,
  },

  /** Real numbers of the flyby of May 15, 2026. */
  flightDay: {
    /** Closest approach above the surface in km. fact: mars-flyby-happened */
    altitudeKm: FLIGHT_DAY_ALTITUDE_KM,
    /** The same in miles, as NASA published it. fact: mars-flyby-happened */
    altitudeMiles: 2864,
    /** Speed gained, in mph. fact: mars-flyby-effect */
    boostMph: 1000,
    /** Planned speed at closest approach in km/h (12,333 mph). fact: mars-flyby-happened */
    plannedSpeedKmh: 19_848,
    /** Planned closest-approach altitude in km that belongs to that speed. fact: mars-flyby-happened */
    plannedAltitudeKm: 4500,
    /** Incoming speed relative to Mars in km/s. Derived (see FLIGHT_DAY_V_INF_KM_S above). */
    vInfKmS: FLIGHT_DAY_V_INF_KM_S,
    /** Angle of the encounter in degrees. Gameplay value (see FLIGHT_DAY_ALPHA_DEG above). */
    alphaDeg: FLIGHT_DAY_ALPHA_DEG,
  },

  /**
   * The five flybys. Stages 1 to 4 are simulator rehearsals with invented
   * numbers (gameplay values); stage 5 uses the real speed and altitude.
   *
   * Every stage must start off target (a test checks it), so that doing nothing
   * can never pass a flyby. Three kinds of start are used, as multiples of the
   * best aim distance: far too wide (about 5), in front of Mars (negative) and
   * on a collision course (about 0.5).
   */
  stages: [
    {
      // 1. FIRST PASS. Behind Mars already, but far too wide: the boost would be a third
      //    of the best. Lots of xenon and a sharp estimate: a stage to learn the controls.
      id: 'first-pass',
      vInfKmS: [4.25, 4.5],
      alphaDeg: [27, 29],
      startDistanceKm: [196_000, 204_000],
      startAim: [[4.9, 5.5]],
      allowanceFactor: [3.8, 4.2],
      navHalfWidthKm: [300, 500],
      targetAltitudeKm: null,
    },
    {
      // 2. WRONG SIDE. Aimed in front of Mars: the predicted boost is negative. The
      //    player has to cross over to the trailing side. The standard allowance: an
      //    immediate correction costs about a third of it.
      id: 'wrong-side',
      vInfKmS: [4.25, 4.6],
      alphaDeg: [27, 30],
      startDistanceKm: [196_000, 204_000],
      startAim: [[-1.6, -1.0]],
      allowanceFactor: [2.8, 3.2],
      navHalfWidthKm: [1300, 1700],
      targetAltitudeKm: null,
    },
    {
      // 3. FUZZY FIX. On a collision course, but the first estimate is so rough (wider
      //    than the whole target corridor) that it often looks fine. Lesson: move the
      //    uncertainty ribbon clear of Mars early, trim when the estimate sharpens.
      id: 'fuzzy-fix',
      vInfKmS: [4.3, 4.6],
      alphaDeg: [29, 31],
      startDistanceKm: [196_000, 204_000],
      startAim: [[0.4, 0.58]],
      allowanceFactor: [2.8, 3.2],
      navHalfWidthKm: [6000, 7500],
      targetAltitudeKm: null,
    },
    {
      // 4. THIN RESERVES. Far too wide again, with only 12 to 26 % more xenon than one
      //    immediate correction needs. Lesson: start at once and do not overshoot,
      //    because there is nothing left to come back with.
      id: 'thin-reserves',
      vInfKmS: [4.3, 4.6],
      alphaDeg: [28, 30],
      startDistanceKm: [196_000, 204_000],
      startAim: [[4.9, 5.5]],
      allowanceFactor: [1.12, 1.26],
      navHalfWidthKm: [900, 1300],
      targetAltitudeKm: null,
    },
    {
      // 5. FLIGHT DAY, May 15, 2026: the real speed, angle and altitude; a moderate
      //    allowance and a moderately rough estimate. Two starts out of three are
      //    slightly too low (a collision course), the others too wide or in front.
      id: 'flight-day',
      vInfKmS: [FLIGHT_DAY_V_INF_KM_S, FLIGHT_DAY_V_INF_KM_S],
      alphaDeg: [FLIGHT_DAY_ALPHA_DEG, FLIGHT_DAY_ALPHA_DEG],
      startDistanceKm: [198_000, 202_000],
      startAim: [
        [0.46, 0.58],
        [0.46, 0.58],
        [0.46, 0.58],
        [0.46, 0.58],
        [4.9, 5.4],
        [-1.5, -1.0],
      ],
      allowanceFactor: [2.0, 2.4],
      navHalfWidthKm: [2000, 2600],
      targetAltitudeKm: FLIGHT_DAY_ALTITUDE_KM,
    },
  ],
} as const satisfies {
  readonly stages: readonly StageConfig[];
  readonly [key: string]: unknown;
};
