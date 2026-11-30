/**
 * CRUISE CONTROL - every tunable number of the simulation, in one place.
 *
 * How to read the comments behind the numbers:
 *
 *   // fact: <id>       A real-world figure. The id points into the verified fact
 *                       sheets (facts-mission-asteroid.json and facts-spacecraft.json),
 *                       where the NASA source of the number is recorded.
 *   // gameplay value   Invented for the game. It has no real-world meaning and may be
 *                       tuned freely, as long as the balance tests still pass.
 *
 * Units used everywhere in this game:
 *
 *   month      mission time in months since October 2023 (month 0 = October 2023,
 *              18 = April 2025, 31 = May 2026, 70 = the end of July 2029)
 *   progress   fraction of the journey that has been flown, 0..1
 *   speed      percent of the journey per month
 *   kW         electrical power
 *   kg         xenon propellant
 *
 * After changing a number, run `npx vitest run src/games/cruise-control`: the
 * balance tests replay hundreds of sessions with scripted players and fail when the
 * game has become too easy, too hard or unwinnable.
 */
export const CONFIG = {
  /** The mission calendar and how fast it runs. */
  clock: {
    /** Calendar year of month 0. */
    launchYear: 2023, // fact: timeline-launch (launched Oct. 13, 2023)
    /** Calendar month (1 = January) of month 0. */
    launchMonth: 10, // fact: timeline-launch
    /** Seconds of play that one month of mission time takes. */
    secondsPerMonth: 2.6, // gameplay value
    /** The same with the "relaxed pace" accessibility setting: more time to read and react. */
    secondsPerMonthRelaxed: 3.4, // gameplay value
    /**
     * Arriving at or before this month earns the full on-time bonus. Month 70.0 is
     * the end of July 2029, when the asteroid's gravity is due to capture the spacecraft.
     */
    onTimeMonth: 70, // fact: arrival-capture-date (capture expected in late July 2029)
    /**
     * The rendezvous is missed when mission time reaches this month without an
     * arrival. Month 76.0 is the end of January 2030, half a year after the planned date.
     */
    deadlineMonth: 76, // gameplay value
    /** The approach phase begins: the asteroid shows up in the navigation pictures. */
    approachMonth: 67, // fact: arrival-approach-phase (approach expected to begin in May 2029)
  },

  /** The journey as one number: progress grows by speed / 100 every month. */
  motion: {
    /**
     * Speed the rocket gave the spacecraft at launch, in percent of the journey per
     * month. Coasting at this speed covers less than half of the journey by the deadline.
     */
    startSpeed: 0.55, // gameplay value
    /**
     * Speed gained per month of full, perfectly aimed thrust. Small on purpose: it
     * takes years of pushing to reach the asteroid on time. Tuned so that the expert
     * bot arrives just before clock.onTimeMonth.
     */
    acceleration: 0.0337, // gameplay value
    /** Progress marks that are celebrated as milestones. */
    milestones: [0.25, 0.5, 0.75], // gameplay value
  },

  /**
   * Distance from the Sun as a smooth curve through three points. This is a strong
   * simplification: the real path is not a steady climb (in January 2025 the
   * spacecraft was already 2.6 AU out, fact: throttle-depends-on-solar-power).
   */
  sun: {
    /** Distance at launch: Earth's distance from the Sun is the definition of 1 AU. */
    startAu: 1, // fact: asteroid-location-distance-sun (1 AU = distance between Earth and the Sun)
    /** Distance when passing Mars: roughly where Mars orbits (this figure is not in the fact sheets). */
    flybyAu: 1.5, // gameplay value
    /**
     * Progress at which the flyby distance is reached. Matches where a well-flown
     * spacecraft is in May 2026, so that the flyby really happens near Mars's orbit.
     */
    flybyProgress: 0.29, // gameplay value
    /** Distance at arrival: the asteroid is about three times farther from the Sun than Earth. */
    arrivalAu: 3, // fact: asteroid-location-distance-sun (about 3 AU; ranges from 2.5 to 3.3 AU)
  },

  /** Electrical power: what the Sun delivers and what each system draws. */
  power: {
    /** What the solar arrays can produce at 1 AU. Falls with the square of the distance. */
    arrayAtOneAuKw: 21, // fact: solar-array-power (21 kW near Earth, about 2.3 kW at the asteroid)
    /** The power electronics cannot pass more than this to the spacecraft, however bright the Sun. */
    usableLimitKw: 9.5, // fact: solar-power-usable-limit
    /** Computer, radio receiver, pointing: always on. */
    flightSystemsKw: 0.5, // gameplay value
    /**
     * Power drawn by the engine at throttle steps 0..4. The top step, 4.5 kW, is
     * the real full power of one thruster (fact: throttle-depends-on-solar-power).
     * The steps in between are invented: the real engine has 235 levels.
     */
    engineKw: [0, 1.2, 2.3, 3.4, 4.5], // step 4: fact; steps 1 to 3: gameplay values
    /**
     * Power drawn by the heaters when off, low and high. Invented: the real
     * heaters need less than 0.28 kW at the asteroid (fact: thermal-control).
     */
    heaterKw: [0, 0.35, 0.8], // gameplay value
    /** Power drawn by the science instruments when switched on. */
    scienceKw: 0.45, // gameplay value
    /**
     * Extra power drawn by the radio transmitter during a check-in. Invented: the
     * real transmitter sends with 100 W of radio power (fact: radio-data-rates).
     */
    radioKw: 0.6, // gameplay value
  },

  /** The electric engine and its propellant. */
  engine: {
    /** Push delivered at throttle steps 0..4, as a fraction of full thrust. */
    thrustFactor: [0, 0.27, 0.51, 0.76, 1], // gameplay value
    /** Xenon in the tanks at launch. */
    xenonTankKg: 1085, // fact: xenon-amount-and-tanks
    /**
     * Xenon used per month at full throttle; lower steps use proportionally less.
     * The real engine uses 0.35 to 1.3 kg per day (fact: xenon-used-so-far), about
     * 11 to 40 kg per month. The game is gentler so that the tank lasts a session.
     */
    xenonPerMonthKg: 14.5, // gameplay value
    /**
     * Arriving with less than this fraction of the tank is noted as "low reserve":
     * the real mission still needs xenon to move between its orbits at the asteroid.
     */
    lowReserveFraction: 0.12, // gameplay value
  },

  /** The battery covers short moments when the systems need more than the Sun gives. */
  battery: {
    /** Charge is tracked on a 0..capacity scale (the real battery stores 7,170 Wh, fact: battery). */
    capacity: 100, // gameplay value
    /** Charge at the start of a session. */
    start: 80, // gameplay value
    /** Charge lost per month for every kW that the loads exceed the solar power. */
    drainPerKwMonth: 12, // gameplay value
    /** Charge gained per month for every kW of spare solar power: charging is slower than draining. */
    chargePerKwMonth: 6, // gameplay value
  },

  /**
   * Safe mode: the spacecraft protects itself, switches off what it does not need
   * and waits (fact: safe-mode). In the game it starts when the battery is empty
   * or when a solar storm hits a weak battery.
   */
  safeMode: {
    /** How long the controls stay locked (the real spacecraft can wait up to 34 days, fact: safe-mode). */
    months: 2, // gameplay value
    /** Battery charge when control returns. */
    batteryAfter: 35, // gameplay value
    /** Heater level that safe mode selects (1 = low). */
    heaters: 1, // gameplay value
  },

  /** Navigation: how well the team on Earth knows where the spacecraft is. */
  navigation: {
    /** Months without contact until the navigation fix has decayed from 1 to 0. */
    fixLifetimeMonths: 7, // gameplay value
    /** Thrust efficiency with no fix at all; with a perfect fix it is 1. */
    minEfficiency: 0.5, // gameplay value
    /**
     * Length of a check-in. The engine pauses for it because the dish antenna is
     * fixed to the body: the whole spacecraft has to turn towards Earth (fact:
     * antennas). The real pauses are a few hours every week (fact:
     * weekly-check-ins-and-command-sequences); the game bundles them.
     */
    checkInMonths: 0.5, // gameplay value
    /** Course error gained per month of full thrust with no fix at all. */
    courseErrorPerMonth: 1, // gameplay value
    /** The course error stops growing here, so that one neglected stretch cannot ruin a session. */
    courseErrorMax: 6, // gameplay value
    /** Xenon the automatic correction burn uses per unit of course error. */
    correctionKgPerError: 12, // gameplay value
    /** A correction burn never takes the tank below this: controllers would not empty it on a correction. */
    correctionFloorKg: 5, // gameplay value
  },

  /** Warmth of the electronics, on a 0..max scale. At 0 they freeze. */
  heat: {
    /** Warmth at the start of a session. */
    start: 80, // gameplay value
    /** Warmth cannot rise above this. */
    max: 100, // gameplay value
    /** Warmth gained per month from sunlight at 1 AU; falls with the square of the distance. */
    sunWarmingAtOneAu: 14, // gameplay value
    /** Warmth gained per month from the heaters when off, low and high. */
    heaterGain: [0, 4, 9], // gameplay value
    /** Warmth gained per month from the engine's waste heat at full thrust. */
    engineWasteHeat: 1, // gameplay value
    /** Warmth lost per month to cold space. */
    cooling: 9, // gameplay value
  },

  /** Science data: collected into the recorder, counted once it has been sent home. */
  science: {
    /** The recorder holds this much data; anything collected beyond it is lost. */
    recorderCapacity: 100, // gameplay value
    /** Data per month that the instruments collect at any time while switched on. */
    tricklePerMonth: 1, // gameplay value
    /** An opportunity counts as "captured" once this fraction of its data is on the recorder. */
    captureFraction: 0.6, // gameplay value
    /**
     * Science opportunities taken from the real flight log. `month` is when the
     * window opens, `months` how long it stays open and `data` how much it offers.
     * `topic` is the teaching moment raised when it opens.
     */
    opportunities: [
      {
        id: 'laser-comm',
        topic: 'cruise-control.laser-comm',
        month: 1, // fact: dsoc-first-light-nov-2023 (first laser-communication test, Nov. 14, 2023)
        months: 3, // gameplay value
        data: 30, // gameplay value
      },
      {
        id: 'first-light',
        topic: 'cruise-control.first-light',
        month: 2, // fact: timeline-first-100-days (the cameras' first pictures, Dec. 4, 2023)
        months: 3, // gameplay value
        data: 30, // gameplay value
      },
      {
        id: 'solar-eruption',
        topic: 'cruise-control.space-weather',
        // The magnetometer really records eruptions from the Sun (fact:
        // magnetometer-sensitivity-constraints): the first one in late October 2023,
        // several more since. The March 2024 date of THIS window is not a documented event.
        month: 5, // gameplay value
        months: 3, // gameplay value
        data: 30, // gameplay value
      },
      {
        id: 'earth-moon',
        topic: 'cruise-control.earth-moon',
        month: 21, // fact: timeline-cruise-observations-2025 (Earth and Moon from 290 million km, July 2025)
        months: 3, // gameplay value
        data: 30, // gameplay value
      },
      {
        id: 'comet',
        topic: 'cruise-control.comet',
        month: 23, // fact: timeline-cruise-observations-2025 (interstellar comet 3I/ATLAS, September 2025)
        months: 3, // gameplay value
        data: 30, // gameplay value
      },
      {
        id: 'mars',
        topic: 'cruise-control.mars-rehearsal',
        month: 31, // fact: mars-flyby-instrument-test (all instruments tested on Mars, May 2026)
        months: 3, // gameplay value
        data: 30, // gameplay value
      },
      {
        id: 'asteroid-speck',
        topic: 'cruise-control.approach',
        month: 67, // fact: arrival-approach-phase (first navigation pictures expected in early May 2029)
        months: 2, // gameplay value (shorter, so that it fits in before the arrival)
        data: 30, // gameplay value
      },
    ],
    /**
     * Routine instrument checks: generic windows at seeded months. The real team
     * tests the instruments about every six months (fact:
     * instruments-tested-in-flight), but these particular dates are invented.
     */
    routineChecks: {
      /** Number of checks per session. */
      count: 4, // gameplay value
      /** The earliest month a check can open. */
      firstMonth: 36, // gameplay value
      /** Months from the start of one slot to the start of the next. */
      slotMonths: 7, // gameplay value
      /** A check opens 0..jitterMonths whole months after the start of its slot (seeded). */
      jitterMonths: 3, // gameplay value
      /** How long a check stays open. */
      months: 3, // gameplay value
      /** Data a check offers. */
      data: 30, // gameplay value
      /** Teaching moment raised by the first check. */
      topic: 'cruise-control.instrument-checks',
    },
  },

  /**
   * April 2025: the pressure in the xenon line dropped and the spacecraft shut
   * its thruster off by itself. Engineers switched to the identical backup line.
   */
  anomaly: {
    /** Month in which the pressure drops. */
    month: 18, // fact: anomaly-2025-xenon-pressure-drop (April 1, 2025)
  },

  /** May 2026: Mars's gravity gives the spacecraft speed without using any xenon. */
  flyby: {
    /** The approach is announced, so that the player can check in first. */
    announceMonth: 28, // gameplay value
    /**
     * The engine is locked off from here on ("thrusters off for precise aiming").
     * The real thrusters were mostly off around the flyby (fact:
     * timeline-cruise-structure); the exact months are invented.
     */
    lockFromMonth: 30, // gameplay value
    /** The flyby itself. */
    month: 31, // fact: mars-flyby-happened (May 15, 2026)
    /** The engine is available again. */
    lockToMonth: 32, // gameplay value
    /**
     * Speed gained with a good navigation fix. The real boost was about 1,000 mph
     * and used no propellant (fact: mars-flyby-effect); the game's number is invented.
     */
    bonus: 0.1, // gameplay value
    /** Speed gained when the fix is too old for precise aiming. */
    reducedBonus: 0.05, // gameplay value
    /** Navigation fix needed at the moment of the flyby for the full bonus. */
    fixNeeded: 0.6, // gameplay value
  },

  /**
   * Solar conjunctions: the Sun stands between the spacecraft and Earth and
   * disturbs the radio link, so no check-in is possible (fact: solar-conjunction).
   */
  conjunctions: {
    /**
     * Months in which the three blackouts start, before the seeded shift. The first
     * one is centred on the real first conjunction (Sept. 27 - Oct. 8, 2024, fact:
     * solar-conjunction); dates of later ones are not published, so 39 and 57 are invented.
     */
    baseMonths: [12, 39, 57], // first: fact: solar-conjunction; others: gameplay values
    /** Each blackout is moved by a whole number of months between -shift and +shift (seeded). */
    shiftMonths: 1, // gameplay value
    /** Length of a blackout. Real ones last days, not months; the game stretches them. */
    months: 2, // gameplay value
    /** A blackout is announced this long before it starts. */
    announceAheadMonths: 3, // gameplay value
  },

  /** Solar storms: seeded surprises in the second half of the cruise. */
  storms: {
    /** A session has between minCount and maxCount storms. */
    minCount: 1, // gameplay value
    maxCount: 2, // gameplay value
    /** The earliest and the latest month in which a storm can hit. */
    firstMonth: 36, // gameplay value
    lastMonth: 66, // gameplay value
    /**
     * With two storms, the first hits in the early part of that range and the
     * second in the late part, at least this many months apart.
     */
    minGapMonths: 4, // gameplay value
    /** A storm is announced this long before it hits. */
    announceAheadMonths: 2, // gameplay value
    /** The spacecraft rides out a storm only when the battery is ABOVE this charge. */
    batteryNeeded: 50, // gameplay value
  },

  /** When the warning events are raised. */
  warnings: {
    /** Battery charge below which "battery low" and "battery critical" are raised. */
    batteryLow: 30, // gameplay value
    batteryCritical: 12, // gameplay value
    /** Warmth below which "warmth low" and "warmth critical" are raised. */
    warmthLow: 35, // gameplay value
    warmthCritical: 15, // gameplay value
    /** Fraction of the tank below which "xenon low" is raised ("xenon reserve" uses lowReserveFraction). */
    xenonLowFraction: 0.25, // gameplay value
    /** Navigation fix below which "navigation stale" is raised. */
    navStale: 0.4, // gameplay value
    /** Fraction of the recorder above which "recorder nearly full" is raised. */
    recorderNearlyFull: 0.85, // gameplay value
    /** A warning is cleared only after the value has recovered by this much (stops flickering). */
    hysteresis: 4, // gameplay value
  },

  /** Thresholds of teaching moments that are not tied to a date. */
  teach: {
    /** "Sunlight is fading" is explained once sunlight has dropped to this fraction of its launch value. */
    sunlightFraction: 0.7, // gameplay value
    /** "Keeping warm" is explained once the warmth reserve is falling and has dropped below this. */
    warmthBelow: 88, // gameplay value
    /**
     * "Xenon" is explained once this fraction of the tank has been used: the real
     * spacecraft had used about one third by October 2026.
     */
    xenonUsedFraction: 1 / 3, // fact: xenon-used-so-far
    /**
     * A correction burn of at least this many kg (clearly more than a well-timed
     * check-in needs) triggers the "course correction" explanation.
     */
    correctionKg: 9, // gameplay value
    /** Teaching moments tied to a date. */
    timed: [
      // May 2024: the spacecraft switched to "full cruise" mode, thrusting almost non-stop.
      { month: 7, topic: 'cruise-control.full-cruise' }, // fact: timeline-full-cruise-2024
    ],
  },

  /**
   * Assumptions of the "best case" arrival forecast (bestCaseArrivalMonth in
   * sim.ts). They describe a careful player and do not change any rule.
   */
  forecast: {
    /** Months of thrusting between two check-ins. */
    thrustMonthsPerCheckIn: 3, // gameplay value
    /** Step of the forecast in months: smaller is more exact and slower. */
    stepMonths: 0.25, // gameplay value
    /** The forecast gives up this many months ahead (a spacecraft that slow never arrives in time anyway). */
    horizonMonths: 300, // gameplay value
  },

  /** Score. Each part is reported separately in the outcome. */
  score: {
    /** Points for arriving at all. */
    arrival: 1000, // gameplay value
    /** Bonus for arriving at or before clock.onTimeMonth. */
    onTimeBonus: 600, // gameplay value
    /** Bonus lost per month of late arrival (never below zero). */
    latePenaltyPerMonth: 100, // gameplay value
    /**
     * Points per kg of xenon left at arrival. Kept low on purpose: at 2 points per
     * kg, coasting in late with a fuller tank would score better than arriving on time.
     */
    perXenonKg: 1, // gameplay value
    /** Points per unit of science data sent home. */
    perDataUnit: 3, // gameplay value
    /** Points per captured science opportunity. */
    perOpportunity: 60, // gameplay value
    /** Points lost for every time the spacecraft went into safe mode. */
    perSafeMode: -150, // gameplay value
  },

  /**
   * Minimum score for each medal (medals are only given for a successful
   * arrival; a win below bronze gets none). Derived from the bots over seeds
   * 1..300: bronze is reached by about 85% of the casual bot's wins, silver by
   * about 40% and gold by about 15% of them. The expert bot always reaches gold.
   * The balance tests fail when these shares drift.
   */
  medals: {
    bronze: 2120, // gameplay value
    silver: 2580, // gameplay value
    gold: 2780, // gameplay value
  },
} as const;

/** The type of CONFIG, for code that wants to pass the configuration around. */
export type Config = typeof CONFIG;
