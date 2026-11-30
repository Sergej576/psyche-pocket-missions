/**
 * GRAVITY ASSIST: tests of the flyby formulas and of the integrator.
 *
 * The rules of the game (sim.test.ts) rest on these: if the physics were wrong,
 * the lesson of the game would be wrong too.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { DEG_TO_RAD, RAD_TO_DEG } from '@/engine/math';
import { createBot } from './bots';
import { CONFIG } from './config';
import {
  ATMOSPHERE_RADIUS_KM,
  advanceShip,
  aimBands,
  aimForPeriapsis,
  aimForTurn,
  altitudeKm,
  bestBoostFor,
  boostKmS,
  closestPointForAim,
  createStage,
  EXIT_DISTANCE_KM,
  excessSpeedKmS,
  flybyForAim,
  flybyGeometry,
  GravityAssistSim,
  HANDS_OFF_DISTANCE_KM,
  kmPerHourToMph,
  kmPerSecondToKmPerHour,
  kmPerSecondToMph,
  kmToMiles,
  MARS_RADIUS_KM,
  marsTravelDirection,
  milesToKm,
  periapsisForAim,
  predictFlyby,
  type ShipKinematics,
  sampleDisplayedPath,
  samplePredictedPath,
  shipOnApproach,
  starsForFraction,
  thrustExaggeration,
  thrustHoursForAimShift,
  trueAimKm,
  turnForAim,
} from './sim';

const MU = CONFIG.mars.gmKm3S2;
const FLIGHT = CONFIG.flightDay;
const NEUTRAL = { thrustLeft: false, thrustRight: false };

/** Flies a ballistic pass with exactly the step sizes the game uses and reports what happened. */
function flyBallistic(
  vInf: number,
  aimX: number,
  startDistance: number,
): {
  closest: number;
  sampledClosest: number;
  vInfAfter: number;
  turnDeg: number;
  momentumError: number;
} {
  const ship: ShipKinematics = shipOnApproach(vInf, aimX, startDistance);
  const momentum = ship.x * ship.vy - ship.y * ship.vx;
  let closest = Number.POSITIVE_INFINITY;
  let sampledClosest = Number.POSITIVE_INFINITY;
  let passed = false;
  let swingBy = false;
  // Fly on until Mars's pull is negligible, so that the velocity has its final direction.
  for (let step = 0; step < 60 * 2000; step++) {
    const r = Math.hypot(ship.x, ship.y);
    if (!swingBy && r <= HANDS_OFF_DISTANCE_KM) swingBy = true;
    const subSteps = swingBy ? CONFIG.subSteps.swingBy : CONFIG.subSteps.approach;
    const scale = swingBy ? CONFIG.timeScale.swingBy : CONFIG.timeScale.approach;
    for (let i = 0; i < subSteps; i++) {
      advanceShip(ship, (FIXED_DT * scale) / subSteps, 0);
      sampledClosest = Math.min(sampledClosest, Math.hypot(ship.x, ship.y));
      if (!passed && ship.x * ship.vx + ship.y * ship.vy >= 0) {
        passed = true;
        // The same rule the game uses: the closest point of the conic through this state.
        closest = periapsisForAim(excessSpeedKmS(ship), trueAimKm(ship, 1));
      }
    }
    if (passed && Math.hypot(ship.x, ship.y) >= EXIT_DISTANCE_KM * 400) break;
  }
  // The path came straight up the screen: direction (0, -1), which atan2 calls -90 degrees.
  let turn = Math.abs(Math.atan2(ship.vy, ship.vx) + Math.PI / 2);
  if (turn > Math.PI) turn = 2 * Math.PI - turn;
  return {
    closest,
    sampledClosest,
    vInfAfter: excessSpeedKmS(ship),
    turnDeg: turn * RAD_TO_DEG,
    momentumError: Math.abs((ship.x * ship.vy - ship.y * ship.vx) / momentum - 1),
  };
}

