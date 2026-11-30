import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpaceBackdrop } from './backdrop';
import {
  createFakeContext,
  type FakeCanvasLog,
  FORBIDDEN_CANVAS_FEATURES,
  installFakeCanvas,
  isBalanced,
} from './test-support';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The sky image is the only canvas that gets its pixels from putImageData. */
function skyImages(log: FakeCanvasLog): FakeCanvasLog['canvases'] {
  return log.canvases.filter((entry) => entry.context.count('putImageData') > 0);
}

describe('createSpaceBackdrop', () => {
  it('needs no canvas until the first draw', () => {
    // No Path2D, no document: creating a backdrop must still work (import-safe in Node).
    expect(() => createSpaceBackdrop({ seed: 1 })).not.toThrow();
    expect(() => createSpaceBackdrop({ seed: 2, tint: 'warm' }).dispose()).not.toThrow();
  });

  it('paints the sky with one image copy, then the stars, and leaves the context as it was', () => {
    const log = installFakeCanvas();
    const fake = createFakeContext(780, 1688);
    const backdrop = createSpaceBackdrop({ seed: 7 });
    backdrop.draw(fake.g, 390, 844, 0, 0, 0);
    expect(skyImages(log)).toHaveLength(1);
    const copies = fake.calls.filter((call) => call[0] === 'drawImage');
    // First the sky over the whole screen plus a margin for screen shake ...
    expect(copies[0]?.slice(2)).toEqual([-32, -32, 390 + 64, 844 + 64]);
    // ... then star tiles and bright stars: "a handful" of copies, not hundreds.
    expect(copies.length).toBeGreaterThan(4);
    expect(copies.length).toBeLessThan(60);
    // Full strength needs no gradient fill at all.
    expect(fake.count('fillRect')).toBe(0);
    expect(fake.count('createLinearGradient')).toBe(0);
    expect(isBalanced(fake.names())).toBe(true);
    expect((fake.g as unknown as { globalAlpha: number }).globalAlpha).toBe(1);
    for (const value of fake.numbers()) expect(Number.isFinite(value)).toBe(true);
    const used = new Set(fake.names());
    for (const feature of FORBIDDEN_CANVAS_FEATURES) expect(used.has(feature)).toBe(false);
  });

  it('keeps the sky image small and matches its shape to the screen', () => {
    const log = installFakeCanvas();
    const fake = createFakeContext();
    createSpaceBackdrop({ seed: 7 }).draw(fake.g, 390, 844, 0, 0, 0);
    const sky = skyImages(log)[0];
    expect(sky?.element.height).toBe(448);
    expect(sky?.element.width).toBe(Math.round((390 * 448) / 844));
  });

  it('builds its images once and reuses them on later frames', () => {
    const log = installFakeCanvas();
    const fake = createFakeContext();
    const backdrop = createSpaceBackdrop({ seed: 3, tint: 'cool' });
    backdrop.draw(fake.g, 390, 844, 0, 0, 0);
    const created = log.canvases.length;
    for (let frame = 1; frame < 60; frame++) {
      backdrop.draw(fake.g, 390, 844, frame * 5, frame * 3, frame / 60, { twinkle: true });
    }
    expect(log.canvases.length).toBe(created);
    // A slightly different size (an address bar sliding away) reuses the sky image ...
    backdrop.draw(fake.g, 390, 850, 0, 0, 1);
    expect(skyImages(log)).toHaveLength(1);
    // ... a different shape (the phone was turned) paints a new one.
    backdrop.draw(fake.g, 844, 390, 0, 0, 1);
    expect(skyImages(log)).toHaveLength(2);
  });

  it('scrolls the stars with the camera but not the sky', () => {
    installFakeCanvas();
    const backdrop = createSpaceBackdrop({ seed: 11 });
    const copiesAt = (scrollX: number): unknown[][] => {
      const fake = createFakeContext();
      backdrop.draw(fake.g, 390, 844, scrollX, 0, 0);
      return fake.calls.filter((call) => call[0] === 'drawImage').map((call) => call.slice(2));
    };
    const still = copiesAt(0);
    const moved = copiesAt(300);
    expect(moved[0]).toEqual(still[0]);
    expect(JSON.stringify(moved.slice(1))).not.toBe(JSON.stringify(still.slice(1)));
  });

  it('fades clouds and stars with dim, down to the plain gradient', () => {
    installFakeCanvas();
    const backdrop = createSpaceBackdrop({ seed: 5 });
    const half = createFakeContext();
    backdrop.draw(half.g, 300, 500, 0, 0, 0, { dim: 0.5 });
    // The gradient underneath, the sky image at half strength on top.
    expect(half.count('fillRect')).toBe(1);
    const alphas = half.calls
      .filter((call) => call[0] === 'set globalAlpha')
      .map((call) => call[1]);
    expect(alphas[0]).toBe(0.5);
    expect(half.count('drawImage')).toBeGreaterThan(1);

    const plain = createFakeContext();
    backdrop.draw(plain.g, 300, 500, 0, 0, 0, { dim: 1 });
    expect(plain.count('fillRect')).toBe(1);
    expect(plain.count('drawImage')).toBe(0);
    // Out-of-range values are clamped.
    const over = createFakeContext();
    backdrop.draw(over.g, 300, 500, 0, 0, 0, { dim: 5 });
    expect(over.count('drawImage')).toBe(0);
  });

  it('gives the same sky for the same seed and a different one for another seed or tint', () => {
    /** Fingerprint of the painted sky pixels, and where the stars were drawn. */
    const skyOf = (
      seed: number,
      tint?: 'violet' | 'warm' | 'cool',
    ): { sky: unknown; stars: string } => {
      vi.unstubAllGlobals();
      const log = installFakeCanvas();
      const fake = createFakeContext();
      const backdrop = createSpaceBackdrop(tint === undefined ? { seed } : { seed, tint });
      backdrop.draw(fake.g, 200, 300, 0, 0, 0);
      const painted = skyImages(log)[0]?.context.calls.find((call) => call[0] === 'putImageData');
      expect(painted).toBeDefined();
      const stars = fake.calls
        .filter((call) => call[0] === 'drawImage')
        .slice(1)
        .map((call) => call.slice(2));
      return { sky: painted?.[1], stars: JSON.stringify(stars) };
    };
    expect(skyOf(42)).toEqual(skyOf(42));
    expect(skyOf(42, 'violet')).toEqual(skyOf(42));
    const other = skyOf(43);
    expect(other.sky).not.toBe(skyOf(42).sky);
    expect(other.stars).not.toBe(skyOf(42).stars);
    // Another tint recolours the clouds of the same sky.
    expect(skyOf(42, 'warm').sky).not.toBe(skyOf(42).sky);
    expect(skyOf(42, 'cool').sky).not.toBe(skyOf(42, 'warm').sky);
  });

  it('releases its images on dispose and rebuilds them on the next draw', () => {
    const log = installFakeCanvas();
    const fake = createFakeContext();
    const backdrop = createSpaceBackdrop({ seed: 9 });
    backdrop.draw(fake.g, 390, 844, 0, 0, 0);
    const sky = skyImages(log)[0];
    expect(sky?.element.width).toBeGreaterThan(0);
    backdrop.dispose();
    // Setting the size to zero is what frees a canvas's memory.
    expect(sky?.element.width).toBe(0);
    expect(sky?.element.height).toBe(0);
    backdrop.dispose();
    backdrop.draw(fake.g, 390, 844, 0, 0, 0);
    expect(skyImages(log)).toHaveLength(2);
    expect(skyImages(log)[1]?.element.width).toBeGreaterThan(0);
  });

  it('draws nothing into an empty area', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    const backdrop = createSpaceBackdrop({ seed: 1 });
    backdrop.draw(fake.g, 0, 100, 0, 0, 0);
    backdrop.draw(fake.g, 100, Number.NaN, 0, 0, 0);
    expect(fake.calls).toHaveLength(0);
  });
});
