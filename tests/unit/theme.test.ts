/**
 * COLOUR CONTRAST GUARD - WCAG 2.2 AA (SNFR-03): text needs 4.5:1 against its
 * background, and icons, bars and borders that carry meaning need 3:1 (SC 1.4.11).
 *
 * Two kinds of background exist in the design (src/content/theme.ts):
 *  - solid colours: every allowed text/background pair is listed in TEXT_PAIRS;
 *  - frosted glass (MATERIALS): what is behind it shows through, so the test
 *    assumes the WORST case, a picture as bright as BACKDROP_LIMITS allows, and
 *    blends the material over it the way a browser does.
 */

import { describe, expect, it } from 'vitest';
import { ambientPeakLuminance } from '@/content/art/ambient';
import {
  AMBIENT_TEXT,
  BACKDROP_LIMITS,
  FILL_TEXT,
  FILLS,
  type FillName,
  MATERIAL_GRAPHICS,
  MATERIAL_TEXT,
  MATERIALS,
  type MaterialName,
  SCRIM_ALPHA,
  SOFT_TINT_ALPHA,
  TEXT_PAIRS,
  UI_COLORS,
  type UiColorName,
} from '@/content/theme';
import { themeCssVariables } from '@/content/theme-css';
import { contrastRatio, parseColor, relativeLuminance } from '@/engine/color';