describe('unit conversions', () => {
  it('converts kilometres and miles both ways', () => {
    expect(kmToMiles(1.609344)).toBeCloseTo(1, 12);
    expect(milesToKm(1)).toBeCloseTo(1.609344, 12);
    // The real flyby altitude as NASA published it: 2,864 miles (4,609 km).
    expect(Math.round(kmToMiles(FLIGHT.altitudeKm))).toBe(FLIGHT.altitudeMiles);
  });

  it('converts speeds', () => {
    expect(kmPerSecondToKmPerHour(1)).toBe(3600);
    expect(kmPerSecondToMph(1)).toBeCloseTo(2236.936, 3);
    expect(kmPerHourToMph(1609.344)).toBeCloseTo(1000, 9);
    // The planned flyby speed as NASA published it: 12,333 mph (19,848 km/h).
    expect(Math.round(kmPerHourToMph(FLIGHT.plannedSpeedKmh))).toBe(12_333);
  });

  it('measures altitude from the surface', () => {
    expect(altitudeKm(MARS_RADIUS_KM)).toBe(0);
    expect(altitudeKm(ATMOSPHERE_RADIUS_KM)).toBe(CONFIG.mars.atmosphereAltitudeKm);
  });
});

describe('flyby formulas', () => {
  it('aim offset and closest distance convert into each other', () => {
    for (const vInf of [3.9, 4.42, 5]) {
      for (const periapsis of [3540, 5000, 7999, 20_000, 60_000]) {
        const aim = aimForPeriapsis(vInf, periapsis);
        // Gravity focuses the path: the closest distance is always less than the aim offset.
        expect(aim).toBeGreaterThan(periapsis);
        expect(periapsisForAim(vInf, aim)).toBeCloseTo(periapsis, 6);
        expect(periapsisForAim(vInf, -aim)).toBeCloseTo(periapsis, 6);
      }
    }
    expect(periapsisForAim(4.42, 0)).toBe(0);
  });

  it('turn angle follows the textbook formula sin(turn / 2) = 1 / e', () => {
    for (const vInf of [4.1, 4.42, 4.8]) {
      for (const periapsis of [3600, 6000, 7999, 15_000]) {
        const eccentricity = 1 + (periapsis * vInf * vInf) / MU;
        const expected = 2 * Math.asin(1 / eccentricity);
        const aim = aimForPeriapsis(vInf, periapsis);
        expect(turnForAim(vInf, aim)).toBeCloseTo(expected, 10);
        expect(aimForTurn(vInf, expected)).toBeCloseTo(aim, 5);
      }
    }
  });

  it('a pass behind Mars gains speed, the mirror pass in front loses speed', () => {
    const alpha = 28.5 * DEG_TO_RAD;
    for (const turnDeg of [5, 15, 25, 40]) {
      const turn = turnDeg * DEG_TO_RAD;
      expect(boostKmS(4.42, alpha, turn, true)).toBeGreaterThan(0);
      expect(boostKmS(4.42, alpha, turn, false)).toBeLessThan(0);
    }
    // No bending, no change.
    expect(boostKmS(4.42, alpha, 0, true)).toBeCloseTo(0, 12);
  });

  it('the fast square-root version in flybyForAim agrees with the trigonometric one', () => {
    for (const [vInf, alphaDeg] of [
      [4.42, 28.5],
      [4.1, 24],
      [4.8, 31],
    ] as const) {
      const geometry = flybyGeometry(vInf, alphaDeg);
      for (const aim of [-30_000, -9000, -5500, 5400, 6500, 8632, 12_000, 25_000, 60_000]) {
        const flyby = flybyForAim(geometry, aim);
        const turn = turnForAim(vInf, aim);
        expect(flyby.turnRad).toBeCloseTo(turn, 10);
        expect(flyby.boostKmS).toBeCloseTo(
          boostKmS(vInf, alphaDeg * DEG_TO_RAD, turn, aim > 0),
          10,
        );
        expect(flyby.periapsisKm).toBeCloseTo(periapsisForAim(vInf, aim), 6);
        expect(flyby.trailing).toBe(aim > 0);
        expect(flyby.boostKmh).toBeCloseTo(flyby.boostKmS * 3600, 9);
        expect(flyby.boostMph).toBeCloseTo(kmPerSecondToMph(flyby.boostKmS), 9);
      }
    }
  });

  it('rates a flyby by its share of the best boost', () => {
    expect(starsForFraction(1)).toBe(3);
    expect(starsForFraction(0.9)).toBe(3);
    expect(starsForFraction(0.8999)).toBe(2);
    expect(starsForFraction(0.7)).toBe(2);
    expect(starsForFraction(0.6999)).toBe(1);
    expect(starsForFraction(0.4)).toBe(1);
    expect(starsForFraction(0.3999)).toBe(0);
    expect(starsForFraction(-0.5)).toBe(0);

    const geometry = flybyGeometry(4.42, 28.5);
    expect(flybyForAim(geometry, 8632).rating).toBe('three-stars');
    expect(flybyForAim(geometry, 16_000).rating).toBe('two-stars');
    expect(flybyForAim(geometry, 30_000).rating).toBe('one-star');
    expect(flybyForAim(geometry, 45_000).rating).toBe('weak-boost');
    expect(flybyForAim(geometry, -9000).rating).toBe('wrong-side');
    expect(flybyForAim(geometry, 3000).rating).toBe('atmosphere');
    expect(flybyForAim(geometry, -3000).rating).toBe('atmosphere');
    expect(flybyForAim(geometry, 0).rating).toBe('atmosphere');
    expect(flybyForAim(geometry, 3000).stars).toBe(0);
  });
});

