import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { CONFIG } from '../logic/config';
import {
  type ClueId,
  createInput,
  type Orbit,
  OrbitOpsSim,
  previewBlock,
  REAL_MISSION_ORDER,
  type State,
} from '../logic/sim';
import { playScript } from '../logic/simulate';
import {
  availability,
  CLUE_TEXT,
  flownOrder,
  flyText,
  gainsText,
  listOf,
  matchesRealOrder,
  monthsLabel,
  objectiveText,
  outcomeStats,
  pointsLabel,
  rejectText,
  sceneLabel,
  statusParts,
  statusText,
  storySupport,
  timelineCellLabel,
  unlockText,
} from './model';

/** A session of seed 1 that has just started (decision of block 1). */
function fresh(seed = 1): OrbitOpsSim {
  const sim = new OrbitOpsSim(seed, { relaxed: false });
  sim.step(createInput(), FIXED_DT);
  return sim;
}

/** Plays a list of orbits block by block and stops at the next decision. */
function playedThrough(orbits: readonly Orbit[], seed = 1): OrbitOpsSim {
  const sim = fresh(seed);
  const input = createInput();
  for (const orbit of orbits) {
    input.chooseOrbit = orbit;
    sim.step(input, FIXED_DT);
    input.chooseOrbit = null;
    while (sim.state.phase === 'busy') sim.step(input, FIXED_DT);
  }
  return sim;
}

describe('calendar and labels', () => {
  it('names the months of a block, also across a new year', () => {
    expect(monthsLabel(0)).toBe('Aug–Sep 2029');
    expect(monthsLabel(2)).toBe('Dec 2029–Jan 2030');
    expect(monthsLabel(12)).toBe('Aug–Sep 2031');
  });

  it('lists gains and items in the content format', () => {
    expect(gainsText({ maps: 30, elements: 0, gravity: 14, magnetism: 12 })).toBe(
      'Maps +30, Gravity +14, Magnetism +12',
    );
    expect(gainsText({ maps: 0, elements: 0, gravity: 0, magnetism: 0 })).toBeNull();
    expect(listOf(['A', 'B', 'D'])).toBe('A, B, D');
    expect(unlockText([])).toBeNull();
    expect(unlockText(['B'])).toContain('B');
    expect(unlockText(['C', 'D'])).toMatch(/C.*D/);
  });

  it('counts clues in words', () => {
    expect(pointsLabel(0)).toMatch(/^No clues$/);
    expect(pointsLabel(1)).toMatch(/^1 clue$/);
    expect(pointsLabel(3)).toMatch(/^3 clues$/);
  });

  it('has a title and a line for every finding', () => {
    for (const text of Object.values(CLUE_TEXT)) {
      expect(text.title.length).toBeGreaterThan(0);
      expect(text.text.length).toBeGreaterThan(0);
    }
  });
});

describe('what the planner says', () => {
  it('opens with only orbit A: the others are locked by the gravity gate', () => {
    const state = fresh().state;
    expect(availability(state, 'A')).toBe('ok');
    expect(availability(state, 'B')).toBe('locked');
    expect(availability(state, 'D')).toBe('locked');
    const preview = previewBlock(state, 'B');
    expect(statusText(state, 'B', preview, null)).toContain(`${CONFIG.orbits.gravityGate.B}%`);
    expect(flyText(state, 'B', null)).toEqual({ label: 'Orbit B locked', enabled: false });
    expect(flyText(state, 'A', null)).toEqual({ label: 'Fly orbit A', enabled: true });
    expect(objectiveText(state)).toBe('Block 1 of 13 · pick an orbit');
    expect(rejectText(state, 'orbit-locked', 'C')).toContain('C');
  });

  it('explains the cost of a move and the dark season', () => {
    // Seed 1: A, then B for blocks 2 and 3; block 4 is in the dark (40% lit).
    const state = playedThrough(['A', 'B', 'B']).state;
    expect(state.block).toBe(3);
    const toD = statusText(state, 'D', previewBlock(state, 'D'), null);
    expect(toD).toContain('2 xenon');
    expect(toD).toContain('50%');
    const stayB = statusText(state, 'B', previewBlock(state, 'B'), null);
    expect(stayB).toContain('no xenon');
    expect(stayB).toContain('40%');
    // The warning about the light is a separate note, which the planner marks with a moon.
    const parts = statusParts(state, 'B', previewBlock(state, 'B'), null);
    expect(parts.main).toContain('no xenon');
    expect(parts.kind).toBe('dark');
    expect(parts.note).toContain('40%');
  });

  it('describes a playing block and plans the next one', () => {
    const sim = playedThrough(['A']);
    const input = createInput();
    input.chooseOrbit = 'B';
    sim.step(input, FIXED_DT);
    const state = sim.state;
    expect(state.phase).toBe('busy');
    expect(flyText(state, 'B', null).enabled).toBe(false);
    expect(statusText(state, 'B', previewBlock(state, 'B'), null)).toContain('block 2');
    expect(availability(state, 'D')).not.toBe('ok');
    expect(sceneLabel(state, 1)).toContain('block 2');
    expect(timelineCellLabel(state, 0)).toContain('Flown in orbit A');
  });
});

describe('the plan as a whole', () => {
  it('recognises the real mission order and fills the outcome stats', () => {
    const sim = new OrbitOpsSim(1, { relaxed: false });
    playScript(sim, REAL_MISSION_ORDER, 'mixed');
    const state = sim.state as State;
    expect(flownOrder(state)).toEqual(['A', 'B', 'D', 'C', 'B']);
    expect(matchesRealOrder(state)).toBe(true);
    const stats = outcomeStats(state);
    expect(stats.length).toBeLessThanOrEqual(5);
    expect(stats[0]?.value).toBe('A, B, D, C, B');
    expect(stats.some((line) => line.value === 'A mix that needs a new story')).toBe(true);
  });

  it('says which clues point to which story', () => {
    const clues: Record<'maps' | 'elements' | 'gravity' | 'magnetism', ClueId | null> = {
      maps: 'maps.patchwork',
      elements: 'elements.unlike-core',
      gravity: 'gravity.porous',
      magnetism: null,
    };
    expect(storySupport(clues)).toEqual({
      core: [],
      unmelted: ['elements'],
      mixed: ['maps', 'gravity'],
    });
  });
});
