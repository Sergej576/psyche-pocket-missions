import { describe, expect, it } from 'vitest';
import {
  createGlobeView,
  makePatch,
  nightStops,
  outlineRadius,
  patchFacing,
  setGlobeView,
  tracePatch,
} from './globe';
import { FakePath2D } from './test-support';

/** A fake path typed as the real thing, plus a way to read back its points. */
function fakePath(): { path: CanvasPath; points(): Array<[number, number]>; commands(): string[] } {
  const fake = new FakePath2D();
  return {
    path: fake as unknown as CanvasPath,
    // The on-curve end point of every command that has one.
    points: () =>
      fake.commands
        .filter((command) => command.length >= 3)
        .map((command) => [
          command[command.length - 2] as number,
          command[command.length - 1] as number,
        ]),
    commands: () => fake.commands.map((command) => command[0]),
  };
}

describe('setGlobeView', () => {
  it('gives a ball a circular outline whatever its orientation', () => {
    const view = createGlobeView();
    for (const spin of [0, 1, 2.5, -4]) {
      setGlobeView(view, spin, 0.4, 1, 1, 1);
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2;
        expect(outlineRadius(view, Math.cos(angle), Math.sin(angle))).toBeCloseTo(1, 9);
      }
    }
  });

  it('shows the long and the short axis of an ellipsoid seen from its equator', () => {
    const view = createGlobeView();
    setGlobeView(view, 0, 0, 1, 0.8, 0.6);
    expect(outlineRadius(view, 1, 0)).toBeCloseTo(1, 9);
    expect(outlineRadius(view, 0, 1)).toBeCloseTo(0.6, 9);
    // A quarter turn later the middle axis lies across the screen.
    setGlobeView(view, Math.PI / 2, 0, 1, 0.8, 0.6);
    expect(outlineRadius(view, 1, 0)).toBeCloseTo(0.8, 9);
    expect(outlineRadius(view, 0, 1)).toBeCloseTo(0.6, 9);
  });

  it('faces longitude -90 degrees towards the viewer at spin 0 and moves features to the right', () => {
    const view = createGlobeView();
    const facingViewer = makePatch(-90, 0, 0.1);
    const farSide = makePatch(90, 0, 0.1);
    setGlobeView(view, 0, 0, 1, 1, 1);
    expect(patchFacing(facingViewer, view)).toBeCloseTo(1, 9);
    expect(patchFacing(farSide, view)).toBeCloseTo(-1, 9);
    // Screen x of the patch centre grows as the body spins.
    const screenX = (): number => view.xx * facingViewer.cx + view.xy * facingViewer.cy;
    const before = screenX();
    setGlobeView(view, 0.3, 0, 1, 1, 1);
    expect(screenX()).toBeGreaterThan(before);
  });

  it('is periodic: a full turn brings every number back', () => {
    const a = createGlobeView();
    const b = createGlobeView();
    setGlobeView(a, 0.7, 0.4, 0.95, 0.79, 0.64);
    setGlobeView(b, 0.7 + Math.PI * 2, 0.4, 0.95, 0.79, 0.64);
    for (const key of Object.keys(a) as Array<keyof typeof a>) {
      expect(b[key]).toBeCloseTo(a[key], 9);
    }
  });
});

describe('makePatch', () => {
  it('puts the centre and every rim point on the unit ball', () => {
    const patch = makePatch(40, -25, 0.3, { stretch: 1.5, turn: 30, wobble: [0.2, 10, 0.1, 80] });
    expect(Math.hypot(patch.cx, patch.cy, patch.cz)).toBeCloseTo(1, 9);
    expect(patch.rim.length).toBe(20 * 3);
    for (let i = 0; i < patch.rim.length; i += 3) {
      const length = Math.hypot(
        patch.rim[i] as number,
        patch.rim[i + 1] as number,
        patch.rim[i + 2] as number,
      );
      expect(length).toBeCloseTo(1, 5);
    }
  });

  it('keeps a round patch at its angular radius from the centre', () => {
    const patch = makePatch(10, 20, 0.25, { points: 16 });
    for (let i = 0; i < patch.rim.length; i += 3) {
      const cosine =
        (patch.rim[i] as number) * patch.cx +
        (patch.rim[i + 1] as number) * patch.cy +
        (patch.rim[i + 2] as number) * patch.cz;
      expect(Math.acos(cosine)).toBeCloseTo(0.25, 4);
    }
  });

  it('works on the poles and limits the number of rim points', () => {
    const pole = makePatch(0, 90, 0.2);
    expect(pole.cz).toBeCloseTo(1, 9);
    for (const value of pole.rim) expect(Number.isFinite(value)).toBe(true);
    expect(makePatch(0, 0, 0.1, { points: 3 }).rim.length).toBe(6 * 3);
    expect(makePatch(0, 0, 0.1, { points: 500 }).rim.length).toBe(40 * 3);
  });

  it('is deterministic', () => {
    const a = makePatch(123, -45, 0.3, { wobble: [0.2, 50] });
    const b = makePatch(123, -45, 0.3, { wobble: [0.2, 50] });
    expect(Array.from(b.rim)).toEqual(Array.from(a.rim));
  });
});