describe('browser-independent arithmetic', () => {
  // The rules avoid Math.sin(), Math.cos() and Math.atan2(), whose last digit may
  // differ between browsers, and use their own versions instead (see sim.ts).
  it('its sine and cosine agree with Math.sin and Math.cos to 14 digits', () => {
    for (let degrees = 0; degrees <= 100; degrees += 0.37) {
      const geometry = flybyGeometry(4.42, degrees);
      expect(Math.abs(geometry.cosAlpha - Math.cos(degrees * DEG_TO_RAD))).toBeLessThan(1e-14);
      expect(Math.abs(geometry.sinAlpha - Math.sin(degrees * DEG_TO_RAD))).toBeLessThan(1e-14);
    }
  });

  it('its arc tangent agrees with Math.atan2 to 14 digits', () => {
    const m = MU / (4.42 * 4.42);
    for (const aim of [0.001, 1, 50, 800, 2192, 2193, 5296, 8632, 40_000, 1e6, 1e9]) {
      const expected = 2 * Math.atan2(m, aim);
      expect(Math.abs(turnForAim(4.42, aim) - expected)).toBeLessThan(1e-14);
      expect(turnForAim(4.42, -aim)).toBe(turnForAim(4.42, aim));
      expect(Math.abs(flybyForAim(flybyGeometry(4.42, 28.5), aim).turnRad - expected)).toBeLessThan(
        1e-14,
      );
    }
    expect(turnForAim(4.42, 0)).toBe(Math.PI);
    expect(flybyForAim(flybyGeometry(4.42, 28.5), 0).turnRad).toBe(Math.PI);
  });

  it('turn angle and aim offset convert into each other', () => {
    for (const degrees of [3, 12, 25, 45, 80, 120]) {
      const aim = aimForTurn(4.42, degrees * DEG_TO_RAD);
      expect(aim).toBeCloseTo(MU / (4.42 * 4.42) / Math.tan((degrees * DEG_TO_RAD) / 2), 6);
      expect(turnForAim(4.42, aim) * RAD_TO_DEG).toBeCloseTo(degrees, 10);
    }
  });
});

