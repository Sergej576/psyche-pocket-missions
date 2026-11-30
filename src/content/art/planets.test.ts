import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawEarth, drawMars, drawSun } from './planets';
import {
  createFakeContext,
  type FakeContext,
  FORBIDDEN_CANVAS_FEATURES,
  installFakeCanvas,
  isBalanced,
} from './test-support';

afterEach(() => {
  vi.unstubAllGlobals();
});

const TAU = Math.PI * 2;

function expectClean(fake: FakeContext): void {
  expect(isBalanced(fake.names())).toBe(true);
  for (const value of fake.numbers()) expect(Number.isFinite(value)).toBe(true);
  const used = new Set(fake.names());
  for (const feature of FORBIDDEN_CANVAS_FEATURES) expect(used.has(feature)).toBe(false);
}

describe('drawSun', () => {
  it('draws a disc inside a corona made of glow sprites', () => {
    const log = installFakeCanvas();
    const fake = createFakeContext();
    drawSun(fake.g, 100, 100, 60);
    // Two glow sprites stamped behind the disc, then the disc itself.
    expect(fake.count('drawImage')).toBe(2);
    expect(fake.count('arc')).toBe(1);
    expect(fake.count('fill')).toBe(1);
    expect(log.canvases.length).toBeGreaterThan(0);
    expectClean(fake);
  });

  it('reuses its sprites and gradient on later frames', () => {
    const log = installFakeCanvas();
    const fake = createFakeContext();
    drawSun(fake.g, 100, 100, 60, 0);
    const sprites = log.canvases.length;
    const gradients = fake.count('createRadialGradient');
    for (let frame = 1; frame < 30; frame++) drawSun(fake.g, 100, 100, 60, frame / 60);
    expect(log.canvases.length).toBe(sprites);
    expect(fake.count('createRadialGradient')).toBe(gradients);
  });

  it('lets the corona breathe with time and stays a glowing dot at 6 px', () => {
    installFakeCanvas();
    const glowSizes = (time: number, radius: number): number[] => {
      const fake = createFakeContext();
      drawSun(fake.g, 0, 0, radius, time);
      return fake.calls.filter((call) => call[0] === 'drawImage').map((call) => call[4] as number);
    };
    expect(glowSizes(0, 60)).not.toEqual(glowSizes(1.7, 60));
    // The glow of a tiny sun reaches well beyond its 6 px disc.
    expect(Math.max(...glowSizes(0, 6))).toBeGreaterThan(40);
  });

  it('draws nothing for an unusable radius', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    drawSun(fake.g, 0, 0, 0);
    drawSun(fake.g, 0, 0, Number.NaN);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('drawEarth and drawMars', () => {
  it('draw at every size, spin and light direction and leave the context balanced', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    for (const radius of [110, 60, 24, 12, 6, 2]) {
      for (let step = 0; step < 12; step++) {
        const spin = (step / 12) * TAU;
        drawEarth(fake.g, 50, 50, radius, { spin, lightAngle: step });
        drawMars(fake.g, 50, 50, radius, { spin, lightAngle: -step, phase: step / 11 });
      }
    }
    expectClean(fake);
  });

  it('become plain shaded dots at a radius of 6 px', () => {
    installFakeCanvas();
    for (const draw of [drawEarth, drawMars]) {
      const dot = createFakeContext();
      const disc = createFakeContext();
      draw(dot.g, 0, 0, 6);
      draw(disc.g, 0, 0, 60);
      // No continents or markings on the dot, but still the disc and its shading.
      expect(dot.count('quadraticCurveTo')).toBe(0);
      expect(disc.count('quadraticCurveTo')).toBeGreaterThan(50);
      expect(dot.count('arc')).toBeGreaterThanOrEqual(1);
      expect(dot.count('fillRect')).toBe(2);
      expect(dot.count('clip')).toBe(1);
    }
  });

  it('show different features as they spin, and the same ones a full turn later', () => {
    installFakeCanvas();
    for (const draw of [drawEarth, drawMars]) {
      const at = (spin: number): FakeContext => {
        const fake = createFakeContext();
        draw(fake.g, 0, 0, 60, { spin });
        return fake;
      };
      const start = at(0.4);
      const later = at(0.4 + TAU);
      expect(later.names()).toEqual(start.names());
      const a = start.numbers();
      const b = later.numbers();
      for (let i = 0; i < a.length; i++) expect(b[i]).toBeCloseTo(a[i] as number, 4);
      expect(JSON.stringify(at(2.4).calls)).not.toBe(JSON.stringify(start.calls));
    }
  });

  it('are deterministic', () => {
    installFakeCanvas();
    const first = createFakeContext();
    const second = createFakeContext();
    for (const fake of [first, second]) {
      drawEarth(fake.g, 10, 20, 60, { spin: 1, lightAngle: 2 });
      drawMars(fake.g, 10, 20, 60, { spin: 1, lightAngle: 2, phase: 0.6 });
    }
    expect(JSON.stringify(second.calls)).toBe(JSON.stringify(first.calls));
  });

  it('moves the day/night line of Mars with the phase, and accepts any phase value', () => {
    installFakeCanvas();
    const nightGradient = (phase: number): unknown[] => {
      const fake = createFakeContext();
      drawMars(fake.g, 0, 0, 60, { phase });
      // The limb shading comes first, the night side second.
      const gradients = fake.calls.filter((call) => call[0] === 'createRadialGradient');
      for (const value of fake.numbers()) expect(Number.isFinite(value)).toBe(true);
      return [...(gradients[gradients.length - 1] ?? [])];
    };
    const full = nightGradient(0);
    const half = nightGradient(0.5);
    const crescent = nightGradient(1);
    expect(half).not.toEqual(full);
    expect(crescent).not.toEqual(half);
    // Out-of-range phases are treated as the nearest end of the range.
    expect(nightGradient(-3)).toEqual(full);
    expect(nightGradient(7)).toEqual(crescent);
    // Gibbous: night lies OUTSIDE a circle centred towards the light (+x).
    expect(full[1] as number).toBeGreaterThanOrEqual(0);
    // Crescent: night lies INSIDE a circle centred away from the light (-x).
    expect(crescent[1] as number).toBeLessThan(0);
  });

  it('draw nothing for an unusable radius', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    drawEarth(fake.g, 0, 0, 0);
    drawMars(fake.g, 0, 0, -1);
    drawEarth(fake.g, 0, 0, Number.POSITIVE_INFINITY);
    expect(fake.calls).toHaveLength(0);
  });
});
