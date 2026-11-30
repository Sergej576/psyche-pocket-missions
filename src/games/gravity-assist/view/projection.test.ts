import { describe, expect, it } from 'vitest';
import { HANDS_OFF_DISTANCE_KM, MARS_RADIUS_KM } from '../logic/sim';
import { Projection, squeezeKm, TRUE_SCALE_KM } from './projection';

const PHONES = [
  { width: 360, height: 576 },
  { width: 390, height: 620 },
  { width: 414, height: 672 },
  { width: 360, height: 416 },
  { width: 320, height: 344 },
  { width: 560, height: 680 },
];

describe('squeezeKm', () => {
  it('is true to scale near Mars and squeezed farther out', () => {
    expect(squeezeKm(MARS_RADIUS_KM)).toBe(MARS_RADIUS_KM);
    expect(squeezeKm(TRUE_SCALE_KM)).toBe(TRUE_SCALE_KM);
    expect(squeezeKm(200_000)).toBeLessThan(200_000 / 5);
    expect(squeezeKm(0)).toBe(0);
    expect(squeezeKm(-5)).toBe(0);
  });

  it('keeps growing, without a kink at the joint', () => {
    let previous = 0;
    for (let km = 1000; km <= 300_000; km += 1000) {
      const value = squeezeKm(km);
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
    const below = (squeezeKm(TRUE_SCALE_KM) - squeezeKm(TRUE_SCALE_KM - 1)) / 1;
    const above = (squeezeKm(TRUE_SCALE_KM + 1) - squeezeKm(TRUE_SCALE_KM)) / 1;
    expect(above).toBeCloseTo(below, 3);
    // Far out, a thousand km more is drawn hardly any longer.
    expect(squeezeKm(101_000) - squeezeKm(100_000)).toBeLessThan(100);
  });
});

describe('Projection', () => {
  it('fits the start of an approach above the bottom of the play area on every phone size', () => {
    for (const phone of PHONES) {
      const safe = { x: 0, y: 104, width: phone.width, height: phone.height };
      const projection = new Projection();
      projection.fit(safe);
      const start = projection.cy + projection.radius(206_000);
      expect(start, `${phone.width}x${phone.height}`).toBeLessThanOrEqual(safe.y + safe.height);
      expect(projection.cy - projection.radius(12_000)).toBeGreaterThanOrEqual(safe.y);
      // Passes up to 16,000 km from the centre (the two-star band) stay on screen.
      expect(projection.radius(16_000)).toBeLessThanOrEqual(phone.width / 2);
      // Mars is never a dot.
      expect(projection.radius(MARS_RADIUS_KM)).toBeGreaterThan(24);
    }
  });

  it('keeps directions seen from Mars and maps rings to rings', () => {
    const projection = new Projection();
    projection.fit({ x: 0, y: 100, width: 360, height: 560 });
    const point = { x: 0, y: 0 };
    for (let angle = 0; angle < 6.28; angle += 0.7) {
      projection.toScreen(
        Math.cos(angle) * HANDS_OFF_DISTANCE_KM,
        Math.sin(angle) * HANDS_OFF_DISTANCE_KM,
        point,
      );
      const dx = point.x - projection.cx;
      const dy = point.y - projection.cy;
      expect(Math.hypot(dx, dy)).toBeCloseTo(projection.radius(HANDS_OFF_DISTANCE_KM), 6);
      expect(Math.atan2(dy, dx)).toBeCloseTo(Math.atan2(Math.sin(angle), Math.cos(angle)), 6);
    }
  });

  it('projects a list of points like single points', () => {
    const projection = new Projection();
    projection.fit({ x: 0, y: 100, width: 390, height: 600 });
    const points = [0, 0, 5000, -3000, -40_000, 150_000];
    const out = new Float32Array(points.length);
    projection.projectAll(points, 3, out);
    const point = { x: 0, y: 0 };
    for (let i = 0; i < 3; i++) {
      projection.toScreen(points[i * 2] as number, points[i * 2 + 1] as number, point);
      expect(out[i * 2]).toBeCloseTo(point.x, 3);
      expect(out[i * 2 + 1]).toBeCloseTo(point.y, 3);
    }
  });
});