describe('the best altitude of a stage', () => {
  it('is where Mars bends the path by exactly alpha', () => {
    for (const [vInf, alphaDeg] of [
      [4.42, 28.5],
      [4.25, 27],
      [4.6, 31],
    ] as const) {
      const alphaRad = alphaDeg * DEG_TO_RAD;
      const best = bestBoostFor({ vInfKmS: vInf, alphaRad });
      expect(best.turnRad).toBeCloseTo(alphaRad, 12);
      expect(best.altitudeKm).toBeGreaterThan(CONFIG.mars.atmosphereAltitudeKm);
      // Leaving along Mars's own direction: the two speeds simply add up.
      const before = Math.sqrt(
        vInf * vInf +
          CONFIG.mars.orbitalSpeedKmS ** 2 +
          2 * vInf * CONFIG.mars.orbitalSpeedKmS * Math.cos(alphaRad),
      );
      expect(best.boostKmS).toBeCloseTo(vInf + CONFIG.mars.orbitalSpeedKmS - before, 10);
    }
  });

  it('beats every other altitude: closer bends too far, farther bends too little', () => {
    const geometry = flybyGeometry(4.42, 28.5);
    const best = bestBoostFor({ vInfKmS: 4.42, alphaRad: 28.5 * DEG_TO_RAD });
    expect(flybyForAim(geometry, best.aimKm).fraction).toBeCloseTo(1, 9);
    let previous = Number.NEGATIVE_INFINITY;
    // Coming in from far out the boost rises all the way to the best aim...
    for (let aim = 80_000; aim >= best.aimKm; aim -= 500) {
      const boost = flybyForAim(geometry, aim).boostKmS;
      expect(boost).toBeGreaterThan(previous);
      previous = boost;
    }
    // ...and falls again on the way down to the atmosphere.
    previous = best.boostKmS;
    for (
      let aim = best.aimKm - 250;
      aim > aimForPeriapsis(4.42, ATMOSPHERE_RADIUS_KM);
      aim -= 250
    ) {
      const boost = flybyForAim(geometry, aim).boostKmS;
      expect(boost).toBeLessThan(previous);
      previous = boost;
    }
  });

  it('stays clear of the atmosphere for every stage the game can draw', () => {
    for (let stageNumber = 1; stageNumber <= 5; stageNumber++) {
      for (let seed = 1; seed <= 300; seed++) {
        const stage = createStage(seed, stageNumber, 1 + (seed % 3), false);
        expect(stage.bestAltitudeKm).toBeGreaterThan(1500);
        expect(stage.bestAimKm).toBeGreaterThan(stage.atmosphereAimKm + 1500);
      }
    }
  });

  it('aimBands() marks exactly where the star ratings change', () => {
    const stage = { vInfKmS: 4.42, alphaRad: 28.5 * DEG_TO_RAD };
    const geometry = flybyGeometry(4.42, 28.5);
    const bands = aimBands(stage);
    expect(bands.atmosphereKm).toBeCloseTo(aimForPeriapsis(4.42, ATMOSPHERE_RADIUS_KM), 6);
    expect(bands.bestKm).toBeCloseTo(bestBoostFor(stage).aimKm, 6);
    expect(flybyForAim(geometry, bands.threeStarsFarKm).fraction).toBeCloseTo(0.9, 6);
    expect(flybyForAim(geometry, bands.threeStarsNearKm).fraction).toBeCloseTo(0.9, 6);
    expect(flybyForAim(geometry, bands.twoStarsFarKm).fraction).toBeCloseTo(0.7, 6);
    expect(flybyForAim(geometry, bands.twoStarsNearKm).fraction).toBeCloseTo(0.7, 6);
    expect(flybyForAim(geometry, bands.oneStarFarKm).fraction).toBeCloseTo(0.4, 6);
    // On the near side the one-star band reaches down to the atmosphere limit here.
    expect(bands.oneStarNearKm).toBe(bands.atmosphereKm);
    expect(flybyForAim(geometry, bands.atmosphereKm + 1).fraction).toBeGreaterThan(0.4);
    // The bands are nested.
    expect(bands.oneStarFarKm).toBeGreaterThan(bands.twoStarsFarKm);
    expect(bands.twoStarsFarKm).toBeGreaterThan(bands.threeStarsFarKm);
    expect(bands.threeStarsFarKm).toBeGreaterThan(bands.bestKm);
    expect(bands.bestKm).toBeGreaterThan(bands.threeStarsNearKm);
    expect(bands.threeStarsNearKm).toBeGreaterThan(bands.twoStarsNearKm);
  });
});