/** sRGB channel (0..255) to linear light. */
function toLinear(value: number): number {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** The grey (0..255) whose relative luminance is `luminance`. */
function greyOfLuminance(luminance: number): number {
  let low = 0;
  let high = 255;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (toLinear(middle) < luminance) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/**
 * Luminance of a material lying over the brightest picture it may cover, with an
 * optional white fill (a control) on top. Blended in sRGB, the way browsers do.
 */
function worstCaseLuminance(name: MaterialName, fill?: FillName): number {
  const material = MATERIALS[name];
  const tint = parseColor(material.tint);
  const grey = greyOfLuminance(BACKDROP_LIMITS[name]);
  const fillAlpha = fill === undefined ? 0 : FILLS[fill];
  const blend = (channel: number): number => {
    const glass = channel * material.alpha + grey * (1 - material.alpha);
    return glass * (1 - fillAlpha) + 255 * fillAlpha;
  };
  return (
    0.2126 * toLinear(blend(tint.r)) +
    0.7152 * toLinear(blend(tint.g)) +
    0.0722 * toLinear(blend(tint.b))
  );
}

function ratioAgainst(color: string, backgroundLuminance: number): number {
  const luminance = relativeLuminance(color);
  const lighter = Math.max(luminance, backgroundLuminance);
  const darker = Math.min(luminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('text on solid backgrounds', () => {
  it.each(TEXT_PAIRS.map(([fg, bg]) => [fg, bg] as const))('%s on %s reaches 4.5:1', (fg, bg) => {
    expect(contrastRatio(UI_COLORS[fg], UI_COLORS[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['surface1', 'surface2', 'surface3'] as const)(
    'meaningful borders (lineStrong) reach 3:1 on %s',
    (surface: UiColorName) => {
      expect(contrastRatio(UI_COLORS.lineStrong, UI_COLORS[surface])).toBeGreaterThanOrEqual(3);
    },
  );

  it('the keyboard focus ring stands out from every solid background (3:1)', () => {
    for (const bg of ['space0', 'space1', 'space2', 'surface1', 'surface2', 'surface3'] as const) {
      expect(contrastRatio(UI_COLORS.focus, UI_COLORS[bg])).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('frosted glass, over the brightest picture it may cover', () => {
  const names = Object.keys(MATERIALS) as MaterialName[];

  it.each(names.flatMap((name) => MATERIAL_TEXT[name].map((color) => [color, name] as const)))(
    'text %s on %s glass reaches 4.5:1',
    (color, name) => {
      expect(ratioAgainst(UI_COLORS[color], worstCaseLuminance(name))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(names.flatMap((name) => MATERIAL_GRAPHICS[name].map((color) => [color, name] as const)))(
    'graphics in %s on %s glass reach 3:1',
    (color, name) => {
      expect(ratioAgainst(UI_COLORS[color], worstCaseLuminance(name))).toBeGreaterThanOrEqual(3);
    },
  );

  it('the focus ring stands out on every material (3:1)', () => {
    for (const name of names) {
      expect(ratioAgainst(UI_COLORS.focus, worstCaseLuminance(name))).toBeGreaterThanOrEqual(3);
    }
  });

  const fills = Object.keys(FILLS) as FillName[];
  it.each(
    names.flatMap((name) =>
      fills.flatMap((fill) => FILL_TEXT[fill].map((color) => [color, fill, name] as const)),
    ),
  )('text %s on %s over %s glass reaches 4.5:1', (color, fill, name) => {
    expect(ratioAgainst(UI_COLORS[color], worstCaseLuminance(name, fill))).toBeGreaterThanOrEqual(
      4.5,
    );
  });

  const tones = ['accent', 'highlight', 'good', 'warn', 'bad', 'info'] as const;
  it.each(names.flatMap((name) => tones.map((tone) => [tone, name] as const)))(
    'white words on the soft %s tint over %s glass reach 4.5:1 (destructive buttons, icon discs)',
    (tone, name) => {
      const material = MATERIALS[name];
      const tint = parseColor(material.tint);
      const wash = parseColor(UI_COLORS[tone]);
      const grey = greyOfLuminance(BACKDROP_LIMITS[name]);
      const blend = (glass: number, color: number): number => {
        const under = glass * material.alpha + grey * (1 - material.alpha);
        return under * (1 - SOFT_TINT_ALPHA) + color * SOFT_TINT_ALPHA;
      };
      const luminance =
        0.2126 * toLinear(blend(tint.r, wash.r)) +
        0.7152 * toLinear(blend(tint.g, wash.g)) +
        0.0722 * toLinear(blend(tint.b, wash.b));
      expect(ratioAgainst(UI_COLORS.text1, luminance)).toBeGreaterThanOrEqual(4.5);
      // The icon on the wash stays visible (3:1 for graphics). Blue icons use the
      // lighter accentText: the accent itself is a fill colour, not one for lines.
      const iconColor = tone === 'accent' ? 'accentText' : tone;
      expect(ratioAgainst(UI_COLORS[iconColor], luminance)).toBeGreaterThanOrEqual(3);
    },
  );

  it('without blur a material is its own tint, solid, and every allowed text still reads', () => {
    for (const name of names) {
      const solid = MATERIALS[name].tint;
      for (const color of MATERIAL_TEXT[name]) {
        expect(
          contrastRatio(UI_COLORS[color], solid),
          `${color} on solid ${name} glass`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const color of MATERIAL_GRAPHICS[name]) {
        expect(
          contrastRatio(UI_COLORS[color], solid),
          `${color} graphics on solid ${name} glass`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('the scrim darkens even a white picture to what a sheet may cover', () => {
    const scrimmedWhite = toLinear(255 * (1 - SCRIM_ALPHA));
    expect(scrimmedWhite).toBeLessThanOrEqual(BACKDROP_LIMITS.regular);
  });

  it('the ambient background of the menus stays under what thin glass may cover', () => {
    expect(ambientPeakLuminance()).toBeLessThanOrEqual(BACKDROP_LIMITS.thin);
    // ... and is a picture at all: the band of the Milky Way shows above the bare sky.
    expect(ambientPeakLuminance()).toBeGreaterThan(relativeLuminance(UI_COLORS.space2) * 1.2);
  });
});

describe('directly on the ambient background of the menus, at its brightest', () => {
  const brightest = greyOfLuminance(BACKDROP_LIMITS.thin);
  /** Luminance of the brightest background with an optional white fill on it. */
  const background = (fill?: FillName): number => {
    const alpha = fill === undefined ? 0 : FILLS[fill];
    return toLinear(brightest * (1 - alpha) + 255 * alpha);
  };

  it.each(AMBIENT_TEXT.map((color) => [color] as const))('text %s reaches 4.5:1', (color) => {
    expect(ratioAgainst(UI_COLORS[color], background())).toBeGreaterThanOrEqual(4.5);
  });

  it.each(
    (Object.keys(FILLS) as FillName[]).flatMap((fill) =>
      FILL_TEXT[fill].map((color) => [color, fill] as const),
    ),
  )('text %s on %s reaches 4.5:1', (color, fill) => {
    expect(ratioAgainst(UI_COLORS[color], background(fill))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the theme as CSS custom properties', () => {
  const css = themeCssVariables();

  it('has one --c- property per colour token', () => {
    for (const [name, color] of Object.entries(UI_COLORS)) {
      expect(css[`--c-${name}`]).toBe(color);
    }
  });

  it('describes every material: see-through colour, solid colour and blur', () => {
    for (const name of Object.keys(MATERIALS)) {
      expect(css[`--m-${name}`]).toMatch(/^rgba\(\d+, \d+, \d+, 0\.\d+\)$/);
      expect(css[`--m-${name}-solid`]).toMatch(/^#[0-9a-f]{6}$/);
      expect(css[`--m-${name}-blur`]).toMatch(/^blur\(\d+px\) saturate\([\d.]+\)$/);
      expect(css[`--c-under-${name}`]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('names nothing twice and leaves nothing empty', () => {
    for (const [name, value] of Object.entries(css)) {
      expect(name.startsWith('--')).toBe(true);
      expect(value.trim()).not.toBe('');
    }
  });
});
