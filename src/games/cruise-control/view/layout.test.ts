import { describe, expect, it } from 'vitest';
import { computeLayout, createLayout, MAP_MIN_SAFE_HEIGHT, RIBBON_HEIGHT } from './layout';

describe('computeLayout', () => {
  it('stacks map, ribbon and craft inside the safe area of a tall phone', () => {
    const safe = { x: 0, y: 104, width: 390, height: 500 };
    const layout = computeLayout(safe, createLayout());
    expect(layout.showMap).toBe(true);
    expect(layout.map.y).toBeGreaterThanOrEqual(safe.y);
    expect(layout.ribbon.y).toBeGreaterThan(layout.map.y + layout.map.h);
    expect(layout.ribbon.h).toBe(RIBBON_HEIGHT);
    expect(layout.craft.y).toBeGreaterThan(layout.ribbon.y + layout.ribbon.h);
    expect(layout.craft.y + layout.craft.h).toBeLessThanOrEqual(safe.y + safe.height);
    expect(layout.map.x).toBe(16);
    expect(layout.map.w).toBe(390 - 32);
  });

  it('leaves the map out on short screens and keeps the timeline and the craft', () => {
    const safe = { x: 0, y: 104, width: 320, height: MAP_MIN_SAFE_HEIGHT - 1 };
    const layout = computeLayout(safe, createLayout());
    expect(layout.showMap).toBe(false);
    expect(layout.ribbon.y).toBeLessThan(safe.y + 20);
    expect(layout.craft.h).toBeGreaterThan(100);
    expect(layout.pad).toBe(12);
  });

  it('gives the timeline header more room with the large-text setting', () => {
    const safe = { x: 0, y: 104, width: 390, height: 500 };
    const normal = computeLayout(safe, createLayout(), 1);
    const large = computeLayout(safe, createLayout(), 1.18);
    expect(large.ribbonHeader).toBeGreaterThan(normal.ribbonHeader);
    expect(large.ribbon.h - normal.ribbon.h).toBe(large.ribbonHeader - normal.ribbonHeader);
    expect(large.craft.y + large.craft.h).toBeLessThanOrEqual(safe.y + safe.height);
  });

  it('never produces negative sizes, even for a tiny area', () => {
    const layout = computeLayout({ x: 0, y: 0, width: 100, height: 40 }, createLayout());
    for (const box of [layout.map, layout.ribbon, layout.craft]) {
      expect(box.w).toBeGreaterThanOrEqual(0);
      expect(box.h).toBeGreaterThanOrEqual(0);
    }
  });
});