describe('flight day: the real flyby of May 15, 2026', () => {
  const geometry = flybyGeometry(FLIGHT.vInfKmS, FLIGHT.alphaDeg);
  const realAim = aimForPeriapsis(FLIGHT.vInfKmS, MARS_RADIUS_KM + FLIGHT.altitudeKm);
  const real = flybyForAim(geometry, realAim);

  it('at 4,609 km the path is bent by about 25 degrees (measured: 24.8)', () => {
    expect(real.altitudeKm).toBeCloseTo(FLIGHT.altitudeKm, 6);
    expect(real.turnRad * RAD_TO_DEG).toBeGreaterThan(24);
    expect(real.turnRad * RAD_TO_DEG).toBeLessThan(26);
  });

  it('gives the real +1,000 mph within 5 % (measured: +1,004 mph, +1,615 km/h)', () => {
    expect(real.boostMph).toBeGreaterThan(FLIGHT.boostMph * 0.95);
    expect(real.boostMph).toBeLessThan(FLIGHT.boostMph * 1.05);
    expect(Math.round(real.boostMph)).toBe(1004);
    expect(Math.round(real.boostKmh)).toBe(1615);
    expect(real.stars).toBe(3);
  });

  it('matches the planned speed at closest approach within 1 % (19,848 km/h at 4,500 km)', () => {
    const plannedAim = aimForPeriapsis(FLIGHT.vInfKmS, MARS_RADIUS_KM + FLIGHT.plannedAltitudeKm);
    const planned = flybyForAim(geometry, plannedAim);
    const speedKmh = kmPerSecondToKmPerHour(planned.periapsisSpeedKmS);
    expect(Math.abs(speedKmh / FLIGHT.plannedSpeedKmh - 1)).toBeLessThan(0.01);
  });

  it('is what stage 5 uses, with the real altitude as the target', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const stage = createStage(seed, 5, 1, false);
      expect(stage.id).toBe('flight-day');
      expect(stage.vInfKmS).toBe(FLIGHT.vInfKmS);
      expect(stage.alphaDeg).toBe(FLIGHT.alphaDeg);
      expect(stage.targetAltitudeKm).toBe(FLIGHT.altitudeKm);
      expect(stage.targetAimKm).toBeCloseTo(realAim, 6);
      expect(flybyForAim(stage, stage.targetAimKm).stars).toBe(3);
    }
  });
});

describe('shipOnApproach', () => {
  it('puts the ship on the requested path: right distance, speed and aim', () => {
    for (const vInf of [4.1, 4.42, 4.8]) {
      for (const aimX of [-50_000, -9000, -400, -1, 0, 0.5, 300, 7000, 45_000]) {
        const ship = shipOnApproach(vInf, aimX, 200_000);
        expect(Math.hypot(ship.x, ship.y)).toBeCloseTo(200_000, 6);
        expect(excessSpeedKmS(ship)).toBeCloseTo(vInf, 9);
        // Inbound, coming up the screen.
        expect(ship.vy).toBeLessThan(0);
        expect(ship.y).toBeGreaterThan(0);
        // marsSide 1 means Mars travels right, so "behind Mars" is the left (negative x).
        expect(trueAimKm(ship, 1)).toBeCloseTo(-aimX, 5);
        expect(trueAimKm(ship, -1)).toBeCloseTo(aimX, 5);
      }
    }
  });

  it('comes straight up the screen when seen from far away', () => {
    const far = shipOnApproach(4.42, -9000, 5e8);
    expect(far.vx / far.vy).toBeCloseTo(0, 5);
    expect(far.x).toBeCloseTo(-9000, 0);
  });
});

