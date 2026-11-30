// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type KeyPress, type KeyRelease, KeySource } from './keyboard';

let keys: KeySource;
let pressed: KeyPress[];
let released: KeyRelease[];
const extraElements: HTMLElement[] = [];

/** Dispatches a key event the way a browser would: on the focused element, bubbling upwards. */
function key(
  type: 'keydown' | 'keyup',
  code: string,
  init: KeyboardEventInit = {},
  on: EventTarget = document.body,
): void {
  on.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init }));
}

/** Adds an element to the page; it is removed again after the test. */
function add<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  document.body.appendChild(element);
  extraElements.push(element);
  return element;
}

beforeEach(() => {
  keys = new KeySource();
  pressed = [];
  released = [];
  keys.pressed.connect((event) => pressed.push(event));
  keys.released.connect((event) => released.push(event));
});

afterEach(() => {
  keys.destroy();
  for (const element of extraElements) element.remove();
  extraElements.length = 0;
});

describe('KeySource: press and release', () => {
  it('reports a key going down and coming up by its physical code', () => {
    key('keydown', 'KeyA');
    expect(pressed).toEqual([{ code: 'KeyA', repeat: false }]);
    expect(keys.isDown('KeyA')).toBe(true);

    key('keyup', 'KeyA');
    expect(released).toEqual([{ code: 'KeyA' }]);
    expect(keys.isDown('KeyA')).toBe(false);
  });

  it('tracks several keys at once', () => {
    key('keydown', 'ArrowLeft');
    key('keydown', 'Space');
    key('keyup', 'ArrowLeft');
    expect(keys.isDown('ArrowLeft')).toBe(false);
    expect(keys.isDown('Space')).toBe(true);
    expect(keys.isDown('KeyZ')).toBe(false);
  });

  it('passes on the automatic repeats of a held key', () => {
    key('keydown', 'ArrowUp');
    key('keydown', 'ArrowUp', { repeat: true });
    key('keydown', 'ArrowUp', { repeat: true });
    expect(pressed).toEqual([
      { code: 'ArrowUp', repeat: false },
      { code: 'ArrowUp', repeat: true },
      { code: 'ArrowUp', repeat: true },
    ]);
    key('keyup', 'ArrowUp');
    expect(released).toEqual([{ code: 'ArrowUp' }]);
  });

  it('ignores repeats of a key whose press it never reported', () => {
    key('keydown', 'ArrowUp', { repeat: true });
    expect(pressed).toEqual([]);
    expect(keys.isDown('ArrowUp')).toBe(false);
  });

  it('ignores the release of a key that is not held', () => {
    key('keyup', 'KeyA');
    expect(released).toEqual([]);
  });

  it('ignores events without a code', () => {
    key('keydown', '');
    expect(pressed).toEqual([]);
  });

  it('lets Shift through: it is a normal game key', () => {
    key('keydown', 'ShiftLeft', { shiftKey: true });
    key('keydown', 'KeyA', { shiftKey: true });
    expect(pressed.map((event) => event.code)).toEqual(['ShiftLeft', 'KeyA']);
  });
});

