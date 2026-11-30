import { beforeEach, describe, expect, it } from 'vitest';
import {
  arc,
  arrow,
  arrowHead,
  cachedLinearGradient,
  cachedRadialGradient,
  circle,
  clearTextCache,
  drawTextBlock,
  FONT_STACK,
  fillCircle,
  fillRoundRect,
  fitFontSize,
  fontString,
  type GradientStop,
  line,
  measureCached,
  polygon,
  polyline,
  regularPolygon,
  ring,
  ringSegment,
  roundRectPath,
  sector,
  setFont,
  star,
  strokeCircle,
  strokeDashedCircle,
  strokeDashedLine,
  strokeRoundRect,
  withState,
  wrapText,
} from './draw';

const TAU = Math.PI * 2;

/** One recorded canvas operation: a method name (or "set <property>") and its arguments. */
type Call = [name: string, ...args: unknown[]];

interface FakeGradient {
  kind: 'linear' | 'radial';
  args: number[];
  stops: Array<[number, string]>;
}

interface FakeContext {
  g: CanvasRenderingContext2D;
  calls: Call[];
  /** Just the names of the recorded operations, in order. */
  names(): string[];
  /** Every recorded call of one operation. */
  callsTo(name: string): Call[];
  /** The (x, y) of every moveTo and lineTo, in order. */
  points(): Array<[number, number]>;
}

/**
 * A stand-in for the 2D context that records what is done to it.
 *
 * Text metrics are fake but predictable: every character is half the font size
 * wide, so at 20 px each character measures exactly 10 px. Bold text (weight 600
 * and up) is 10 % wider, as it roughly is in real fonts.
 */