describe('integrator against the exact two-body solution', () => {
  // MEASURED with the game's own step sizes (1/60 s; 2 sub-steps on approach, 8 near Mars):
  // closest approach within 0.0003 % of the exact value (0.0008 % for the raw sampled
  // positions), turn angle within 0.0004 degrees, speed far from Mars within 0.00002 %.
  // With a single sub-step near Mars the closest approach would still be within 0.02 %.
  const cases: readonly (readonly [vInf: number, aimX: number])[] = [
    [4.42, -8632],
    [4.42, 9953],
    [4.42, -5400],
    [4.1, -6000],
    [4.8, 5300],
    [4.42, -20_000],
    [4.3, 41_000],
  ];

  it('closest approach is within 0.5 % (in fact far closer) for every kind of pass', () => {
    let worst = 0;
    for (const [vInf, aimX] of cases) {
      const exact = periapsisForAim(vInf, aimX);
      const flown = flyBallistic(vInf, aimX, 200_000);
      const error = Math.abs(flown.closest / exact - 1);
      worst = Math.max(worst, error);
      expect(error).toBeLessThan(0.005);
      // Even the raw sampled positions come that close.
      expect(Math.abs(flown.sampledClosest / exact - 1)).toBeLessThan(0.005);
    }
    expect(worst).toBeLessThan(1e-5);
  });

  it('keeps the speed far from Mars, the angular momentum and the turn angle', () => {
    for (const [vInf, aimX] of cases) {
      const flown = flyBallistic(vInf, aimX, 200_000);
      expect(Math.abs(flown.vInfAfter / vInf - 1)).toBeLessThan(1e-6);
      expect(flown.momentumError).toBeLessThan(1e-9);
      expect(Math.abs(flown.turnDeg - turnForAim(vInf, aimX) * RAD_TO_DEG)).toBeLessThan(0.005);
    }
  });

  it('the game reports the predicted closest approach when nobody steers', () => {
    // Stage 3 starts on a collision course; stage 2 gives a clean (wrong-side) pass.
    for (let seed = 1; seed <= 25; seed++) {
      const sim = new GravityAssistSim(seed, { relaxed: seed % 2 === 0 });
      // Get to stage 2 the honest way would need a pilot; a wrong-side pass of stage 1's
      // geometry does the same job: flip the ship to the front side.
      const stage = sim.state.stage;
      shipOnApproach(
        stage.vInfKmS,
        stage.marsSide * stage.bestAimKm,
        stage.startDistanceKm,
        sim.state.ship,
      );
      const predicted = predictFlyby(sim.state).periapsisKm;
      let reported = 0;
      for (let step = 0; step < 60 * 60 && sim.state.phase !== 'result'; step++) {
        for (const event of sim.step(NEUTRAL, FIXED_DT)) {
          if (event.type === 'closest-approach') reported = event.altitudeKm + MARS_RADIUS_KM;
        }
      }
      expect(Math.abs(reported / predicted - 1)).toBeLessThan(0.005);
      expect(Math.abs(reported / predicted - 1)).toBeLessThan(1e-5);
    }
  });
});