describe('KeySource: keys that belong to someone else', () => {
  it.each(['input', 'textarea', 'select'] as const)('ignores typing in a <%s>', (tag) => {
    const field = add(tag);
    key('keydown', 'KeyA', {}, field);
    expect(pressed).toEqual([]);
    expect(keys.isDown('KeyA')).toBe(false);
  });

  it('ignores typing in a contenteditable element and in its children', () => {
    const editor = add('div');
    editor.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    editor.appendChild(child);
    key('keydown', 'KeyA', {}, editor);
    key('keydown', 'KeyB', {}, child);
    expect(pressed).toEqual([]);
  });

  it('still hears keys while a button or the page itself has the focus', () => {
    const button = add('button');
    key('keydown', 'Space', {}, button);
    key('keydown', 'Enter', {}, window);
    expect(pressed.map((event) => event.code)).toEqual(['Space', 'Enter']);
  });

  it.each([
    ['ctrlKey', 'KeyR'],
    ['metaKey', 'KeyC'],
    ['altKey', 'ArrowLeft'],
  ])('ignores combinations with %s', (modifier, code) => {
    key('keydown', code, { [modifier]: true });
    expect(pressed).toEqual([]);
    expect(keys.isDown(code)).toBe(false);
  });

  it('never reports the Ctrl, Alt and Meta keys themselves', () => {
    key('keydown', 'ControlLeft', { ctrlKey: true });
    key('keydown', 'AltLeft', { altKey: true });
    key('keydown', 'MetaLeft', { metaKey: true });
    expect(pressed).toEqual([]);
  });

  it('releases held keys when a browser shortcut starts: their key-up may never come', () => {
    key('keydown', 'KeyD');
    key('keydown', 'MetaLeft', { metaKey: true });
    expect(released).toEqual([{ code: 'KeyD' }]);
    expect(keys.isDown('KeyD')).toBe(false);

    // The key is physically still down: its repeats must not bring it back.
    key('keydown', 'KeyD', { repeat: true });
    expect(pressed).toHaveLength(1);
  });

  it('always reports the release of a key it reported, wherever the focus went', () => {
    const field = add('input');
    key('keydown', 'KeyW');
    key('keyup', 'KeyW', { ctrlKey: true }, field);
    expect(released).toEqual([{ code: 'KeyW' }]);
  });
});

describe('KeySource: releaseAll', () => {
  it('reports every held key as released', () => {
    key('keydown', 'KeyA');
    key('keydown', 'KeyB');
    keys.releaseAll();
    expect(released).toEqual([{ code: 'KeyA' }, { code: 'KeyB' }]);
    expect(keys.isDown('KeyA')).toBe(false);
    expect(keys.isDown('KeyB')).toBe(false);
  });

  it('does not report the late key-up of a key it already released', () => {
    key('keydown', 'KeyA');
    keys.releaseAll();
    key('keyup', 'KeyA');
    expect(released).toHaveLength(1);
  });

  it('does nothing when no key is held', () => {
    keys.releaseAll();
    expect(released).toEqual([]);
  });

  it('runs when the window loses focus', () => {
    key('keydown', 'Space');
    window.dispatchEvent(new Event('blur'));
    expect(released).toEqual([{ code: 'Space' }]);
    expect(keys.isDown('Space')).toBe(false);
  });

  it('is safe to call again from a listener', () => {
    keys.released.connect(() => keys.releaseAll());
    key('keydown', 'KeyA');
    key('keydown', 'KeyB');
    keys.releaseAll();
    expect(released).toEqual([{ code: 'KeyA' }, { code: 'KeyB' }]);
  });
});

describe('KeySource: lifetime', () => {
  it('listens on the window it is given', () => {
    const other = new EventTarget();
    const own = new KeySource(other as unknown as Window);
    const seen: string[] = [];
    own.pressed.connect((event) => seen.push(event.code));

    key('keydown', 'KeyA');
    expect(seen).toEqual([]);
    other.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB' }));
    expect(seen).toEqual(['KeyB']);
    own.destroy();
  });

  it('destroy() removes its listeners and forgets held keys', () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    key('keydown', 'KeyA');
    keys.destroy();
    expect(remove.mock.calls.map((call) => call[0]).sort()).toEqual(['blur', 'keydown', 'keyup']);
    expect(keys.isDown('KeyA')).toBe(false);

    key('keydown', 'KeyB');
    key('keyup', 'KeyA');
    expect(pressed).toHaveLength(1);
    expect(released).toEqual([]);
    expect(keys.isDown('KeyB')).toBe(false);
  });

  it('destroy() can be called twice', () => {
    keys.destroy();
    expect(() => keys.destroy()).not.toThrow();
  });
});
