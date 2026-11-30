import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  darken,
  lighten,
  meetsAA,
  mix,
  parseColor,
  relativeLuminance,
  rgba,
  toHex,
} from './color';

describe('parseColor', () => {
  it('parses six-digit hex in either letter case', () => {
    expect(parseColor('#ff8000')).toEqual({ r: 255, g: 128, b: 0, a: 1 });
    expect(parseColor('#FF8000')).toEqual({ r: 255, g: 128, b: 0, a: 1 });
  });

  it('expands three- and four-digit hex by doubling each digit', () => {
    expect(parseColor('#f80')).toEqual({ r: 255, g: 136, b: 0, a: 1 });
    expect(parseColor('#f808')).toEqual({ r: 255, g: 136, b: 0, a: 136 / 255 });
  });

  it('parses eight-digit hex with opacity', () => {
    const color = parseColor('#12081f80');
    expect(color).toMatchObject({ r: 18, g: 8, b: 31 });
    expect(color.a).toBeCloseTo(0.502, 3);
    expect(parseColor('#00000000').a).toBe(0);
  });

  it('parses rgb() and rgba() with commas', () => {
    expect(parseColor('rgb(1, 2, 3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseColor('rgba(10,20,30,0.25)')).toEqual({ r: 10, g: 20, b: 30, a: 0.25 });
    expect(parseColor('RGBA( 10 , 20 , 30 , .5 )')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
  });

  it('parses the space and slash spelling and percentages', () => {
    expect(parseColor('rgb(10 20 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseColor('rgb(10 20 30 / 50%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('rgb(100%, 50%, 0%)')).toEqual({ r: 255, g: 128, b: 0, a: 1 });
  });

  it('clamps and rounds out-of-range channels', () => {
    expect(parseColor('rgba(300, -5, 127.6, 3)')).toEqual({ r: 255, g: 0, b: 128, a: 1 });
  });

  it('ignores surrounding whitespace', () => {
    expect(parseColor('  #fff  ')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
  });

  it('throws a helpful error for anything else', () => {
    const bad = ['', 'red', '#12', '#12345', '#gggggg', 'rgb()', 'rgb(1, 2)', 'rgb(1, 2, x)'];
    for (const input of bad) {
      expect(() => parseColor(input), input).toThrow(/Cannot parse colour/);
    }
    expect(() => parseColor('hsl(10, 50%, 50%)')).toThrow(/Supported formats/);
    expect(() => parseColor(undefined as unknown as string)).toThrow(/Cannot parse colour/);
  });

  it('returns one frozen object per colour string', () => {
    const first = parseColor('#abcdef');
    expect(parseColor('#abcdef')).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
  });

  it('keeps working after far more distinct colours than the cache holds', () => {
    for (let i = 0; i < 2000; i++) {
      const hex = `#${i.toString(16).padStart(6, '0')}`;
      expect(parseColor(hex).b).toBe(i & 255);
    }
    expect(parseColor('#000001')).toEqual({ r: 0, g: 0, b: 1, a: 1 });
  });
});

describe('toHex', () => {
  it('writes opaque colours as #rrggbb', () => {
    expect(toHex('rgb(255, 128, 0)')).toBe('#ff8000');
    expect(toHex({ r: 1, g: 2, b: 3, a: 1 })).toBe('#010203');
  });

  it('adds an alpha pair for see-through colours', () => {
    expect(toHex('rgba(255, 128, 0, 0.5)')).toBe('#ff800080');
    expect(toHex({ r: 0, g: 0, b: 0, a: 0 })).toBe('#00000000');
  });

  it('round-trips through parseColor', () => {
    for (const hex of ['#000000', '#ffffff', '#12081f', '#f47c33', '#a5326480']) {
      expect(toHex(parseColor(hex))).toBe(hex);
    }
  });

  it('cleans up out-of-range channel values', () => {
    expect(toHex({ r: 300, g: -4, b: 127.5, a: 2 })).toBe('#ff0080');
    expect(toHex({ r: Number.NaN, g: 0, b: 0, a: 1 })).toBe('#000000');
  });
});

describe('rgba', () => {
  it('formats a colour at the given opacity', () => {
    expect(rgba('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(rgba('#fff', 1)).toBe('rgba(255, 255, 255, 1)');
    expect(rgba('rgb(1, 2, 3)', 0)).toBe('rgba(1, 2, 3, 0)');
  });

  it('snaps opacity to hundredths so fades reuse strings', () => {
    expect(rgba('#00ff00', 0.123)).toBe('rgba(0, 255, 0, 0.12)');
    expect(rgba('#00ff00', 0.1249)).toBe(rgba('#00ff00', 0.12));
    expect(rgba('#00ff00', 0.999)).toBe('rgba(0, 255, 0, 1)');
  });

  it('keeps the opacity steps of one colour apart, in whatever order they are asked for', () => {
    expect(rgba('#abcdef', 0)).toBe('rgba(171, 205, 239, 0)');
    expect(rgba('#abcdef', 0.5)).toBe('rgba(171, 205, 239, 0.5)');
    expect(rgba('#abcdef', 1)).toBe('rgba(171, 205, 239, 1)');
    expect(rgba('#abcdef', 0.01)).toBe('rgba(171, 205, 239, 0.01)');
    expect(rgba('#abcdef', 0)).toBe('rgba(171, 205, 239, 0)');
    expect(rgba('#abcdef', 0.5)).toBe('rgba(171, 205, 239, 0.5)');
  });

  it('gives every hundredth of opacity its own string', () => {
    const seen = new Set<string>();
    for (let step = 0; step <= 100; step++) seen.add(rgba('#123456', step / 100));
    expect(seen.size).toBe(101);
  });

  it('treats out-of-range and invalid opacity safely', () => {
    expect(rgba('#00ff00', 7)).toBe('rgba(0, 255, 0, 1)');
    expect(rgba('#00ff00', -1)).toBe('rgba(0, 255, 0, 0)');
    expect(rgba('#00ff00', Number.NaN)).toBe('rgba(0, 255, 0, 0)');
  });

  it('multiplies with opacity the colour already has', () => {
    expect(rgba('rgba(10, 20, 30, 0.5)', 0.5)).toBe('rgba(10, 20, 30, 0.25)');
    expect(rgba({ r: 10, g: 20, b: 30, a: 0.5 }, 0.5)).toBe('rgba(10, 20, 30, 0.25)');
  });

  it('throws for an unsupported colour, every time', () => {
    expect(() => rgba('tomato', 0.5)).toThrow(/Cannot parse colour/);
    expect(() => rgba('tomato', 0.5)).toThrow(/Cannot parse colour/);
  });

  it('stays correct after more colours than the cache holds', () => {
    for (let i = 0; i < 600; i++) {
      const hex = `#${(i * 4099).toString(16).padStart(6, '0').slice(-6)}`;
      const { r, g, b } = parseColor(hex);
      expect(rgba(hex, 0.3)).toBe(`rgba(${r}, ${g}, ${b}, 0.3)`);
    }
    expect(rgba('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
  });
});

describe('mix', () => {
  it('returns the end colours at t = 0 and t = 1', () => {
    expect(mix('#102030', '#405060', 0)).toBe('#102030');
    expect(mix('#102030', '#405060', 1)).toBe('#405060');
  });

  it('blends channels linearly for opaque colours', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#ff0000', '#0000ff', 0.25)).toBe('#bf0040');
  });

  it('clamps t and treats not-a-number as 0', () => {
    expect(mix('#000000', '#ffffff', -3)).toBe('#000000');
    expect(mix('#000000', '#ffffff', 9)).toBe('#ffffff');
    expect(mix('#000000', '#ffffff', Number.NaN)).toBe('#000000');
  });

  it('keeps the visible hue when fading towards a transparent colour', () => {
    expect(mix('#ff0000', 'rgba(0, 0, 0, 0)', 0.5)).toBe('#ff000080');
    expect(mix('rgba(0, 0, 255, 0)', 'rgba(0, 0, 0, 0)', 0.5)).toBe('#00008000');
  });

  it('accepts parsed colours', () => {
    expect(mix({ r: 0, g: 0, b: 0, a: 1 }, { r: 100, g: 200, b: 50, a: 1 }, 0.5)).toBe('#326419');
  });
});

describe('lighten and darken', () => {
  it('moves towards white or black by the given fraction', () => {
    expect(lighten('#000000', 0.5)).toBe('#808080');
    expect(lighten('#336699', 1)).toBe('#ffffff');
    expect(lighten('#336699', 0)).toBe('#336699');
    expect(darken('#ffffff', 0.5)).toBe('#808080');
    expect(darken('#336699', 1)).toBe('#000000');
    expect(darken('#336699', 0)).toBe('#336699');
  });

  it('keeps opacity unchanged', () => {
    expect(lighten('#00000080', 1)).toBe('#ffffff80');
    expect(darken('#ffffff80', 1)).toBe('#00000080');
  });
});

describe('relativeLuminance', () => {
  it('matches the WCAG reference values', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
    expect(relativeLuminance('#ff0000')).toBeCloseTo(0.2126, 4);
    expect(relativeLuminance('#00ff00')).toBeCloseTo(0.7152, 4);
    expect(relativeLuminance('#0000ff')).toBeCloseTo(0.0722, 4);
    expect(relativeLuminance('#808080')).toBeCloseTo(0.21586, 4);
    expect(relativeLuminance('rgba(255, 255, 255, 0.1)')).toBeCloseTo(1, 10);
  });
});

describe('contrastRatio', () => {
  it('is 21 for black on white and 1 for identical colours', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 10);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 10);
    expect(contrastRatio('#3b82f6', '#3b82f6')).toBeCloseTo(1, 10);
  });

  it('matches published WCAG examples', () => {
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#ff0000', '#ffffff')).toBeCloseTo(4.0, 2);
    expect(contrastRatio('#0000ff', '#ffffff')).toBeCloseTo(8.59, 2);
    expect(contrastRatio('#ffff00', '#000000')).toBeCloseTo(19.56, 2);
  });

  it('blends a see-through foreground onto the background first', () => {
    // Half-transparent white on black is seen as mid grey (channel value 127.5).
    expect(contrastRatio('rgba(255, 255, 255, 0.5)', '#000000')).toBeCloseTo(5.28, 2);
    expect(contrastRatio('rgba(255, 255, 255, 0.5)', '#ffffff')).toBeCloseTo(1, 10);
    expect(contrastRatio('rgba(255, 255, 255, 0)', '#123456')).toBeCloseTo(1, 10);
  });
});

describe('meetsAA', () => {
  it('requires 4.5:1 for normal text', () => {
    expect(meetsAA('#767676', '#ffffff')).toBe(true);
    expect(meetsAA('#777777', '#ffffff')).toBe(false);
  });

  it('requires 3:1 for large text and graphics', () => {
    expect(meetsAA('#777777', '#ffffff', true)).toBe(true);
    expect(meetsAA('#949494', '#ffffff', true)).toBe(true);
    expect(meetsAA('#959595', '#ffffff', true)).toBe(false);
  });
});
