import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canVibrate,
  deviceTier,
  isAndroid,
  isEmbedded,
  isIOS,
  isPageVisible,
  isStandalone,
  isTouchDevice,
  MORE_CONTRAST_QUERY,
  matchesMedia,
  now,
  onMediaChange,
  onVisibilityChange,
  prefersMoreContrast,
  prefersReducedMotion,
  REDUCED_MOTION_QUERY,
  vibrate,
} from './platform';

// These tests run in plain Node on purpose: `window` and `document` really do not
// exist here, which is exactly the situation the "safe outside a browser" promise
// is about. Browser behaviour is tested with small fakes of the three globals.

const UA_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1';
const UA_IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
const UA_IPAD_OLD =
  'Mozilla/5.0 (iPad; CPU OS 12_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1';
/** An iPad since iPadOS 13 and a real Mac send this same text. */
const UA_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Safari/605.1.15';
const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 9; SM-G960F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36';
const UA_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

interface FakeNavigator {
  userAgent?: string;
  maxTouchPoints?: number;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  standalone?: boolean;
  vibrate?: (pattern: number | number[]) => boolean;
}

/** A media query list that tests can flip, which then notifies its listeners like a browser. */
class FakeMediaQueryList extends EventTarget {
  matches: boolean;

  constructor(matches: boolean) {
    super();
    this.matches = matches;
  }

  change(matches: boolean): void {
    this.matches = matches;
    this.dispatchEvent(Object.assign(new Event('change'), { matches }));
  }
}