describe('tracePatch', () => {
  it('traces a closed, smooth shape for a patch that faces the viewer', () => {
    const view = createGlobeView();
    setGlobeView(view, 0, 0, 1, 1, 1);
    const fake = fakePath();
    expect(tracePatch(fake.path, makePatch(-90, 0, 0.3), view, 100)).toBe(true);
    const commands = fake.commands();
    expect(commands[0]).toBe('moveTo');
    expect(commands[commands.length - 1]).toBe('closePath');
    expect(commands.filter((name) => name === 'quadraticCurveTo')).toHaveLength(20);
    // A round patch in the middle of the disc: all points near 100 * sin(0.3) from the centre.
    for (const [x, y] of fake.points()) {
      expect(Math.hypot(x, y)).toBeGreaterThan(26);
      expect(Math.hypot(x, y)).toBeLessThan(31);
    }
  });

  it('adds nothing for a patch on the far side', () => {
    const view = createGlobeView();
    setGlobeView(view, 0, 0, 1, 1, 1);
    const fake = fakePath();
    expect(tracePatch(fake.path, makePatch(90, 0, 0.3), view, 100)).toBe(false);
    expect(fake.commands()).toHaveLength(0);
  });

  it('pushes the hidden part of a patch on the edge beyond the outline', () => {
    const view = createGlobeView();
    setGlobeView(view, 0, 0, 1, 1, 1);
    const fake = fakePath();
    // Centred exactly on the right-hand edge of the disc: half of it is hidden.
    expect(tracePatch(fake.path, makePatch(0, 0, 0.3), view, 100)).toBe(true);
    const radii = fake.points().map(([x, y]) => Math.hypot(x, y));
    expect(radii.some((radius) => radius > 110)).toBe(true);
    expect(radii.some((radius) => radius <= 100.5)).toBe(true);
    // More points than the rim has: the two crossings of the edge were added.
    expect(fake.commands().filter((name) => name === 'quadraticCurveTo')).toHaveLength(22);
  });

  it('flattens a patch near the edge of the disc (foreshortening)', () => {
    const view = createGlobeView();
    const width = (longitude: number): number => {
      setGlobeView(view, 0, 0, 1, 1, 1);
      const fake = fakePath();
      tracePatch(fake.path, makePatch(longitude, 0, 0.1), view, 100);
      const xs = fake.points().map(([x]) => x);
      return Math.max(...xs) - Math.min(...xs);
    };
    // Facing the viewer the patch is as wide as it is tall; 70 degrees round it is much narrower.
    expect(width(-20)).toBeLessThan(width(-90) * 0.5);
  });

  it('moves and resizes the visible shape about its own centre', () => {
    const view = createGlobeView();
    setGlobeView(view, 0, 0, 1, 1, 1);
    const patch = makePatch(-90, 0, 0.3);
    const plain = fakePath();
    const changed = fakePath();
    tracePatch(plain.path, patch, view, 100);
    tracePatch(changed.path, patch, view, 100, 5, -3, 0.5);
    const a = plain.points();
    const b = changed.points();
    expect(b).toHaveLength(a.length);
    a.forEach(([x, y], i) => {
      expect(b[i]?.[0]).toBeCloseTo(x * 0.5 + 5, 6);
      expect(b[i]?.[1]).toBeCloseTo(y * 0.5 - 3, 6);
    });
  });
});

describe('nightStops', () => {
  it('fades from clear to the night colour, and the other way round for a crescent', () => {
    const stops = nightStops('#102030', 0.8);
    expect(stops.outside[0]).toEqual([0, 'rgba(16, 32, 48, 0)']);
    expect(stops.outside[stops.outside.length - 1]).toEqual([1, 'rgba(16, 32, 48, 0.8)']);
    expect(stops.inside[0]).toEqual([0, 'rgba(16, 32, 48, 0.8)']);
    expect(stops.inside[stops.inside.length - 1]).toEqual([1, 'rgba(16, 32, 48, 0)']);
    const offsets = stops.outside.map((stop) => stop[0]);
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
  });
});
