/**
 * LASER LINK - every tunable number of the simulation in one place.
 *
 * The game is about the Deep Space Optical Communications (DSOC) demonstration that
 * rode on the Psyche spacecraft: the player aims a laser at a moving ground telescope
 * and has to lead it, because light needs time to cross space.
 *
 * How to read the comments in this file:
 *
 *   fact: <id>        The figure is REAL. It comes from the team's verified fact sheets
 *                     (facts-spacecraft.json, facts-mission-asteroid.json); the id names
 *                     the entry, which holds the source link and the exact quote.
 *   calculated        Our own arithmetic from sourced figures. Label it as calculated
 *                     wherever it is shown to players.
 *   gameplay value    Invented to make the game playable and fair. It says nothing
 *                     about the real mission and may be tuned freely, as long as the
 *                     balance tests (balance.test.ts) still pass.
 *
 * Every number that shapes the game or the bots is here. If you want to change how
 * the game feels, this is the only file you need to edit; afterwards run
 * `npx vitest run src/games/laser-link` and read the balance table it prints.
 */

/** The four stages (real DSOC milestones), in play order. */
export type StageId = 'first-light' | 'cat-video' | 'deep-space' | 'farthest-link';

/** Makes every property of an object read-only, at every depth. */
export type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

const VALUES = {
  session: {
    /**
     * Passes available for the four files: four are needed, two are spare.
     * gameplay value
     */
    passes: 6,
  },

  pass: {
    /**
     * Length of one pass in seconds (how long the ground telescope listens).
     * gameplay value. The design brief started at 30 s; it was raised so that a
     * winning expert session lasts at least two minutes.
     */
    seconds: 42,
    /**
     * Pass length in relaxed mode. gameplay value. It cannot be much longer: six
     * passes plus their lead-ins must fit into 300 seconds, the longest session the
     * requirements allow (6 x (46 + 3) = 294).
     */
    relaxedSeconds: 46,
    /**
     * Seconds between the announcement of a pass and the moment the link opens. The
     * receiver is already moving, so the player can place the aim. gameplay value
     */
    leadInSeconds: 3,
    /** A 'time-warning' event is sent when this many seconds of a pass remain. gameplay value */
    warningSeconds: 10,
  },

  pulses: {
    /** Laser pulses fired per second of play. gameplay value */
    perSecond: 15,
  },

  receiver: {
    /** Relaxed mode makes every receiver this many times wider. gameplay value */
    relaxedWidthFactor: 1.2,
  },

  /**
   * Shape of the receiver's motion: two slow sine waves plus an even slower third
   * wave that acts as a drift of the centre. All gameplay values. For every pass the
   * rules pick one value from each range with the seeded random generator.
   */
  motion: {
    /**
     * The three amplitudes add up to a value in this range, so the receiver never
     * leaves +/-0.85.
     */
    reachMin: 0.72,
    reachMax: 0.85,
    /** Share of the reach given to the second, faster wave. */
    secondShareMin: 0.08,
    secondShareMax: 0.14,
    /** Share of the reach given to the slow drift wave. */
    driftShareMin: 0.14,
    driftShareMax: 0.22,
    /** How many times faster than the main wave the second wave swings. */
    secondRatioMin: 1.6,
    secondRatioMax: 2.3,
    /** How fast the drift wave swings, as a fraction of the main wave's rate. */
    driftRatioMin: 0.2,
    driftRatioMax: 0.32,
    /**
     * "Never rest for long": the receiver counts as resting while it is slower than
     * this fraction of the stage's speed limit ...
     */
    restSpeedFraction: 0.15,
    /** ... and no rest may last longer than this many seconds. */
    maxRestSeconds: 3,
    /** A motion that rests too long is drawn again, at most this many times. */
    maxTries: 40,
  },

  lock: {
    /** Seconds of unbroken hits that raise the lock level from 0 to 1. gameplay value */
    buildSeconds: 1.5,
    /** Seconds without any hit before the lock starts to fall. gameplay value */
    holdSeconds: 0.4,
    /** Seconds a full lock needs to fall to 0 once it is falling. gameplay value */
    fallSeconds: 0.5,
  },

  /**
   * The spacecraft's own pointing drift (stages 3 and 4): two slow waves added to
   * where the pulses really go. All gameplay values. The real cause is described in
   * fact: dsoc-pointing-difficulty (tiny vibrations knock a narrow beam off target).
   */
  pointing: {
    /** Share of the drift amplitude carried by the slower of the two waves. */
    primaryShare: 0.65,
    /** Period of the slower wave in seconds. */
    primaryPeriodMin: 16,
    primaryPeriodMax: 24,
    /** Period of the faster wave in seconds. */
    secondaryPeriodMin: 8,
    secondaryPeriodMax: 12,
  },

  /**
   * Clouds over the ground telescope (stage 4). All gameplay values. Real background:
   * fact: dsoc-laser-vs-radio ("optical communications require relatively clear skies").
   */
  clouds: {
    /** Each cloud is announced this many seconds before it arrives. */
    warnSeconds: 1.5,
    /** How long one cloud hides the beam, in seconds. */
    minSeconds: 1.7,
    maxSeconds: 2.3,
    /** The first cloud of a pass starts within this window (seconds after the link opens). */
    firstStartMin: 6,
    firstStartMax: 10,
    /** Clear sky between two clouds, in seconds. */
    gapMin: 8,
    gapMax: 11,
  },

  /** Points. All gameplay values. */
  score: {
    /** For every file received. */
    perFile: 250,
    /** For every second of the pass that was left when the file completed. */
    perBankedSecond: 8,
    /** Multiplied by the average lock level (0..1) of the pass that completed the file. */
    lockBonus: 150,
    /** For every pass still unused when the fourth file arrives. */
    perUnusedPass: 200,
  },

  /**
   * Lowest score for each medal; medals are only given for a successful session.
   * gameplay values, chosen from the bot runs in balance.test.ts (normal mode):
   * bronze is reached by about 85 % of the casual bot's wins, silver by about 40 %,
   * gold by about 15 % (and by every win of the expert bot).
   */
  medals: {
    bronze: 1850,
    silver: 2175,
    gold: 2250,
  },

  /** When the optional teaching moments are triggered. All gameplay values. */
  teach: {
    /**
     * This many pulses in a row landing BEHIND the moving receiver trigger the
     * "aim ahead" explanation.
     */
    trailingMisses: 8,
    /**
     * The "pointing" explanation is triggered when the spacecraft's drift first
     * reaches this fraction of the stage's drift amplitude ...
     */
    pointingNoticeFraction: 0.6,
    /** ... but not before the link has been open for this many seconds. */
    pointingNoticeAfterSeconds: 4,
  },

  /**
   * The scripted players of bots.ts. These numbers model PEOPLE, not the mission or
   * the rules: all of them are gameplay values. Seconds are play seconds, distances
   * are axis units. The balance tests measure the game with exactly these players,
   * so changing one of them shifts the measured difficulty.
   */
  bots: {
    /** Plays near-optimally: aims at the exact lead target with a small lag and wobble. */
    expert: {
      /** How quickly the hand follows the intended aim (time to close about 2/3 of a gap). */
      handSeconds: 0.1,
      /** Typical size of the hand's wobble around the intended aim. */
      noise: 0.02,
      /** How quickly that wobble changes. */
      noiseSeconds: 0.3,
    },
    /**
     * A plausible first-time player. Casual players are not all alike: every casual
     * bot draws an "ability" between 0 and 1 from its seed, and each trait given as
     * { weakest, strongest } lies between those two values according to it. The
     * weakest players rarely win in normal mode; relaxed mode is there for them.
     */
    casual: {
      /** The player reacts to what the receiver did this long ago (about 250 ms). */
      reactionSeconds: { weakest: 0.36, strongest: 0.17 },
      /** The receiver's speed is judged from its movement over this long. */
      speedWindowSeconds: 0.3,
      handSeconds: 0.12,
      noise: { weakest: 0.055, strongest: 0.015 },
      noiseSeconds: 0.35,
      /**
       * Share of the true light-time the player ends up leading by: first-time
       * players tend to lead too little. Every pass adds a random error of up to
       * +/- leadSkillJitter to it.
       */
      leadSkill: { weakest: 0.68, strongest: 1 },
      leadSkillJitter: 0.05,
      /**
       * Seconds needed to adapt the lead to a new light-time by watching where the
       * pulses land. At the start of a stage the player still leads as in the stage
       * before.
       */
      learnSeconds: { weakest: 6, strongest: 2 },
      /** Share of the spacecraft's pointing drift the player corrects ... */
      driftGain: { weakest: 0.35, strongest: 0.95 },
      /** ... and how slowly: the drift is noticed with about this much delay. */
      driftSeconds: { weakest: 2.8, strongest: 0.8 },
      /** Every so often the player's attention slips: seconds between two lapses ... */
      lapseEverySeconds: { weakest: 5, strongest: 15 },
      /** ... and how long the hand then rests. */
      lapseSeconds: { weakest: 1.2, strongest: 0.3 },
      /** Both lapse times vary by up to this fraction from one lapse to the next. */
      lapseJitter: 0.5,
      /** How far one trait may lie from the player's overall ability (0 = not at all). */
      traitSpread: 0.3,
    },
    /** Follows the receiver well but never aims ahead. */
    careless: {
      handSeconds: 0.08,
      noise: 0.015,
      noiseSeconds: 0.3,
    },
  },

  /**
   * Physics, not a mission figure: the speed of light in km per second (exact by the
   * definition of the metre). Used only to CALCULATE real light-times for the HUD.
   */
  lightSpeedKmPerSecond: 299792.458,

  /**
   * The four stages. The first block of each stage is real (labels for the HUD and
   * the stage cards, with the ids of the facts behind them); the second block is
   * gameplay and is explained once, at stage 1.
   *
   * The play light-times (0.7 s to 2 s) are a strongly compressed stand-in for the
   * real ones (about 50 seconds to about 27 minutes): they keep the order
   * "farther = longer" but not the proportions.
   */
  stages: [
    {
      id: 'first-light' as StageId,
      title: 'First light',
      /** Ids of the fact-sheet entries behind the real figures of this stage. */
      factIds: ['dsoc-first-light-nov-2023'],
      // fact: dsoc-first-light-nov-2023 ("came on Nov. 14, 2023")
      date: 'November 14, 2023',
      // fact: dsoc-first-light-nov-2023 ("nearly 10 million miles (16 million km)")
      distanceMillionKm: 16,
      distanceMillionMiles: 10,
      distanceLabel: 'nearly 10 million miles (16 million km)',
      // No data rate was published for first light (the fact sheet only says "test data").
      dataRateMbps: null as number | null,
      // fact: dsoc-first-light-nov-2023 ("The light took about 50 seconds to arrive")
      quotedLightSeconds: 50 as number | null,
      // fact: dsoc-first-light-nov-2023 ("a near-infrared laser encoded with test data")
      file: 'Test data',

      /** Seconds a pulse is on its way in the game. gameplay value */
      lightTime: 0.7,
      /**
       * Half the width of the receiver: a pulse is received within this distance of
       * the receiver's centre. gameplay value
       */
      halfWidth: 0.17,
      /** The receiver never moves faster than this (axis units per second). gameplay value */
      maxSpeed: 0.26,
      /** Largest pointing drift of the spacecraft (0 = none). gameplay value */
      pointingAmplitude: 0,
      /** Whether clouds can cover the ground telescope. gameplay value */
      cloudy: false,
      /** Data units one pulse delivers without lock (doubled at full lock). gameplay value */
      unitsPerPulse: 8,
      /** Size of the file in data units. gameplay value */
      fileUnits: 6080,
    },
    {
      id: 'cat-video' as StageId,
      title: 'Cat video',
      factIds: ['dsoc-cat-video-dec-2023'],
      // fact: dsoc-cat-video-dec-2023 ("On Dec. 11, 2023")
      date: 'December 11, 2023',
      // fact: dsoc-cat-video-dec-2023 ("19 million miles (31 million km)")
      distanceMillionKm: 31,
      distanceMillionMiles: 19,
      distanceLabel: '19 million miles (31 million km)',
      // fact: dsoc-cat-video-dec-2023 ("at 267 megabits per second", the system's top speed)
      dataRateMbps: 267 as number | null,
      // fact: dsoc-cat-video-dec-2023 ("took 101 seconds to reach Earth")
      quotedLightSeconds: 101 as number | null,
      // fact: dsoc-cat-video-dec-2023 (15-second ultra-HD clip of a cat named Taters)
      file: 'Taters the cat (15-second ultra-HD video)',

      lightTime: 1.0, // gameplay value
      halfWidth: 0.14, // gameplay value
      maxSpeed: 0.32, // gameplay value (faster than stage 1)
      pointingAmplitude: 0, // gameplay value
      cloudy: false, // gameplay value
      // gameplay value (as in stage 1: the real link still ran at its top rate here)
      unitsPerPulse: 8,
      fileUnits: 6400, // gameplay value
    },
    {
      id: 'deep-space' as StageId,
      title: '140 million miles',
      factIds: ['dsoc-april-2024-140-million-miles', 'dsoc-data-rate-falls-with-distance'],
      // fact: dsoc-april-2024-140-million-miles ("On April 8, 2024")
      date: 'April 8, 2024',
      // fact: dsoc-april-2024-140-million-miles ("more than 140 million miles (226 million km)")
      distanceMillionKm: 226,
      distanceMillionMiles: 140,
      distanceLabel: 'more than 140 million miles (226 million km)',
      // fact: dsoc-april-2024-140-million-miles ("up to 25 megabits per second")
      dataRateMbps: 25 as number | null,
      // No light-time is quoted for this pass: realLightSeconds() calculates it.
      quotedLightSeconds: null as number | null,
      // fact: dsoc-april-2024-140-million-miles ("a copy of real engineering data from
      // the Psyche spacecraft")
      file: 'Copy of Psyche engineering data',

      lightTime: 1.5, // gameplay value
      halfWidth: 0.11, // gameplay value
      // gameplay value (slower again: the long light-time already makes the lead large)
      maxSpeed: 0.19,
      pointingAmplitude: 0.05, // gameplay value
      cloudy: false, // gameplay value
      // gameplay value (less than stage 2: fact dsoc-data-rate-falls-with-distance)
      unitsPerPulse: 4,
      fileUnits: 3440, // gameplay value
    },
    {
      id: 'farthest-link' as StageId,
      title: 'Farthest link',
      factIds: ['dsoc-farthest-records-2024'],
      // fact: dsoc-farthest-records-2024 ("The all-time distance record came on Dec. 3, 2024")
      date: 'December 3, 2024',
      // fact: dsoc-farthest-records-2024 ("307 million miles"). NASA gives miles only;
      // the fact sheet itself converts them to about 494 million km.
      distanceMillionKm: 494,
      distanceMillionMiles: 307,
      distanceLabel: '307 million miles (about 494 million km)',
      // fact: dsoc-farthest-records-2024 ("No data rate was published for the Dec. 3,
      // 2024 record")
      dataRateMbps: null as number | null,
      // No light-time is quoted for this pass: realLightSeconds() calculates it.
      quotedLightSeconds: null as number | null,
      // fact: dsoc-farthest-records-2024 ("downlinked Psyche data from 307 million miles away")
      file: 'Psyche data',

      lightTime: 2.0, // gameplay value
      halfWidth: 0.09, // gameplay value
      maxSpeed: 0.14, // gameplay value
      pointingAmplitude: 0.09, // gameplay value
      cloudy: true, // gameplay value (real background: fact dsoc-laser-vs-radio)
      unitsPerPulse: 2, // gameplay value (the weakest link of the four)
      fileUnits: 1320, // gameplay value
    },
  ],
};

/** The shape of CONFIG. */
export type LaserLinkConfig = DeepReadonly<typeof VALUES>;

/** Everything the rules know about one stage: real-world labels plus gameplay numbers. */
export type StageConfig = LaserLinkConfig['stages'][number];

/** Freezes an object and everything inside it, so that later writes throw an error. */
function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value as DeepReadonly<T>;
}

/**
 * All tunable numbers of Laser Link. Read-only and frozen: the rules, the bots and
 * the view all read the same values, and nothing can change them while a game is
 * running (two sessions must never influence each other).
 */
export const CONFIG: LaserLinkConfig = deepFreeze(VALUES);
