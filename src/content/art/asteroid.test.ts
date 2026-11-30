import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawPsyche, PSYCHE_DAY_SECONDS, PSYCHE_SIZE_KM, psycheOutlinePath } from './asteroid';
import {
  createFakeContext,
  FakePath2D,
  FORBIDDEN_CANVAS_FEATURES,
  installFakeCanvas,
  isBalanced,
} from './test-support';

afterEach(() => {
  vi.unstubAllGlobals();
});

const TAU = Math.PI * 2;

/** Width and height of an outline's bounding box. */
function extent(points: Float32Array): { width: number; height: number; reach: number } {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let reach = 0;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i] as number;
    const y = points[i + 1] as number;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    reach = Math.max(reach, Math.hypot(x, y));
  }
  return { width: maxX - minX, height: maxY - minY, reach };
}

describe('psycheOutlinePath', () => {
  it('loops seamlessly: spin 0 and spin 2 PI give the same outline', () => {
    const start = psycheOutlinePath(100, 0).points;
    const end = psycheOutlinePath(100, TAU).points;
    expect(end.length).toBe(start.length);
    for (let i = 0; i < start.length; i++) {
      expect(end[i]).toBeCloseTo(start[i] as number, 3);
    }
    // And so do any two spins a whole number of turns apart.
    const a = psycheOutlinePath(100, 1.234).points;
    const b = psycheOutlinePath(100, 1.234 - 3 * TAU).points;
    for (let i = 0; i < a.length; i++) expect(b[i]).toBeCloseTo(a[i] as number, 3);
  });

  it('is deterministic: two calls give exactly the same path data', () => {
    for (const spin of [0, 0.5, 2, 4.4]) {
      const first = psycheOutlinePath(120, spin);
      const second = psycheOutlinePath(120, spin);
      expect(Array.from(second.points)).toEqual(Array.from(first.points));
    }
  });

  it('changes smoothly with the spin, without jumps', () => {
    let previous = psycheOutlinePath(100, 0).points;
    for (let step = 1; step <= 200; step++) {
      const next = psycheOutlinePath(100, (step / 200) * TAU).points;
      for (let i = 0; i < next.length; i++) {
        expect(Math.abs((next[i] as number) - (previous[i] as number))).toBeLessThan(2.5);
      }
      previous = next;
    }
  });

  it('scales with the radius, which is the half-length of the long axis', () => {
    const small = psycheOutlinePath(50, 0.8).points;
    const large = psycheOutlinePath(200, 0.8).points;
    for (let i = 0; i < small.length; i++) {
      expect(large[i]).toBeCloseTo((small[i] as number) * 4, 3);
    }
    // Over a whole turn the body never reaches much beyond the radius ...
    let longest = 0;
    let widest = 0;
    for (let step = 0; step < 64; step++) {
      const size = extent(psycheOutlinePath(100, (step / 64) * TAU).points);
      longest = Math.max(longest, size.reach);
      widest = Math.max(widest, size.width);
    }
    expect(longest).toBeLessThan(108);
    // ... and seen side-on it is about two radii wide.
    expect(widest).toBeGreaterThan(184);
    expect(widest).toBeLessThan(212);
  });

  it('is a potato, not a ball: clearly wider than high, with broad and narrow aspects', () => {
    const widths: number[] = [];
    for (let step = 0; step < 64; step++) {
      const size = extent(psycheOutlinePath(100, (step / 64) * TAU).points);
      widths.push(size.width);
      // Never circular: always clearly wider than high.
      expect(size.width / size.height).toBeGreaterThan(1.1);
      expect(size.width / size.height).toBeLessThan(1.75);
    }
    // The silhouette changes as it turns: the broad aspect is noticeably wider.
    const broad = Math.max(...widths);
    const narrow = Math.min(...widths);
    expect(broad / narrow).toBeGreaterThan(1.1);
    expect(broad / narrow).toBeLessThan(1.45);
    // The real ratio of the long to the middle axis is 279 : 232 = 1.2.
    expect(PSYCHE_SIZE_KM.long / PSYCHE_SIZE_KM.middle).toBeCloseTo(1.2, 1);
  });

  it('is lumpy: the outline is not a perfect ellipse', () => {
    for (const spin of [0, 1.5, 3, 4.5]) {
      const points = psycheOutlinePath(100, spin).points;
      // An ellipse centred on the origin is point-symmetric: p(angle + PI) = -p(angle).
      const count = points.length / 2;
      let worst = 0;
      for (let i = 0; i < count / 2; i++) {
        const j = i + count / 2;
        const dx = (points[i * 2] as number) + (points[j * 2] as number);
        const dy = (points[i * 2 + 1] as number) + (points[j * 2 + 1] as number);
        worst = Math.max(worst, Math.hypot(dx, dy));
      }
      expect(worst).toBeGreaterThan(3);
    }
  });

  it('stays a simple closed shape around the centre', () => {
    for (let step = 0; step < 32; step++) {
      const points = psycheOutlinePath(100, (step / 32) * TAU).points;
      let previousAngle = Math.atan2(points[1] as number, points[0] as number);
      for (let i = 2; i < points.length; i += 2) {
        const x = points[i] as number;
        const y = points[i + 1] as number;
        expect(Math.hypot(x, y)).toBeGreaterThan(45);
        // The points go once round the centre, always in the same direction.
        let turned = Math.atan2(y, x) - previousAngle;
        if (turned < -Math.PI) turned += TAU;
        expect(turned).toBeGreaterThan(0);
        previousAngle = Math.atan2(y, x);
      }
    }
  });

  it('answers hit tests without a canvas', () => {
    const outline = psycheOutlinePath(100, 0.6);
    expect(outline.contains(0, 0)).toBe(true);
    expect(outline.contains(40, 20)).toBe(true);
    expect(outline.contains(-60, -10)).toBe(true);
    expect(outline.contains(120, 0)).toBe(false);
    expect(outline.contains(0, 90)).toBe(false);
    expect(outline.contains(-200, -200)).toBe(false);
    // Just inside and just outside the outline along a few of its own points.
    for (let i = 0; i < outline.points.length; i += 16) {
      const x = outline.points[i] as number;
      const y = outline.points[i + 1] as number;
      expect(outline.contains(x * 0.9, y * 0.9)).toBe(true);
      expect(outline.contains(x * 1.1, y * 1.1)).toBe(false);
    }
  });

  it('traces a closed curve onto a context or a Path2D, moved to the given centre', () => {
    const outline = psycheOutlinePath(100, 0);
    const fake = createFakeContext();
    outline.trace(fake.g, 300, 200);
    const names = fake.names();
    expect(names[0]).toBe('moveTo');
    expect(names[names.length - 1]).toBe('closePath');
    expect(fake.count('quadraticCurveTo')).toBe(outline.points.length / 2);
    // No beginPath: the caller decides when a path starts.
    expect(fake.count('beginPath')).toBe(0);
    const xs = fake.calls
      .filter((call) => call[0] === 'quadraticCurveTo')
      .map((call) => call[1] as number);
    expect(Math.min(...xs)).toBeGreaterThan(190);
    expect(Math.max(...xs)).toBeLessThan(410);

    installFakeCanvas();
    const path = outline.toPath2D() as unknown as FakePath2D;
    expect(path).toBeInstanceOf(FakePath2D);
    expect(path.commands[0]?.[0]).toBe('moveTo');
    expect(path.commands).toHaveLength(outline.points.length / 2 + 2);
  });
});