function fakeContext(): FakeContext {
  const calls: Call[] = [];
  let dash: number[] = [];
  const saved: Array<{ dash: number[]; lineDashOffset: number }> = [];

  const state = {
    font: '10px sans-serif',
    textAlign: 'start',
    lineDashOffset: 0,
    measureText(text: string): { width: number } {
      calls.push(['measureText', text]);
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(state.font)?.[1] ?? 10);
      const weight = Number(/^(\d+) /.exec(state.font)?.[1] ?? 400);
      const boldness = weight >= 600 ? 1.1 : 1;
      return { width: (Array.from(text).length * size * boldness) / 2 };
    },
    setLineDash(pattern: number[]): void {
      dash = [...pattern];
      calls.push(['setLineDash', [...pattern]]);
    },
    getLineDash(): number[] {
      return [...dash];
    },
    save(): void {
      saved.push({ dash: [...dash], lineDashOffset: state.lineDashOffset });
      calls.push(['save']);
    },
    restore(): void {
      const previous = saved.pop();
      if (previous !== undefined) {
        dash = previous.dash;
        state.lineDashOffset = previous.lineDashOffset;
      }
      calls.push(['restore']);
    },
    createLinearGradient(...args: number[]): FakeGradient {
      calls.push(['createLinearGradient', ...args]);
      return makeGradient('linear', args);
    },
    createRadialGradient(...args: number[]): FakeGradient {
      calls.push(['createRadialGradient', ...args]);
      return makeGradient('radial', args);
    },
  };

  function makeGradient(kind: FakeGradient['kind'], args: number[]): FakeGradient {
    const gradient = {
      kind,
      args,
      stops: [] as Array<[number, string]>,
      addColorStop(offset: number, color: string): void {
        gradient.stops.push([offset, color]);
      },
    };
    return gradient;
  }

  const g = new Proxy(state as Record<string, unknown>, {
    get(target, property: string) {
      if (property in target) return target[property];
      // Any other method (moveTo, arc, fill ...) is simply recorded.
      return (...args: unknown[]) => {
        calls.push([property, ...args]);
      };
    },
    set(target, property: string, value: unknown) {
      target[property] = value;
      calls.push([`set ${property}`, value]);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  return {
    g,
    calls,
    names: () => calls.map((call) => call[0]),
    callsTo: (name) => calls.filter((call) => call[0] === name),
    points: () =>
      calls
        .filter((call) => call[0] === 'moveTo' || call[0] === 'lineTo')
        .map((call) => [call[1] as number, call[2] as number]),
  };
}

function expectPoints(actual: Array<[number, number]>, expected: Array<[number, number]>): void {
  expect(actual.length).toBe(expected.length);
  expected.forEach(([x, y], i) => {
    expect(actual[i]?.[0], `x of point ${i}`).toBeCloseTo(x, 6);
    expect(actual[i]?.[1], `y of point ${i}`).toBeCloseTo(y, 6);
  });
}

let fake: FakeContext;
let g: CanvasRenderingContext2D;

beforeEach(() => {
  fake = fakeContext();
  g = fake.g;
  clearTextCache();
});

describe('roundRectPath', () => {
  it('traces four arcTo corners and closes the path', () => {
    roundRectPath(g, 10, 20, 100, 50, 8);
    expect(fake.calls).toEqual([
      ['beginPath'],
      ['moveTo', 18, 20],
      ['arcTo', 110, 20, 110, 70, 8],
      ['arcTo', 110, 70, 10, 70, 8],
      ['arcTo', 10, 70, 10, 20, 8],
      ['arcTo', 10, 20, 110, 20, 8],
      ['closePath'],
    ]);
  });

  it('limits the radius to half the shorter side', () => {
    roundRectPath(g, 0, 0, 100, 40, 999);
    expect(fake.callsTo('arcTo').map((call) => call[5])).toEqual([20, 20, 20, 20]);
    expect(fake.callsTo('moveTo')).toEqual([['moveTo', 20, 0]]);
  });

  it('accepts one radius per corner: top-left, top-right, bottom-right, bottom-left', () => {
    roundRectPath(g, 0, 0, 100, 100, [1, 2, 3, 4]);
    expect(fake.callsTo('moveTo')).toEqual([['moveTo', 1, 0]]);
    expect(fake.callsTo('arcTo').map((call) => call[5])).toEqual([2, 3, 4, 1]);
  });

  it('limits each corner radius separately', () => {
    roundRectPath(g, 0, 0, 100, 20, [50, 4, 50, 0]);
    expect(fake.callsTo('arcTo').map((call) => call[5])).toEqual([4, 10, 0, 10]);
  });

  it('draws square corners by default and for unusable radii', () => {
    roundRectPath(g, 0, 0, 10, 10);
    roundRectPath(g, 0, 0, 10, 10, -5);
    roundRectPath(g, 0, 0, 10, 10, Number.NaN);
    expect(fake.callsTo('arcTo').map((call) => call[5])).toEqual(new Array(12).fill(0));
  });

  it('accepts a negative width or height', () => {
    roundRectPath(g, 110, 70, -100, -50, 8);
    const flipped = fake.calls.slice();
    fake.calls.length = 0;
    roundRectPath(g, 10, 20, 100, 50, 8);
    expect(flipped).toEqual(fake.calls);
  });

  it('fillRoundRect and strokeRoundRect paint the traced shape', () => {
    fillRoundRect(g, 0, 0, 10, 10, 2);
    expect(fake.names().slice(-2)).toEqual(['closePath', 'fill']);
    strokeRoundRect(g, 0, 0, 10, 10, 2);
    expect(fake.names().slice(-2)).toEqual(['closePath', 'stroke']);
  });
});

describe('circles, rings and arcs', () => {
  it('circle traces a full turn without painting', () => {
    circle(g, 5, 6, 7);
    expect(fake.calls).toEqual([['beginPath'], ['arc', 5, 6, 7, 0, TAU]]);
  });

  it('fillCircle and strokeCircle paint straight away', () => {
    fillCircle(g, 5, 6, 7);
    expect(fake.calls).toEqual([['beginPath'], ['arc', 5, 6, 7, 0, TAU], ['fill']]);
    fake.calls.length = 0;
    strokeCircle(g, 5, 6, 7);
    expect(fake.calls).toEqual([['beginPath'], ['arc', 5, 6, 7, 0, TAU], ['stroke']]);
  });

  it('never passes a negative radius to the canvas, which would throw', () => {
    circle(g, 0, 0, -3);
    arc(g, 0, 0, Number.NaN, 0, 1);
    sector(g, 0, 0, -1, 0, 1);
    ring(g, 0, 0, -2, -1);
    ringSegment(g, 0, 0, -2, -1, 0, 1);
    strokeDashedCircle(g, 0, 0, -4, 3);
    for (const call of fake.callsTo('arc')) expect(call[3]).toBe(0);
  });

  it('ring traces the hole in the opposite direction so that fill leaves it empty', () => {
    ring(g, 10, 20, 4, 9);
    expect(fake.calls).toEqual([
      ['beginPath'],
      ['arc', 10, 20, 9, 0, TAU],
      ['moveTo', 14, 20],
      ['arc', 10, 20, 4, 0, TAU, true],
    ]);
  });

  it('arc traces an open arc in either direction', () => {
    arc(g, 1, 2, 3, 0.5, 1.5);
    arc(g, 1, 2, 3, 0.5, 1.5, true);
    expect(fake.callsTo('arc')).toEqual([
      ['arc', 1, 2, 3, 0.5, 1.5, false],
      ['arc', 1, 2, 3, 0.5, 1.5, true],
    ]);
    expect(fake.names()).not.toContain('closePath');
  });

  it('sector traces a closed pie slice from the centre', () => {
    sector(g, 1, 2, 3, 0, 1);
    expect(fake.calls).toEqual([
      ['beginPath'],
      ['moveTo', 1, 2],
      ['arc', 1, 2, 3, 0, 1],
      ['closePath'],
    ]);
  });

  it('ringSegment goes out along the outer arc and back along the inner one', () => {
    ringSegment(g, 0, 0, 5, 8, 0.25, 1.25);
    expect(fake.calls).toEqual([
      ['beginPath'],
      ['arc', 0, 0, 8, 0.25, 1.25],
      ['arc', 0, 0, 5, 1.25, 0.25, true],
      ['closePath'],
    ]);
  });
});

describe('lines and polygons', () => {
  it('line traces one segment', () => {
    line(g, 1, 2, 3, 4);
    expect(fake.calls).toEqual([['beginPath'], ['moveTo', 1, 2], ['lineTo', 3, 4]]);
  });

  it('polyline traces an open chain through a flat list of coordinates', () => {
    polyline(g, [0, 0, 10, 0, 10, 10]);
    expect(fake.calls).toEqual([
      ['beginPath'],
      ['moveTo', 0, 0],
      ['lineTo', 10, 0],
      ['lineTo', 10, 10],
    ]);
  });

  it('polygon closes the chain', () => {
    polygon(g, [0, 0, 10, 0, 10, 10]);
    expect(fake.names()).toEqual(['beginPath', 'moveTo', 'lineTo', 'lineTo', 'closePath']);
  });

  it('uses only the first `count` points of a partly filled buffer', () => {
    const buffer = new Float32Array([1, 1, 2, 2, 3, 3, 4, 4]);
    polyline(g, buffer, 2);
    expect(fake.points()).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it('ignores a dangling coordinate and a count beyond the data', () => {
    polyline(g, [1, 1, 2, 2, 3], 10);
    expect(fake.points()).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it('traces an empty path for no points', () => {
    polygon(g, []);
    polyline(g, [1, 2, 3, 4], 0);
    polyline(g, [1, 2, 3, 4], Number.NaN);
    expect(fake.names()).toEqual(['beginPath', 'beginPath', 'beginPath']);
  });

  it('regularPolygon places equal corners starting at the top', () => {
    regularPolygon(g, 100, 100, 10, 4);
    expectPoints(fake.points(), [
      [100, 90],
      [110, 100],
      [100, 110],
      [90, 100],
    ]);
    expect(fake.names()[0]).toBe('beginPath');
    expect(fake.names().slice(-1)).toEqual(['closePath']);
  });

  it('regularPolygon turns with `rotation` and needs at least three sides', () => {
    regularPolygon(g, 0, 0, 10, 4, Math.PI / 2);
    expectPoints(fake.points().slice(0, 1), [[10, 0]]);
    fake.calls.length = 0;
    regularPolygon(g, 0, 0, 10, 1);
    expect(fake.points().length).toBe(3);
  });

  it('star alternates between the outer and the inner radius', () => {
    star(g, 0, 0, 10, 4, 5);
    const corners = fake.points();
    expect(corners.length).toBe(10);
    expectPoints(corners.slice(0, 1), [[0, -10]]);
    corners.forEach(([x, y], i) => {
      expect(Math.hypot(x, y)).toBeCloseTo(i % 2 === 0 ? 10 : 4, 6);
    });
    expect(fake.names().slice(-1)).toEqual(['closePath']);
  });

  it('limits the number of corners, so a wild value cannot freeze the frame', () => {
    regularPolygon(g, 0, 0, 10, Number.POSITIVE_INFINITY);
    expect(fake.points().length).toBe(360);
    fake.calls.length = 0;
    regularPolygon(g, 0, 0, 10, 1e12);
    expect(fake.points().length).toBe(360);
    fake.calls.length = 0;
    star(g, 0, 0, 10, 4, Number.POSITIVE_INFINITY);
    expect(fake.points().length).toBe(720);
    fake.calls.length = 0;
    regularPolygon(g, 0, 0, 10, Number.NaN);
    expect(fake.points().length).toBe(3);
  });

  it('rounds a fractional number of sides or tips down', () => {
    regularPolygon(g, 0, 0, 10, 6.9);
    expect(fake.points().length).toBe(6);
    fake.calls.length = 0;
    star(g, 0, 0, 10, 4, 2.5);
    expect(fake.points().length).toBe(4);
    fake.calls.length = 0;
    star(g, 0, 0, 10, 4, 0);
    expect(fake.points().length).toBe(4);
  });

  it('star has five tips unless told otherwise', () => {
    star(g, 0, 0, 10, 4);
    expect(fake.points().length).toBe(10);
    fake.calls.length = 0;
    star(g, 0, 0, 10, 4, 8);
    expect(fake.points().length).toBe(16);
  });
});

describe('arrows', () => {
  it('traces a shaft and a V-shaped head at the end point', () => {
    arrow(g, 0, 0, 100, 0, 10, Math.PI / 6);
    expect(fake.names()).toEqual(['beginPath', 'moveTo', 'lineTo', 'moveTo', 'lineTo', 'lineTo']);
    expectPoints(fake.points(), [
      [0, 0],
      [100, 0],
      [100 - 10 * Math.cos(Math.PI / 6), 5],
      [100, 0],
      [100 - 10 * Math.cos(Math.PI / 6), -5],
    ]);
  });

  it('shrinks the head on an arrow shorter than the head', () => {
    arrow(g, 0, 0, 0, 4, 10, Math.PI / 2);
    // With a right angle the barbs lie straight left and right of the tip.
    expectPoints(fake.points().slice(2), [
      [-4, 4],
      [0, 4],
      [4, 4],
    ]);
  });

  it('traces nothing for an arrow of zero length', () => {
    arrow(g, 5, 5, 5, 5);
    arrow(g, Number.NaN, 0, 1, 1);
    expect(fake.names()).toEqual(['beginPath', 'beginPath']);
  });

  it('arrowHead traces a closed triangle with its tip at the given point', () => {
    arrowHead(g, 10, 10, 0, 6, 4);
    expect(fake.names()).toEqual(['beginPath', 'moveTo', 'lineTo', 'lineTo', 'closePath']);
    expectPoints(fake.points(), [
      [10, 10],
      [4, 12],
      [4, 8],
    ]);
  });
});

describe('dashed strokes', () => {
  it('strokes a dashed line and puts the dash settings back', () => {
    strokeDashedLine(g, 0, 0, 100, 0, 6, 4, 2);
    expect(fake.calls).toEqual([
      ['save'],
      ['setLineDash', [6, 4]],
      ['set lineDashOffset', 2],
      ['beginPath'],
      ['moveTo', 0, 0],
      ['lineTo', 100, 0],
      ['stroke'],
      ['restore'],
    ]);
    expect(g.getLineDash()).toEqual([]);
    expect(g.lineDashOffset).toBe(0);
  });

  it('keeps a dash pattern that was already set by the caller', () => {
    g.setLineDash([1, 2, 3]);
    g.lineDashOffset = 7;
    strokeDashedCircle(g, 0, 0, 10, 5);
    expect(g.getLineDash()).toEqual([1, 2, 3]);
    expect(g.lineDashOffset).toBe(7);
  });

  it('uses a gap as long as the dash by default', () => {
    strokeDashedLine(g, 0, 0, 1, 1, 5);
    strokeDashedCircle(g, 0, 0, 10, 3);
    expect(fake.callsTo('setLineDash')).toEqual([
      ['setLineDash', [5, 5]],
      ['setLineDash', [3, 3]],
    ]);
  });

  it('strokes a dashed circle', () => {
    strokeDashedCircle(g, 4, 5, 6, 3, 2, 1);
    expect(fake.calls).toEqual([
      ['save'],
      ['setLineDash', [3, 2]],
      ['set lineDashOffset', 1],
      ['beginPath'],
      ['arc', 4, 5, 6, 0, TAU],
      ['stroke'],
      ['restore'],
    ]);
  });
});

describe('withState', () => {
  it('wraps the callback in save and restore and returns its result', () => {
    const result = withState(g, (inner) => {
      inner.translate(1, 2);
      return 'done';
    });
    expect(result).toBe('done');
    expect(fake.calls).toEqual([['save'], ['translate', 1, 2], ['restore']]);
  });

  it('restores even when the callback throws', () => {
    expect(() =>
      withState(g, () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(fake.names()).toEqual(['save', 'restore']);
  });
});

describe('fonts', () => {
  it('builds a CSS font value from size, weight and family', () => {
    expect(fontString(18)).toBe(`400 18px ${FONT_STACK}`);
    expect(fontString(18, 700)).toBe(`700 18px ${FONT_STACK}`);
    expect(fontString(12.5, 600, 'monospace')).toBe('600 12.5px monospace');
  });

  it('keeps sizes within a sensible range', () => {
    expect(fontString(0)).toBe(`400 1px ${FONT_STACK}`);
    expect(fontString(-20)).toBe(`400 1px ${FONT_STACK}`);
    expect(fontString(Number.NaN)).toBe(`400 1px ${FONT_STACK}`);
    expect(fontString(5000)).toBe(`400 999px ${FONT_STACK}`);
  });

  it('gives distinct strings to distinct combinations, also beyond the cache size', () => {
    const seen = new Set<string>();
    for (let size = 1; size <= 400; size++) seen.add(fontString(size, 400 + (size % 3) * 100));
    expect(seen.size).toBe(400);
    expect(fontString(18, 700)).toBe(`700 18px ${FONT_STACK}`);
  });

  it('setFont applies the font to the context', () => {
    setFont(g, 24, 600);
    expect(g.font).toBe(`600 24px ${FONT_STACK}`);
    setFont(g, 10);
    expect(g.font).toBe(`400 10px ${FONT_STACK}`);
  });

  it('uses a system font stack that ends in a generic family', () => {
    expect(FONT_STACK.startsWith('system-ui')).toBe(true);
    expect(FONT_STACK.endsWith('sans-serif')).toBe(true);
  });
});

describe('measureCached', () => {
  it('measures a text only once per font', () => {
    setFont(g, 20);
    expect(measureCached(g, 'hello')).toBe(50);
    expect(measureCached(g, 'hello')).toBe(50);
    expect(fake.callsTo('measureText').length).toBe(1);
  });

  it('measures again in another font', () => {
    setFont(g, 20);
    expect(measureCached(g, 'hello')).toBe(50);
    setFont(g, 40);
    expect(measureCached(g, 'hello')).toBe(100);
    setFont(g, 20);
    expect(measureCached(g, 'hello')).toBe(50);
    expect(fake.callsTo('measureText').length).toBe(2);
  });

  it('forgets everything on clearTextCache()', () => {
    setFont(g, 20);
    measureCached(g, 'hello');
    clearTextCache();
    measureCached(g, 'hello');
    expect(fake.callsTo('measureText').length).toBe(2);
  });

  it('stays correct after far more texts than the cache holds', () => {
    setFont(g, 20);
    for (let i = 0; i < 5000; i++) {
      const text = `label ${i}`;
      expect(measureCached(g, text)).toBe(text.length * 10);
    }
    // The cache was emptied along the way, so an early text is measured afresh.
    const before = fake.callsTo('measureText').length;
    expect(measureCached(g, 'label 0')).toBe(70);
    expect(fake.callsTo('measureText').length).toBe(before + 1);
  });
});

describe('fitFontSize', () => {
  // Ten characters: the fake metrics make this text 5 x the font size wide.
  const TEXT = 'abcdefghij';

  it('returns the largest whole size that fits', () => {
    expect(fitFontSize(g, TEXT, 100, 48, 12)).toBe(20);
    expect(fitFontSize(g, TEXT, 104, 48, 12)).toBe(20);
    expect(fitFontSize(g, TEXT, 105, 48, 12)).toBe(21);
  });

  it('returns the maximum when the text fits easily', () => {
    expect(fitFontSize(g, TEXT, 1000, 48, 12)).toBe(48);
    expect(fitFontSize(g, TEXT, 240, 48, 12)).toBe(48);
  });

  it('returns the minimum when even that is too wide', () => {
    expect(fitFontSize(g, TEXT, 10, 48, 12)).toBe(12);
    expect(fitFontSize(g, TEXT, 60, 48, 12)).toBe(12);
    expect(fitFontSize(g, TEXT, 59, 48, 12)).toBe(12);
  });

  it('agrees with a brute-force search for every width', () => {
    for (let maxWidth = 0; maxWidth <= 300; maxWidth += 7) {
      let expected = 12;
      for (let size = 12; size <= 48; size++) if (size * 5 <= maxWidth) expected = size;
      expect(fitFontSize(g, TEXT, maxWidth, 48, 12), `maxWidth ${maxWidth}`).toBe(expected);
    }
  });

  it('measures in the weight it was asked for', () => {
    // Bold text is wider, so it has to be set smaller to fit the same box.
    expect(fitFontSize(g, TEXT, 100, 48, 12, 400)).toBe(20);
    expect(fitFontSize(g, TEXT, 100, 48, 12, 700)).toBe(18);
    expect(fitFontSize(g, TEXT, 260, 48, 12, 400)).toBe(48);
    expect(fitFontSize(g, TEXT, 260, 48, 12, 700)).toBe(47);
  });

  it('leaves the context font set to the returned size and weight', () => {
    const size = fitFontSize(g, TEXT, 100, 48, 12, 700);
    expect(g.font).toBe(`700 ${size}px ${FONT_STACK}`);
    fitFontSize(g, TEXT, 10, 48, 12, 700);
    expect(g.font).toBe(`700 12px ${FONT_STACK}`);
    fitFontSize(g, TEXT, 1000, 48, 12, 700);
    expect(g.font).toBe(`700 48px ${FONT_STACK}`);
    fitFontSize(g, TEXT, 1000, 48, 12, 400, 'monospace');
    expect(g.font).toBe('400 48px monospace');
  });

  it('copes with a minimum above the maximum and with fractional sizes', () => {
    expect(fitFontSize(g, TEXT, 1000, 20, 30)).toBe(20);
    expect(fitFontSize(g, TEXT, 1000, 30.9, 12)).toBe(30);
    expect(fitFontSize(g, TEXT, 10, 48, 11.2)).toBe(12);
  });

  it('copes with sizes that are not sensible numbers, without hanging', () => {
    // "No upper limit" is cut off at the largest supported size, 999 px.
    expect(fitFontSize(g, TEXT, 1e9, Number.POSITIVE_INFINITY, 12)).toBe(999);
    expect(fitFontSize(g, TEXT, 100, Number.POSITIVE_INFINITY, 12)).toBe(20);
    expect(fitFontSize(g, TEXT, 100, Number.NaN, Number.NaN)).toBe(1);
    expect(fitFontSize(g, TEXT, 100, 48, -5)).toBe(20);
    expect(fitFontSize(g, TEXT, 2, 48, -5)).toBe(1);
    expect(fitFontSize(g, TEXT, Number.NaN, 48, 12)).toBe(12);
  });
});

describe('wrapText', () => {
  // setFont(20) below makes every character exactly 10 px wide.
  beforeEach(() => setFont(g, 20));

  it('breaks between words when the next word no longer fits', () => {
    expect(wrapText(g, 'the quick brown fox', 100)).toEqual(['the quick', 'brown fox']);
    expect(wrapText(g, 'the quick brown fox', 150)).toEqual(['the quick brown', 'fox']);
    expect(wrapText(g, 'the quick brown fox', 50)).toEqual(['the', 'quick', 'brown', 'fox']);
  });

  it('keeps a text that fits on one line', () => {
    expect(wrapText(g, 'short text', 100)).toEqual(['short text']);
    expect(wrapText(g, 'short text', 99)).toEqual(['short', 'text']);
  });

  it('starts a new line at every newline and keeps blank lines', () => {
    expect(wrapText(g, 'one\ntwo', 500)).toEqual(['one', 'two']);
    expect(wrapText(g, 'one\n\ntwo', 500)).toEqual(['one', '', 'two']);
    expect(wrapText(g, 'one\r\ntwo\n', 500)).toEqual(['one', 'two', '']);
    expect(wrapText(g, '', 500)).toEqual(['']);
  });

  it('wraps each paragraph on its own', () => {
    expect(wrapText(g, 'aaa bbb ccc\nddd eee fff', 70)).toEqual([
      'aaa bbb',
      'ccc',
      'ddd eee',
      'fff',
    ]);
  });

  it('treats runs of spaces and tabs as one gap and trims the ends', () => {
    expect(wrapText(g, '  a    b \t c  ', 500)).toEqual(['a b c']);
    expect(wrapText(g, '   ', 500)).toEqual(['']);
  });

  it('does not break at a non-breaking space', () => {
    expect(wrapText(g, 'a b c', 30)).toEqual(['a b', 'c']);
  });

  it('cuts a word that is wider than a whole line', () => {
    expect(wrapText(g, 'abcdefghijklmnopqrstuvwxyz', 100)).toEqual([
      'abcdefghij',
      'klmnopqrst',
      'uvwxyz',
    ]);
  });

  it('lets following words share the line with the last piece of a cut word', () => {
    expect(wrapText(g, 'hi abcdefghijklmno yo', 100)).toEqual(['hi', 'abcdefghij', 'klmno yo']);
  });

  it('puts one character per line when not even one fits', () => {
    expect(wrapText(g, 'abc', 5)).toEqual(['a', 'b', 'c']);
    expect(wrapText(g, 'ab cd', 0)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never cuts an emoji in half', () => {
    const lines = wrapText(g, '😀😀😀😀😀', 20);
    expect(lines).toEqual(['😀😀', '😀😀', '😀']);
  });

  it('keeps every line within the width and loses no text', () => {
    const text =
      'Psyche is a metal-rich asteroid orbiting the Sun between Mars and Jupiter.\n' +
      'Supercalifragilisticexpialidocious words must be cut, short ones must not.';
    for (let maxWidth = 10; maxWidth <= 600; maxWidth += 10) {
      const lines = wrapText(g, text, maxWidth);
      for (const row of lines) {
        expect(g.measureText(row).width, `"${row}" at ${maxWidth}`).toBeLessThanOrEqual(maxWidth);
        expect(row).toBe(row.trim());
      }
      expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    }
  });

  it('uses the current font of the context', () => {
    setFont(g, 40);
    expect(wrapText(g, 'the quick brown fox', 200)).toEqual(['the quick', 'brown fox']);
  });

  it('returns a fresh array on every call', () => {
    expect(wrapText(g, 'a b', 500)).not.toBe(wrapText(g, 'a b', 500));
  });
});

describe('drawTextBlock', () => {
  it('draws one line per row, skips empty rows and returns the block height', () => {
    const height = drawTextBlock(g, ['first', '', 'third'], 10, 20, 15, 'center');
    expect(fake.calls).toEqual([
      ['set textAlign', 'center'],
      ['fillText', 'first', 10, 20],
      ['fillText', 'third', 10, 50],
      ['set textAlign', 'start'],
    ]);
    expect(height).toBe(45);
  });

  it('aligns left by default and puts the previous alignment back', () => {
    g.textAlign = 'right';
    fake.calls.length = 0;
    drawTextBlock(g, ['only'], 0, 0, 10);
    expect(fake.calls[0]).toEqual(['set textAlign', 'left']);
    expect(g.textAlign).toBe('right');
  });

  it('draws nothing for an empty block', () => {
    expect(drawTextBlock(g, [], 0, 0, 10)).toBe(0);
    expect(fake.names()).not.toContain('fillText');
  });
});

describe('gradient cache', () => {
  const SKY: readonly GradientStop[] = [
    [0, '#12081f'],
    [1, '#2d1b4e'],
  ];

  it('builds a linear gradient once and then reuses it', () => {
    const first = cachedLinearGradient(g, 'sky', 0, 0, 0, 100, SKY);
    const second = cachedLinearGradient(g, 'sky', 0, 0, 0, 100, SKY);
    expect(second).toBe(first);
    expect(fake.callsTo('createLinearGradient')).toEqual([['createLinearGradient', 0, 0, 0, 100]]);
    expect((first as unknown as FakeGradient).stops).toEqual([
      [0, '#12081f'],
      [1, '#2d1b4e'],
    ]);
  });

  it('rebuilds when the coordinates change, for example after a resize', () => {
    const first = cachedLinearGradient(g, 'sky', 0, 0, 0, 100, SKY);
    const second = cachedLinearGradient(g, 'sky', 0, 0, 0, 200, SKY);
    expect(second).not.toBe(first);
    expect(cachedLinearGradient(g, 'sky', 0, 0, 0, 200, SKY)).toBe(second);
    expect(fake.callsTo('createLinearGradient').length).toBe(2);
  });

  it('rebuilds when the stops change, but not for an equal copy of them', () => {
    const first = cachedLinearGradient(g, 'sky', 0, 0, 0, 100, SKY);
    const copy: GradientStop[] = SKY.map(([offset, color]) => [offset, color]);
    expect(cachedLinearGradient(g, 'sky', 0, 0, 0, 100, copy)).toBe(first);

    const recoloured: GradientStop[] = [
      [0, '#12081f'],
      [1, '#ffffff'],
    ];
    const shifted: GradientStop[] = [
      [0, '#12081f'],
      [0.5, '#2d1b4e'],
    ];
    const longer: GradientStop[] = [...SKY, [1, '#000000']];
    expect(cachedLinearGradient(g, 'sky', 0, 0, 0, 100, recoloured)).not.toBe(first);
    expect(cachedLinearGradient(g, 'sky', 0, 0, 0, 100, shifted)).not.toBe(first);
    expect(cachedLinearGradient(g, 'sky', 0, 0, 0, 100, longer)).not.toBe(first);
  });

  it('keeps one gradient per key', () => {
    const sky = cachedLinearGradient(g, 'sky', 0, 0, 0, 100, SKY);
    const bar = cachedLinearGradient(g, 'bar', 0, 0, 50, 0, SKY);
    expect(bar).not.toBe(sky);
    expect(cachedLinearGradient(g, 'sky', 0, 0, 0, 100, SKY)).toBe(sky);
    expect(cachedLinearGradient(g, 'bar', 0, 0, 50, 0, SKY)).toBe(bar);
  });

  it('keeps a separate cache for every context', () => {
    const other = fakeContext();
    const mine = cachedLinearGradient(g, 'sky', 0, 0, 0, 100, SKY);
    const theirs = cachedLinearGradient(other.g, 'sky', 0, 0, 0, 100, SKY);
    expect(theirs).not.toBe(mine);
    expect(other.callsTo('createLinearGradient').length).toBe(1);
  });

  it('keeps stop positions inside 0..1, where the canvas would otherwise throw', () => {
    const gradient = cachedLinearGradient(g, 'odd', 0, 0, 1, 1, [
      [-0.5, '#000000'],
      [1.5, '#ffffff'],
    ]);
    expect((gradient as unknown as FakeGradient).stops).toEqual([
      [0, '#000000'],
      [1, '#ffffff'],
    ]);
  });

  it('caches radial gradients the same way', () => {
    const first = cachedRadialGradient(g, 'planet', 0, 0, 2, 0, 0, 40, SKY);
    expect(cachedRadialGradient(g, 'planet', 0, 0, 2, 0, 0, 40, SKY)).toBe(first);
    expect(cachedRadialGradient(g, 'planet', 0, 0, 2, 0, 0, 50, SKY)).not.toBe(first);
    expect(fake.callsTo('createRadialGradient')).toEqual([
      ['createRadialGradient', 0, 0, 2, 0, 0, 40],
      ['createRadialGradient', 0, 0, 2, 0, 0, 50],
    ]);
  });

  it('does not confuse a linear and a radial gradient that share a key', () => {
    const linear = cachedLinearGradient(g, 'shared', 0, 0, 10, 10, SKY);
    const radial = cachedRadialGradient(g, 'shared', 0, 0, 10, 10, 0, 0, SKY);
    expect(radial).not.toBe(linear);
    expect((radial as unknown as FakeGradient).kind).toBe('radial');
  });

  it('floors negative radii at zero instead of letting the canvas throw', () => {
    cachedRadialGradient(g, 'planet', 0, 0, -5, 0, 0, Number.NaN, SKY);
    expect(fake.callsTo('createRadialGradient')).toEqual([
      ['createRadialGradient', 0, 0, 0, 0, 0, 0],
    ]);
  });

  it('survives more keys than the cache holds', () => {
    for (let i = 0; i < 200; i++) {
      const gradient = cachedLinearGradient(g, `key-${i}`, 0, 0, i, 0, SKY);
      expect((gradient as unknown as FakeGradient).args).toEqual([0, 0, i, 0]);
    }
    const last = cachedLinearGradient(g, 'key-199', 0, 0, 199, 0, SKY);
    expect(cachedLinearGradient(g, 'key-199', 0, 0, 199, 0, SKY)).toBe(last);
  });
});