describe('the steering engine', () => {
  it('turns the path without changing the speed', () => {
    const ship = shipOnApproach(4.42, -40_000, 200_000);
    const before = excessSpeedKmS(ship);
    const aimBefore = trueAimKm(ship, 1);
    for (let i = 0; i < 400; i++) advanceShip(ship, 15, CONFIG.thrust.accelKmS2);
    expect(Math.abs(excessSpeedKmS(ship) / before - 1)).toBeLessThan(1e-7);
    // Pushing right while Mars is ahead moves the aim point to the right:
    // with Mars travelling right (side 1) that is towards and past the planet.
    expect(trueAimKm(ship, 1)).toBeLessThan(aimBefore - 10_000);
  });

  it('moves the aim in proportion to the distance still to fly', () => {
    const far = shipOnApproach(4.42, -20_000, 200_000);
    const near = shipOnApproach(4.42, -20_000, 50_000);
    const farBefore = trueAimKm(far, 1);
    const nearBefore = trueAimKm(near, 1);
    for (let i = 0; i < 20; i++) {
      advanceShip(far, 15, CONFIG.thrust.accelKmS2);
      advanceShip(near, 15, CONFIG.thrust.accelKmS2);
    }
    const farShift = farBefore - trueAimKm(far, 1);
    const nearShift = nearBefore - trueAimKm(near, 1);
    // Four times the distance: about four times the effect of the same push.
    expect(farShift / nearShift).toBeGreaterThan(3.5);
    expect(farShift / nearShift).toBeLessThan(4.6);
  });

  it('is about 2,200 times stronger than the real one (a gameplay value, stated openly)', () => {
    // Real: up to 250 millinewtons on a 2,747 kg spacecraft (fact sheet values).
    expect(thrustExaggeration()).toBeGreaterThan(2000);
    expect(thrustExaggeration()).toBeLessThan(2400);
  });

  it('thrustHoursForAimShift() predicts the cost of a correction within 5 %', () => {
    for (const shift of [5000, 15_000, 30_000]) {
      const ship = shipOnApproach(4.42, -45_000, 200_000);
      const speed = Math.hypot(ship.vx, ship.vy);
      const toGo = -(ship.x * ship.vx + ship.y * ship.vy) / speed;
      const predicted = thrustHoursForAimShift(shift, toGo, speed, 4.42);
      const start = trueAimKm(ship, 1);
      let seconds = 0;
      while (start - trueAimKm(ship, 1) < shift && seconds < 40_000) {
        advanceShip(ship, 5, CONFIG.thrust.accelKmS2);
        seconds += 5;
      }
      expect(Math.abs(seconds / 3600 / predicted - 1)).toBeLessThan(0.05);
    }
    // Far too much for the distance left: cannot be done at all.
    expect(thrustHoursForAimShift(40_000, 40_000, 4.6, 4.42)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('predicted paths for drawing', () => {
  const points: number[] = [];

  it('the true path starts at the ship, dips to the closest point and leaves to the exit distance', () => {
    const sim = new GravityAssistSim(7, { relaxed: false });
    const stage = sim.state.stage;
    shipOnApproach(stage.vInfKmS, -stage.marsSide * stage.bestAimKm, 200_000, sim.state.ship);
    const count = samplePredictedPath(sim.state, points, 64);
    expect(count).toBe(64);
    expect(points[0]).toBe(sim.state.ship.x);
    expect(points[1]).toBe(sim.state.ship.y);
    let closest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < count; i++) {
      closest = Math.min(closest, Math.hypot(points[i * 2] as number, points[i * 2 + 1] as number));
    }
    const exact = predictFlyby(sim.state).periapsisKm;
    expect(closest).toBeGreaterThanOrEqual(exact - 1e-6);
    expect(closest).toBeLessThan(exact * 1.01);
    const lastX = points[(count - 1) * 2] as number;
    const lastY = points[(count - 1) * 2 + 1] as number;
    expect(Math.hypot(lastX, lastY)).toBeCloseTo(EXIT_DISTANCE_KM, 3);
    // Bent towards Mars's direction of travel: the pass was behind the planet.
    expect(lastX * stage.marsSide).toBeGreaterThan(0);
  });

  it('a path that hits Mars ends on the ground', () => {
    const sim = new GravityAssistSim(7, { relaxed: false });
    shipOnApproach(4.42, 2500, 200_000, sim.state.ship);
    const count = samplePredictedPath(sim.state, points, 32);
    const last = Math.hypot(
      points[(count - 1) * 2] as number,
      points[(count - 1) * 2 + 1] as number,
    );
    expect(last).toBeCloseTo(MARS_RADIUS_KM, 3);

    shipOnApproach(4.42, 0, 200_000, sim.state.ship);
    expect(samplePredictedPath(sim.state, points, 32)).toBe(2);
    expect(Math.hypot(points[2] as number, points[3] as number)).toBeCloseTo(MARS_RADIUS_KM, 6);
  });

  it('the shown path passes Mars at the estimated aim, and the ribbon edges on either side', () => {
    const sim = new GravityAssistSim(11, { relaxed: false });
    const state = sim.state;
    const closestOf = (offset: number): number => {
      const count = sampleDisplayedPath(state, points, 200, offset);
      let closest = Number.POSITIVE_INFINITY;
      for (let i = 0; i < count; i++) {
        closest = Math.min(
          closest,
          Math.hypot(points[i * 2] as number, points[i * 2 + 1] as number),
        );
      }
      return closest;
    };
    const shown = periapsisForAim(state.stage.vInfKmS, state.estimate.aimKm);
    expect(Math.abs(closestOf(0) / shown - 1)).toBeLessThan(0.002);
    const half = state.estimate.halfWidthKm;
    expect(half).toBeGreaterThan(0);
    const inner = periapsisForAim(state.stage.vInfKmS, state.estimate.aimKm - half);
    const outer = periapsisForAim(state.stage.vInfKmS, state.estimate.aimKm + half);
    expect(Math.abs(closestOf(-half) / inner - 1)).toBeLessThan(0.002);
    expect(Math.abs(closestOf(half) / outer - 1)).toBeLessThan(0.002);
    expect(points[0]).toBe(state.ship.x);
    expect(points[1]).toBe(state.ship.y);
  });

  it('closestPointForAim() places the target marker behind Mars at the right distance', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const sim = new GravityAssistSim(seed, { relaxed: false });
      const stage = sim.state.stage;
      const point = closestPointForAim(sim.state, stage.targetAimKm);
      expect(Math.hypot(point.x, point.y)).toBeCloseTo(
        periapsisForAim(stage.vInfKmS, stage.targetAimKm),
        3,
      );
      const travel = marsTravelDirection(stage);
      // Behind Mars: on the side the planet is moving away from.
      expect(point.x * travel.x + point.y * travel.y).toBeLessThan(0);
      const front = closestPointForAim(sim.state, -stage.targetAimKm);
      expect(front.x * stage.marsSide).toBeGreaterThan(0);
    }
  });

  it('every drawing helper gives finite numbers in every phase of a session', () => {
    const path: number[] = [];
    const point = { x: 0, y: 0 };
    for (const [seed, policy] of [
      [3, 'casual'],
      [4, 'careless'],
      [5, 'expert'],
      [6, 'idle'],
    ] as const) {
      const sim = new GravityAssistSim(seed, { relaxed: seed % 2 === 0 });
      const bot = createBot(policy, seed);
      const state = sim.state;
      const phases = new Set<string>();
      for (let step = 0; step < 300 * 60 && state.phase !== 'done'; step++) {
        sim.step(bot(sim), FIXED_DT);
        if (step % 7 !== 0) continue;
        phases.add(state.phase);
        const half = state.estimate.halfWidthKm;
        const counts = [
          samplePredictedPath(state, path, 24),
          sampleDisplayedPath(state, path, 24, 0),
          sampleDisplayedPath(state, path, 24, -half),
          sampleDisplayedPath(state, path, 24, half),
        ];
        for (const count of counts) {
          expect(count).toBeGreaterThanOrEqual(1);
          expect(count).toBeLessThanOrEqual(24);
        }
        const last = counts[3] as number;
        for (let i = 0; i < last * 2; i++) expect(Number.isFinite(path[i])).toBe(true);
        closestPointForAim(state, state.stage.targetAimKm, point);
        expect(Number.isFinite(point.x + point.y)).toBe(true);
        closestPointForAim(state, state.estimate.aimKm, point);
        expect(Number.isFinite(point.x + point.y)).toBe(true);
        const bands = aimBands(state.stage);
        expect(bands.oneStarFarKm).toBeGreaterThan(bands.bestKm);
        expect(Number.isFinite(predictFlyby(state).boostKmh)).toBe(true);
      }
      expect(phases.has('approach')).toBe(true);
      expect(phases.has('result')).toBe(true);
    }
  });

  it("marsTravelDirection() is a unit vector at the stage's angle from straight up", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const stage = createStage(seed, 1 + (seed % 5), 1, false);
      const travel = marsTravelDirection(stage);
      expect(Math.hypot(travel.x, travel.y)).toBeCloseTo(1, 12);
      // Straight up the screen is (0, -1).
      expect(Math.acos(-travel.y) * RAD_TO_DEG).toBeCloseTo(stage.alphaDeg, 9);
      expect(Math.sign(travel.x)).toBe(stage.marsSide);
    }
  });
});
