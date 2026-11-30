/**
 * ORBIT OPS - every tunable number of the game rules, in one place.
 *
 * How to read the comments in this file:
 *
 *   // fact: <id>       A real-world figure. <id> is the entry in the verified fact
 *                       sheets (facts-mission-asteroid.json, facts-spacecraft.json)
 *                       that it was taken from.
 *   // gameplay value   A number invented to make the puzzle work. It is NOT a real
 *                       mission figure and must never be shown to players as one.
 *
 * Where a block of gameplay values imitates something real, the comment above it
 * names the facts that inspired the PATTERN; the numbers stay invented.
 *
 * Nothing in the rules (sim.ts), the planner (plan.ts) or the bots (bots.ts) may
 * contain a "magic number": add it here, say which of the two kinds it is, and run
 * the tests. balance.test.ts tells you whether the game is still winnable and fair.
 */
export const CONFIG = {
  /** The calendar of the science phase. */
  mission: {
    /** Planned length of the prime mission at the asteroid, in months. */
    primeMissionMonths: 26, // fact: prime-mission-duration-end
    /** Length of one turn ("block") of the game, in months. */
    monthsPerBlock: 2, // gameplay value
    /** Number of turns: 26 months / 2 months per turn. */
    blockCount: 13, // gameplay value (follows from the two numbers above)
    /** The prime mission starts in August 2029. */
    startYear: 2029, // fact: prime-mission-duration-end
    startMonth: 8, // fact: prime-mission-duration-end
  },

  /** The four science orbits. */
  orbits: {
    /** Named alphabetically from the highest (A) to the lowest (D). */
    order: ['A', 'B', 'C', 'D'], // fact: orbits-order
    /** Height above the surface in kilometres. */
    altitudeKm: {
      A: 709, // fact: orbit-a
      B: 303, // fact: orbit-b
      C: 190, // fact: orbit-c
      D: 75, // fact: orbit-d
    },
    /** The mission starts in the highest orbit. */
    start: 'A', // fact: orbit-a
    /**
     * SAFETY GATE: gravity knowledge (0..100) needed before an orbit may be entered.
     * The idea is real: the navigators need the gravity field to fly safely close
     * to the surface (fact: gravity-science-question-and-constraints). The
     * thresholds are invented. B opens after one block in A; C and D open after
     * two more blocks in B.
     */
    gravityGate: { A: 0, B: 8, C: 30, D: 30 }, // gameplay values
  },

  /** The real flight plan, for the "can you match the real mission?" comparison. */
  realMission: {
    /** Order of the real science phases: A, then B1, down to D, back up to C, then B2. */
    phases: ['A', 'B', 'D', 'C', 'B'], // fact: orbits-order
    /**
     * The same order spread over the game's 13 turns. The ORDER is real; how many
     * turns each phase gets only approximates the planned dates (facts: orbit-a,
     * orbit-b, orbit-d, orbit-c), because real transfers take far longer than the
     * game's.
     */
    blocks: ['A', 'B', 'B', 'D', 'D', 'D', 'D', 'C', 'C', 'B', 'B', 'B', 'B'], // gameplay value
  },

  /**
   * Xenon set aside for changing orbits. Psyche really moves between its orbits
   * with xenon-fed electric thrusters (facts: orbits-order, xenon-used-so-far).
   * The units are abstract, not kilograms.
   */
  xenon: {
    /** Units in the tank at the start. The best plans use 3 to 5. */
    tank: 8, // gameplay value
    /** Units used per step between neighbouring orbits. */
    perStep: 1, // gameplay value
    /** A 'xenon-low' warning is raised when this many units or fewer are left. */
    warnAt: 2, // gameplay value
  },

  /**
   * Changing orbit also costs time: the thrust is tiny, so real transfers take
   * weeks to months (facts: orbit-b, orbit-d, thrust-magnitude-aa-battery).
   */
  transfer: {
    /** Share of a turn used up per step; the turn's science is multiplied by 1 - this x steps. */
    timePerStep: 0.25, // gameplay value
    /** A transfer of more steps than this cannot happen (A to D is 3 steps). */
    maxSteps: 3, // gameplay value
  },

  /** The four science goals: maps, elements, gravity, magnetism. */
  goals: {
    /**
     * Level every goal needs for a successful mission. The real mission must map
     * more than 80% of the surface (fact: science-mapping-requirement); using the
     * same number for the other three goals is a gameplay choice.
     */
    required: 80, // gameplay value
    /** Highest value of a goal. (The planner packs goals into 7 bits: keep it below 128.) */
    max: 100, // gameplay value
    /**
     * Maps made from orbit A are coarse (about 35 m per pixel against 15 m from
     * orbit B, fact: imager-resolution-by-altitude): orbit A cannot raise the maps
     * goal above this.
     */
    coarseMapsCap: 30, // gameplay value
  },

  /**
   * Points a goal gains in one full turn in each orbit, before sunlight, transfer
   * time and incidents. The NUMBERS are invented; the PATTERN follows the real plan:
   *  - maps: B is the mapping orbit (fact: orbit-b). From the low orbit D the
   *    cameras add little: the ground races past and the orbit circles the equator
   *    (facts: orbit-d, imager-lighting-and-exposure-constraints).
   *  - elements: the gamma-ray and neutron spectrometer only works within about
   *    100 km of the surface, which means orbit D (fact:
   *    grns-altitude-and-time-constraints).
   *  - gravity and magnetism: C makes the highest-priority measurements (fact:
   *    orbit-c); every orbit contributes a little.
   * Tuned from the design document's first guesses: D was lowered for maps (6 to 2),
   * gravity (10 to 6) and magnetism (10 to 6), so that diving to the lowest orbit
   * and staying there no longer wins. "Lower is not always better" is the lesson.
   */
  yields: {
    maps: { A: 12, B: 30, C: 16, D: 2 }, // gameplay values
    elements: { A: 0, B: 0, C: 4, D: 26 }, // gameplay values
    gravity: { A: 8, B: 14, C: 30, D: 6 }, // gameplay values
    magnetism: { A: 6, B: 12, C: 28, D: 6 }, // gameplay values
  },

  /**
   * The sunlight forecast: how much of the surface the cameras can see lit, per
   * turn (0..1). Psyche is tipped almost on its side, so for long stretches one
   * half is sunlit and the other is dark, and the real plan follows the sunlight
   * (facts: asteroid-rotates-on-side, imager-lighting-and-exposure-constraints).
   * The curve itself is invented.
   */
  sunlight: {
    /** The reference season: bright start, dark middle, bright end. */
    example: [1.0, 0.9, 0.7, 0.4, 0.2, 0.15, 0.2, 0.4, 0.6, 0.8, 1.0, 1.0, 1.0], // gameplay values
    /** This seed plays the reference season exactly (see sim.test.ts). */
    referenceSeed: 1, // gameplay value
    /** Other seeds move the dark season by up to this many turns either way. */
    maxShiftBlocks: 1, // gameplay value
    /** Other seeds stretch the dark season by a factor from this range (1 = same length). */
    stretchMin: 0.85, // gameplay value
    stretchMax: 1.25, // gameplay value
    /** Other seeds pick their darkest value from this range. */
    floorMin: 0.05, // gameplay value
    floorMax: 0.3, // gameplay value
    /** Forecast values are rounded to steps of 1/20 = 0.05 so the HUD shows clean percentages. */
    stepsPerUnit: 20, // gameplay value
    /** Below this the cameras are in the "dark season" (a warning and a teaching moment). */
    darkBelow: 0.5, // gameplay value
  },

  /**
   * Seeded surprises ("events" in the design document; called incidents in code).
   * Safe mode and solar conjunction are real (facts: safe-mode, solar-conjunction);
   * their size here is not: a real conjunction lasts days, not a whole turn.
   * 'haze' and 'clear-view' are invented stand-ins for "the lighting turned out
   * worse or better than forecast". Psyche has no air, so never explain them as
   * weather.
   */
  incidents: {
    /** How many per session. */
    countMin: 2, // gameplay value
    countMax: 3, // gameplay value
    /** Earliest turn (1-based) in which one can happen: never in the first turn. */
    firstBlock: 2, // gameplay value
    /**
     * Earliest turn (1-based) for the two incidents that cost science ('safe-mode'
     * and 'conjunction'). The opening turns decide when the low orbits unlock; a
     * setback there would lock them for an extra turn through no fault of the
     * player. (It also keeps the real mission's order valid in every draw.)
     */
    firstLossBlock: 4, // gameplay value
    /** 'safe-mode': the turn's science is multiplied by this. */
    safeModeFactor: 0.5, // gameplay value
    /** 'clear-view' / 'haze': sunlight is this much better / worse than forecast. */
    sunlightShift: 0.15, // gameplay value
    /** 'discovery': extra maps points, if the cameras got any light. */
    discoveryMaps: 6, // gameplay value
  },

  /** Pacing. All in seconds of step() time. */
  time: {
    /** How long one turn plays out (the 'busy' phase), so the view can animate it. */
    blockSeconds: 3.5, // gameplay value
    /** Longest wait for an orbit choice before the current orbit is kept ('auto-stay'). */
    decisionSeconds: 45, // gameplay value
    /**
     * Planning-time bank: total seconds of decision time in one session. Thirteen
     * waits of 45 s would run far past the session cap, so all decisions share this
     * bank; when it runs low the countdowns get shorter. Together with the two
     * numbers below it guarantees that a session ends: 220 + 13 x 3.5 + 30 = 295.5 s
     * (see maxSessionSeconds in sim.ts).
     */
    thinkBankSeconds: 220, // gameplay value
    /** Every decision keeps at least this long, however empty the bank is. */
    minDecisionSeconds: 8, // gameplay value
    /**
     * Wait for the verdict before the session ends without one. Planning time left
     * in the bank is added to it, up to verdictMaxSeconds: the verdict is the one
     * decision with a lot to read.
     */
    verdictSeconds: 30, // gameplay value
    verdictMaxSeconds: 60, // gameplay value
    /** A 'timer-low' warning is raised when this little time is left to choose. */
    warnSeconds: 10, // gameplay value
    /** Hard upper limit on a session; the tests check that the rules stay below it. */
    capSeconds: 300, // gameplay value
  },

  /** Scoring. */
  score: {
    /** Per point of each goal (4 goals x 100 x 2.5 = 1000). */
    perGoalPoint: 2.5, // gameplay value
    /** Per clue revealed. */
    perClue: 60, // gameplay value
    /** For the right verdict. */
    rightVerdict: 300, // gameplay value
    /** Per xenon unit left at the end. */
    perXenonLeft: 40, // gameplay value
    /** Per turn left over when all four goals reach 100 early. */
    perBlockLeft: 80, // gameplay value
  },

  /**
   * Minimum score for each medal (only awarded when the mission succeeded).
   * Calibrated with the bots over seeds 1..300 (balance.test.ts): about 85% / 40% /
   * 15% of the casual bot's wins reach bronze / silver / gold, and all of the
   * expert's wins reach gold. Rule of thumb: 1540 is "all four goals complete and
   * the right verdict"; gold needs that plus an early finish or xenon to spare.
   */
  medals: { bronze: 1500, silver: 1540, gold: 1600 }, // gameplay values

  /**
   * RELAXED MODE (the "relaxed pace" accessibility setting). The puzzle and its
   * seeds stay the same; only the margins get more generous.
   */
  relaxed: {
    /** Replaces xenon.tank: two more transfers before the tank runs dry. */
    xenonTank: 10, // gameplay value
    /** Replaces incidents.safeModeFactor: safe mode costs a quarter of the turn, not half. */
    safeModeFactor: 0.75, // gameplay value
  },

  /**
   * The scripted test players (bots.ts). Think times are in seconds; a pair is the
   * [shortest, longest] time, and each decision draws its own from that range.
   */
  bots: {
    /**
     * Every bot acts at least this long before a countdown ends, so that it never
     * loses a turn by accident.
     */
    timerMarginSeconds: 1, // gameplay value
    expert: {
      /**
       * Chosen so that a winning expert session always lasts 120-240 s: even a win
       * in only 9 turns (one fewer than the fastest seen in testing) would take
       * 9 x (9 + 3.5) + 4 + 6 = 122.5 s, and the slowest possible 13-turn session
       * takes 13 x (13 + 3.5) + 4 + 10 = 228.5 s.
       */
      thinkSeconds: [9, 13], // gameplay value
      /** Extra time on the very first decision (reading the forecast). */
      firstThinkExtraSeconds: 4, // gameplay value
      verdictThinkSeconds: [6, 10], // gameplay value
      /** The expert prefers plans that keep every goal this far above the required level. */
      safetyMargin: 10, // gameplay value
    },
    casual: {
      thinkSeconds: [8, 17], // gameplay value
      firstThinkExtraSeconds: 6, // gameplay value
      verdictThinkSeconds: [6, 12], // gameplay value
      /**
       * Chance per decision that the bot looks at the forecast (it "ignores the
       * forecast two times out of three").
       */
      useForecastChance: 1 / 3, // gameplay value
      /**
       * When it does look: in the dark season it leaves the maps for later if a
       * coming turn is forecast at least this much brighter.
       */
      worthWaitingFor: 0.3, // gameplay value
      /** The bot judges the goal bars by eye: each one is misread by up to this many points. */
      misreadPoints: 6, // gameplay value
      /** Chance per decision of tapping the orbit next to the intended one. */
      slipChance: 0.06, // gameplay value
      /** Chance per decision of not looking for a better option and simply staying. */
      missChance: 0.08, // gameplay value
    },
    careless: {
      thinkSeconds: [1.5, 4], // gameplay value
      firstThinkExtraSeconds: 0, // gameplay value
      verdictThinkSeconds: [1, 3], // gameplay value
    },
  },
} as const;