describe('drawPsyche', () => {
  it('draws at every size and spin without a browser and leaves the context balanced', () => {
    const fake = createFakeContext();
    for (const radius of [180, 120, 60, 24, 10, 3]) {
      for (let step = 0; step < 16; step++) {
        drawPsyche(fake.g, 200, 150, radius, {
          spin: (step / 16) * TAU,
          lightAngle: step * 0.7,
          tilt: step * 0.2,
        });
      }
    }
    expect(isBalanced(fake.names())).toBe(true);
    for (const value of fake.numbers()) expect(Number.isFinite(value)).toBe(true);
    const used = new Set(fake.names());
    for (const feature of FORBIDDEN_CANVAS_FEATURES) expect(used.has(feature)).toBe(false);
  });

  it('is deterministic and loops: the same spin, or one full turn later, draws the same', () => {
    const style = { spin: 1.1, lightAngle: 0.4, tilt: 0.2 };
    const first = createFakeContext();
    const second = createFakeContext();
    drawPsyche(first.g, 100, 100, 120, style);
    drawPsyche(second.g, 100, 100, 120, style);
    expect(JSON.stringify(second.calls)).toBe(JSON.stringify(first.calls));

    const turnLater = createFakeContext();
    drawPsyche(turnLater.g, 100, 100, 120, { ...style, spin: style.spin + TAU });
    expect(turnLater.names()).toEqual(first.names());
    const a = first.numbers();
    const b = turnLater.numbers();
    expect(b).toHaveLength(a.length);
    for (let i = 0; i < a.length; i++) expect(b[i]).toBeCloseTo(a[i] as number, 3);
  });

  it('draws only the silhouette, the two depressions and the shading at low detail', () => {
    const low = createFakeContext();
    const high = createFakeContext();
    drawPsyche(low.g, 0, 0, 120, { detail: 'low', spin: 0.3 });
    drawPsyche(high.g, 0, 0, 120, { detail: 'high', spin: 0.3 });
    // The silhouette, three fills for the two depressions and the sunlit rim.
    expect(low.count('fill')).toBe(5);
    expect(high.count('fill')).toBeGreaterThan(low.count('fill') + 4);
    expect(low.count('quadraticCurveTo')).toBeLessThan(high.count('quadraticCurveTo') / 3);
    // Both shade the night side with one gradient-filled rectangle.
    expect(low.count('fillRect')).toBe(1);
    expect(high.count('fillRect')).toBe(1);
  });

  it('picks low detail by itself below a radius of 40 px', () => {
    const paint = (radius: number, detail?: 'low' | 'high'): number => {
      const fake = createFakeContext();
      drawPsyche(fake.g, 0, 0, radius, detail === undefined ? { spin: 2 } : { spin: 2, detail });
      return fake.count('fill');
    };
    expect(paint(39)).toBe(paint(39, 'low'));
    expect(paint(41)).toBe(paint(41, 'high'));
    expect(paint(39)).toBeLessThan(paint(41));
  });

  it('shows different surface features as it turns', () => {
    // The number of curve segments changes when features come round the edge.
    const counts = new Set<number>();
    for (let step = 0; step < 24; step++) {
      const fake = createFakeContext();
      drawPsyche(fake.g, 0, 0, 120, { spin: (step / 24) * TAU, detail: 'high' });
      counts.add(fake.count('quadraticCurveTo'));
    }
    expect(counts.size).toBeGreaterThan(6);
  });

  it('turns the light with lightAngle and the whole body with tilt', () => {
    const lit = createFakeContext();
    drawPsyche(lit.g, 0, 0, 100, { lightAngle: 1, tilt: 0.25 });
    const rotations = lit.calls.filter((call) => call[0] === 'rotate').map((call) => call[1]);
    // First the tilt, then the light direction measured in the tilted frame.
    expect(rotations).toEqual([0.25, 0.75]);
    const untilted = createFakeContext();
    drawPsyche(untilted.g, 0, 0, 100, {});
    expect(untilted.calls.filter((call) => call[0] === 'rotate')).toEqual([
      ['rotate', -0.75 * Math.PI],
    ]);
  });

  it('draws nothing for an unusable radius', () => {
    const fake = createFakeContext();
    drawPsyche(fake.g, 0, 0, 0);
    drawPsyche(fake.g, 0, 0, -5);
    drawPsyche(fake.g, 0, 0, Number.NaN);
    expect(fake.calls).toHaveLength(0);
  });

  it('knows how long a day on Psyche is', () => {
    expect(PSYCHE_DAY_SECONDS).toBe(15120);
  });
});