/** Installs fake `window`, `document` and `navigator` globals and returns handles to steer them. */
function fakeBrowser(nav: FakeNavigator = {}, initialMedia: Record<string, boolean> = {}) {
  const media = new Map<string, FakeMediaQueryList>();
  const mediaList = (query: string): FakeMediaQueryList => {
    let list = media.get(query);
    if (list === undefined) {
      list = new FakeMediaQueryList(initialMedia[query] ?? false);
      media.set(query, list);
    }
    return list;
  };

  const view = Object.assign(new EventTarget(), {
    matchMedia: (query: string) => mediaList(query),
    self: null as unknown,
    top: null as unknown,
  });
  view.self = view;
  view.top = view;
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });

  vi.stubGlobal('window', view);
  vi.stubGlobal('document', page);
  vi.stubGlobal('navigator', { userAgent: UA_WINDOWS, maxTouchPoints: 0, ...nav });

  return {
    view,
    page,
    mediaList,
    setVisibility(state: 'visible' | 'hidden'): void {
      page.visibilityState = state;
      page.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('outside a browser (plain Node)', () => {
  it('really has no window or document in this test file', () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
  });

  it('answers like an ordinary desktop browser with a visible page', () => {
    expect(isTouchDevice()).toBe(false);
    expect(isIOS()).toBe(false);
    expect(isAndroid()).toBe(false);
    expect(isStandalone()).toBe(false);
    expect(isEmbedded()).toBe(false);
    expect(prefersReducedMotion()).toBe(false);
    expect(prefersMoreContrast()).toBe(false);
    expect(matchesMedia('(orientation: portrait)')).toBe(false);
    expect(deviceTier()).toBe('high');
    expect(isPageVisible()).toBe(true);
    expect(canVibrate()).toBe(false);
    expect(vibrate(20)).toBe(false);
    expect(vibrate([10, 20, 10])).toBe(false);
  });

  it('hands out unsubscribe functions that do nothing', () => {
    const callback = vi.fn();
    const stopMedia = onMediaChange(REDUCED_MOTION_QUERY, callback);
    const stopVisibility = onVisibilityChange(callback);
    expect(() => {
      stopMedia();
      stopMedia();
      stopVisibility();
      stopVisibility();
    }).not.toThrow();
    expect(callback).not.toHaveBeenCalled();
  });

  it('has a working clock', () => {
    const first = now();
    const second = now();
    expect(Number.isFinite(first)).toBe(true);
    expect(second).toBeGreaterThanOrEqual(first);
  });

  it('copes with a missing navigator as well', () => {
    vi.stubGlobal('navigator', undefined);
    expect(isTouchDevice()).toBe(false);
    expect(isIOS()).toBe(false);
    expect(isAndroid()).toBe(false);
    expect(isStandalone()).toBe(false);
    expect(deviceTier()).toBe('high');
    expect(canVibrate()).toBe(false);
    expect(vibrate(20)).toBe(false);
  });
});

describe('isTouchDevice', () => {
  it('is true when the device reports touch points', () => {
    fakeBrowser({ maxTouchPoints: 5 });
    expect(isTouchDevice()).toBe(true);
  });

  it('is false for a mouse-only device', () => {
    fakeBrowser({ maxTouchPoints: 0 });
    expect(isTouchDevice()).toBe(false);
  });

  it('is false when the browser does not say', () => {
    fakeBrowser({ maxTouchPoints: undefined });
    expect(isTouchDevice()).toBe(false);
  });

  it('is true when touch events exist although no touch points are reported', () => {
    // What an emulated phone looks like in the WebKit build of browser test tools.
    const { view } = fakeBrowser({ maxTouchPoints: 0 });
    Object.assign(view, { ontouchstart: null });
    expect(isTouchDevice()).toBe(true);
  });
});

describe('isIOS and isAndroid', () => {
  it('recognises an iPhone, in Safari and in Chrome', () => {
    fakeBrowser({ userAgent: UA_IPHONE, maxTouchPoints: 5 });
    expect(isIOS()).toBe(true);
    expect(isAndroid()).toBe(false);

    fakeBrowser({ userAgent: UA_IPHONE_CHROME, maxTouchPoints: 5 });
    expect(isIOS()).toBe(true);
  });

  it('recognises an iPad that says so', () => {
    fakeBrowser({ userAgent: UA_IPAD_OLD, maxTouchPoints: 5 });
    expect(isIOS()).toBe(true);
  });

  it('recognises an iPad that pretends to be a Mac', () => {
    fakeBrowser({ userAgent: UA_MAC, maxTouchPoints: 5 });
    expect(isIOS()).toBe(true);
  });

  it('does not mistake a real Mac for an iPad', () => {
    fakeBrowser({ userAgent: UA_MAC, maxTouchPoints: 0 });
    expect(isIOS()).toBe(false);
    fakeBrowser({ userAgent: UA_MAC, maxTouchPoints: undefined });
    expect(isIOS()).toBe(false);
  });

  it('recognises Android', () => {
    fakeBrowser({ userAgent: UA_ANDROID, maxTouchPoints: 5 });
    expect(isAndroid()).toBe(true);
    expect(isIOS()).toBe(false);
  });

  it('is false for both on a Windows laptop with a touch screen', () => {
    fakeBrowser({ userAgent: UA_WINDOWS, maxTouchPoints: 10 });
    expect(isIOS()).toBe(false);
    expect(isAndroid()).toBe(false);
    expect(isTouchDevice()).toBe(true);
  });

  it('is false for both when the browser has no user agent text', () => {
    fakeBrowser({ userAgent: undefined });
    expect(isIOS()).toBe(false);
    expect(isAndroid()).toBe(false);
  });
});

describe('isStandalone', () => {
  it('is false in a normal browser tab', () => {
    fakeBrowser();
    expect(isStandalone()).toBe(false);
  });

  it('is true when the display mode is standalone', () => {
    fakeBrowser({}, { '(display-mode: standalone)': true });
    expect(isStandalone()).toBe(true);
  });

  it('is true when iOS sets its own flag', () => {
    fakeBrowser({ userAgent: UA_IPHONE, standalone: true });
    expect(isStandalone()).toBe(true);
    fakeBrowser({ userAgent: UA_IPHONE, standalone: false });
    expect(isStandalone()).toBe(false);
  });
});

describe('isEmbedded', () => {
  it('is false when the page is the top page', () => {
    fakeBrowser();
    expect(isEmbedded()).toBe(false);
  });

  it('is true inside an iframe', () => {
    const { view } = fakeBrowser();
    view.top = new EventTarget();
    expect(isEmbedded()).toBe(true);
  });

  it('is true when looking at the outer page is not allowed', () => {
    const { view } = fakeBrowser();
    Object.defineProperty(view, 'top', {
      get() {
        throw new Error('SecurityError: blocked a frame from accessing a cross-origin frame');
      },
    });
    expect(isEmbedded()).toBe(true);
  });
});

describe('media queries', () => {
  it('reads the reduced-motion and contrast preferences', () => {
    fakeBrowser({}, { [REDUCED_MOTION_QUERY]: true });
    expect(prefersReducedMotion()).toBe(true);
    expect(prefersMoreContrast()).toBe(false);

    fakeBrowser({}, { [MORE_CONTRAST_QUERY]: true });
    expect(prefersReducedMotion()).toBe(false);
    expect(prefersMoreContrast()).toBe(true);
  });

  it('uses the standard query texts', () => {
    expect(REDUCED_MOTION_QUERY).toBe('(prefers-reduced-motion: reduce)');
    expect(MORE_CONTRAST_QUERY).toBe('(prefers-contrast: more)');
  });

  it('answers any query with matchesMedia()', () => {
    fakeBrowser({}, { '(orientation: portrait)': true });
    expect(matchesMedia('(orientation: portrait)')).toBe(true);
    expect(matchesMedia('(orientation: landscape)')).toBe(false);
  });

  it('answers false in a browser without matchMedia', () => {
    vi.stubGlobal('window', {});
    expect(matchesMedia('(orientation: portrait)')).toBe(false);
    expect(prefersReducedMotion()).toBe(false);
    expect(isStandalone()).toBe(false);
    const stop = onMediaChange(REDUCED_MOTION_QUERY, () => {});
    expect(() => stop()).not.toThrow();
  });

  it('reports changes of a query, but not its current state', () => {
    const browser = fakeBrowser({}, { [REDUCED_MOTION_QUERY]: true });
    const callback = vi.fn();
    onMediaChange(REDUCED_MOTION_QUERY, callback);
    expect(callback).not.toHaveBeenCalled();

    browser.mediaList(REDUCED_MOTION_QUERY).change(false);
    browser.mediaList(REDUCED_MOTION_QUERY).change(true);
    expect(callback.mock.calls).toEqual([[false], [true]]);
    expect(prefersReducedMotion()).toBe(true);
  });

  it('only reports the query that was asked for', () => {
    const browser = fakeBrowser();
    const callback = vi.fn();
    onMediaChange(REDUCED_MOTION_QUERY, callback);
    browser.mediaList(MORE_CONTRAST_QUERY).change(true);
    expect(callback).not.toHaveBeenCalled();
  });

  it('stops reporting after unsubscribing', () => {
    const browser = fakeBrowser();
    const stopped = vi.fn();
    const kept = vi.fn();
    const stop = onMediaChange(REDUCED_MOTION_QUERY, stopped);
    onMediaChange(REDUCED_MOTION_QUERY, kept);
    stop();
    stop();
    browser.mediaList(REDUCED_MOTION_QUERY).change(true);
    expect(stopped).not.toHaveBeenCalled();
    expect(kept.mock.calls).toEqual([[true]]);
  });
});

describe('deviceTier', () => {
  it('is low with four or fewer cores', () => {
    for (const cores of [1, 2, 4]) {
      fakeBrowser({ userAgent: UA_ANDROID, hardwareConcurrency: cores });
      expect(deviceTier()).toBe('low');
    }
  });

  it('is high with more than four cores', () => {
    for (const cores of [6, 8, 16]) {
      fakeBrowser({ userAgent: UA_ANDROID, hardwareConcurrency: cores });
      expect(deviceTier()).toBe('high');
    }
  });

  it('is low with 3 GB of memory or less, however many cores', () => {
    for (const memory of [0.5, 1, 2, 3]) {
      fakeBrowser({ userAgent: UA_ANDROID, hardwareConcurrency: 8, deviceMemory: memory });
      expect(deviceTier()).toBe('low');
    }
  });

  it('is high with plenty of memory and cores', () => {
    fakeBrowser({ userAgent: UA_ANDROID, hardwareConcurrency: 8, deviceMemory: 4 });
    expect(deviceTier()).toBe('high');
    fakeBrowser({ userAgent: UA_WINDOWS, hardwareConcurrency: 12, deviceMemory: 8 });
    expect(deviceTier()).toBe('high');
  });

  it('is low with plenty of memory but few cores', () => {
    fakeBrowser({ userAgent: UA_ANDROID, hardwareConcurrency: 4, deviceMemory: 8 });
    expect(deviceTier()).toBe('low');
  });

  it('is high when the browser tells nothing', () => {
    fakeBrowser({ userAgent: UA_WINDOWS });
    expect(deviceTier()).toBe('high');
  });

  it('ignores values that make no sense', () => {
    fakeBrowser({ hardwareConcurrency: 0 });
    expect(deviceTier()).toBe('high');
    fakeBrowser({ hardwareConcurrency: Number.NaN, deviceMemory: Number.NaN });
    expect(deviceTier()).toBe('high');
    fakeBrowser({ hardwareConcurrency: 'four' as unknown as number });
    expect(deviceTier()).toBe('high');
  });

  it('does not judge iPhones and iPads by the core count Safari reports', () => {
    fakeBrowser({ userAgent: UA_IPHONE, maxTouchPoints: 5, hardwareConcurrency: 4 });
    expect(deviceTier()).toBe('high');
    fakeBrowser({ userAgent: UA_MAC, maxTouchPoints: 5, hardwareConcurrency: 4 });
    expect(deviceTier()).toBe('high');
  });

  it('still judges a real Mac by its cores', () => {
    fakeBrowser({ userAgent: UA_MAC, maxTouchPoints: 0, hardwareConcurrency: 4 });
    expect(deviceTier()).toBe('low');
    fakeBrowser({ userAgent: UA_MAC, maxTouchPoints: 0, hardwareConcurrency: 8 });
    expect(deviceTier()).toBe('high');
  });
});

describe('page visibility', () => {
  it('reads the current state', () => {
    const browser = fakeBrowser();
    expect(isPageVisible()).toBe(true);
    browser.page.visibilityState = 'hidden';
    expect(isPageVisible()).toBe(false);
  });

  it('reports when the page is hidden and shown again', () => {
    const browser = fakeBrowser();
    const callback = vi.fn();
    onVisibilityChange(callback);
    expect(callback).not.toHaveBeenCalled();

    browser.setVisibility('hidden');
    browser.setVisibility('visible');
    expect(callback.mock.calls).toEqual([[false], [true]]);
  });

  it('reports each change only once when several events describe it', () => {
    const browser = fakeBrowser();
    const callback = vi.fn();
    onVisibilityChange(callback);

    // Leaving the page: browsers fire pagehide and visibilitychange.
    browser.view.dispatchEvent(new Event('pagehide'));
    browser.setVisibility('hidden');
    expect(callback.mock.calls).toEqual([[false]]);

    // Coming back from the back/forward cache: pageshow and visibilitychange.
    browser.page.visibilityState = 'visible';
    browser.view.dispatchEvent(new Event('pageshow'));
    browser.page.dispatchEvent(new Event('visibilitychange'));
    expect(callback.mock.calls).toEqual([[false], [true]]);
  });

  it('treats pagehide alone as hidden', () => {
    const browser = fakeBrowser();
    const callback = vi.fn();
    onVisibilityChange(callback);
    browser.view.dispatchEvent(new Event('pagehide'));
    expect(callback.mock.calls).toEqual([[false]]);
  });

  it('does not report a pageshow that leaves the page hidden', () => {
    const browser = fakeBrowser();
    const callback = vi.fn();
    onVisibilityChange(callback);
    browser.setVisibility('hidden');
    browser.view.dispatchEvent(new Event('pageshow'));
    expect(callback.mock.calls).toEqual([[false]]);
  });

  it('ignores repeated events that change nothing', () => {
    const browser = fakeBrowser();
    const callback = vi.fn();
    onVisibilityChange(callback);
    browser.setVisibility('visible');
    browser.view.dispatchEvent(new Event('pageshow'));
    expect(callback).not.toHaveBeenCalled();
  });

  it('reports the first change to visible when the page started hidden', () => {
    const browser = fakeBrowser();
    browser.page.visibilityState = 'hidden';
    const callback = vi.fn();
    onVisibilityChange(callback);
    browser.setVisibility('hidden');
    expect(callback).not.toHaveBeenCalled();
    browser.setVisibility('visible');
    expect(callback.mock.calls).toEqual([[true]]);
  });

  it('does not react to the window losing focus', () => {
    const browser = fakeBrowser();
    const callback = vi.fn();
    onVisibilityChange(callback);
    browser.view.dispatchEvent(new Event('blur'));
    browser.view.dispatchEvent(new Event('focus'));
    expect(callback).not.toHaveBeenCalled();
  });

  it('stops reporting after unsubscribing', () => {
    const browser = fakeBrowser();
    const stopped = vi.fn();
    const kept = vi.fn();
    const stop = onVisibilityChange(stopped);
    onVisibilityChange(kept);
    stop();
    stop();
    browser.setVisibility('hidden');
    browser.view.dispatchEvent(new Event('pagehide'));
    browser.page.visibilityState = 'visible';
    browser.view.dispatchEvent(new Event('pageshow'));
    expect(stopped).not.toHaveBeenCalled();
    expect(kept.mock.calls).toEqual([[false], [true]]);
  });

  it('removes exactly the listeners it added', () => {
    const browser = fakeBrowser();
    const added: string[] = [];
    const removed: string[] = [];
    for (const target of [browser.page, browser.view]) {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      target.addEventListener = (type: string, listener: EventListener) => {
        added.push(type);
        add(type, listener);
      };
      target.removeEventListener = (type: string, listener: EventListener) => {
        removed.push(type);
        remove(type, listener);
      };
    }
    const stop = onVisibilityChange(() => {});
    expect(added.sort()).toEqual(['pagehide', 'pageshow', 'visibilitychange']);
    stop();
    expect(removed.sort()).toEqual(['pagehide', 'pageshow', 'visibilitychange']);
  });
});

describe('now', () => {
  it('uses performance.now()', () => {
    vi.stubGlobal('performance', { now: () => 1234.5 });
    const wallClock = vi.spyOn(Date, 'now');
    expect(now()).toBe(1234.5);
    expect(wallClock).not.toHaveBeenCalled();
  });

  it('falls back to the wall clock when there is no performance object', () => {
    vi.stubGlobal('performance', undefined);
    vi.spyOn(Date, 'now').mockReturnValue(42);
    expect(now()).toBe(42);
  });

  it('falls back when performance has no now()', () => {
    vi.stubGlobal('performance', {});
    vi.spyOn(Date, 'now').mockReturnValue(43);
    expect(now()).toBe(43);
  });
});

describe('vibration', () => {
  it('reports whether the browser can vibrate', () => {
    fakeBrowser({ vibrate: () => true });
    expect(canVibrate()).toBe(true);
    fakeBrowser({});
    expect(canVibrate()).toBe(false);
  });

  it('passes a duration or a pattern on to the browser', () => {
    const calls: unknown[] = [];
    fakeBrowser({
      vibrate: (pattern) => {
        calls.push(pattern);
        return true;
      },
    });
    const pattern: readonly number[] = Object.freeze([15, 40, 30]);
    expect(vibrate(10)).toBe(true);
    expect(vibrate(pattern)).toBe(true);
    expect(calls).toEqual([10, [15, 40, 30]]);
  });

  it('calls vibrate as a method of navigator, as browsers require', () => {
    let receiver: unknown = null;
    fakeBrowser({
      vibrate(this: unknown) {
        receiver = this;
        return true;
      },
    });
    vibrate(10);
    expect(receiver).toBe(navigator);
  });

  it('returns what the browser answered', () => {
    fakeBrowser({ vibrate: () => false });
    expect(vibrate(10)).toBe(false);
  });

  it('never throws, even when the browser does', () => {
    fakeBrowser({
      vibrate: () => {
        throw new Error('not allowed in this frame');
      },
    });
    expect(() => vibrate(10)).not.toThrow();
    expect(vibrate(10)).toBe(false);
  });

  it('returns false without vibration support', () => {
    fakeBrowser({});
    expect(vibrate(10)).toBe(false);
  });
});
