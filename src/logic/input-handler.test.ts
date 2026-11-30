// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PointerSample } from '@/engine/api';
import { KeySource } from '@/engine/keyboard';
import { PointerSource } from '@/engine/pointer';
import { createRng } from '@/engine/rng';
import type { ActionEvent } from './api';
import { InputHandler } from './input-handler';
import { FakeKeys, FakePointers } from './test-fakes';

let pointers: FakePointers;
let keys: FakeKeys;
let input: InputHandler;
/** Everything the handler delivered, in order. */
let log: string[];

function listenToPointers(): void {
  input.pointerDown.connect((s) => log.push(`down ${s.id} ${s.x},${s.y}`));
  input.pointerMove.connect((s) => log.push(`move ${s.id} ${s.x},${s.y}`));
  input.pointerUp.connect((s) =>
    log.push(`up ${s.id} ${s.x},${s.y}${s.cancelled ? ' cancelled' : ''}`),
  );
}

function listenToAction(action: string): void {
  input.onAction(action, (event) => log.push(`${event.action} ${event.phase} ${event.value}`));
}

beforeEach(() => {
  pointers = new FakePointers();
  keys = new FakeKeys();
  input = new InputHandler(pointers, keys);
  log = [];
  listenToPointers();
  listenToAction('thrust');
  listenToAction('fire');
  input.bindKeys({ thrust: ['ArrowUp', 'KeyW'], fire: ['Space'] });
});

describe('InputHandler: the gate', () => {
  it('starts closed', () => {
    expect(input.enabled).toBe(false);
  });

  it('reports whether it is open', () => {
    input.setEnabled(true);
    expect(input.enabled).toBe(true);
    input.setEnabled(false);
    expect(input.enabled).toBe(false);
  });

  it('drops every pointer event while closed', () => {
    pointers.touch(1, 10, 20);
    pointers.drag(1, 30, 40);
    pointers.lift(1);
    expect(log).toEqual([]);
    expect(input.pointers.size).toBe(0);
  });

  it('drops every key while closed', () => {
    keys.keyDown('ArrowUp');
    expect(input.isHeld('thrust')).toBe(false);
    keys.keyUp('ArrowUp');
    expect(log).toEqual([]);
  });

  it('drops press, release and trigger calls while closed', () => {
    input.press('thrust');
    expect(input.isHeld('thrust')).toBe(false);
    input.release('thrust');
    input.trigger('fire');
    input.trigger('thrust', 0.5);
    expect(log).toEqual([]);
  });

  it('does not deliver later what happened while it was closed', () => {
    pointers.touch(1, 10, 20);
    keys.keyDown('ArrowUp');
    input.press('fire');

    input.setEnabled(true);

    expect(log).toEqual([]);
    expect(input.pointers.size).toBe(0);
    expect(input.isHeld('thrust')).toBe(false);
    expect(input.isHeld('fire')).toBe(false);
  });

  it('ignores a finger that went down while closed until it is lifted and put down again', () => {
    pointers.touch(1, 10, 20);
    input.setEnabled(true);
    pointers.drag(1, 30, 40);
    pointers.lift(1, 50, 60);
    expect(log).toEqual([]);

    pointers.touch(1, 5, 5);
    expect(log).toEqual(['down 1 5,5']);
  });

  it('ignores a key that went down while closed until it is pressed again', () => {
    keys.keyDown('ArrowUp');
    input.setEnabled(true);
    keys.keyDown('ArrowUp', true);
    keys.keyDown('ArrowUp', true);
    keys.keyUp('ArrowUp');
    expect(log).toEqual([]);

    keys.keyDown('ArrowUp');
    expect(log).toEqual(['thrust press 1']);
  });

  it('does nothing when asked for the state it already has', () => {
    input.setEnabled(false);
    expect(pointers.cancelAllCalls).toBe(0);
    input.setEnabled(true);
    input.press('thrust');
    input.setEnabled(true);
    expect(log).toEqual(['thrust press 1']);
    expect(input.isHeld('thrust')).toBe(true);
  });
});

describe('InputHandler: pointers while open', () => {
  beforeEach(() => input.setEnabled(true));

  it('passes on down, move and up', () => {
    pointers.touch(4, 10, 20);
    pointers.drag(4, 11, 22);
    pointers.drag(4, 15, 30);
    pointers.lift(4, 16, 31);
    expect(log).toEqual(['down 4 10,20', 'move 4 11,22', 'move 4 15,30', 'up 4 16,31']);
  });

  it('keeps the pointers that are down in `pointers`', () => {
    pointers.touch(1, 10, 20);
    pointers.touch(2, 100, 200);
    expect(Array.from(input.pointers.keys())).toEqual([1, 2]);
    expect(input.pointers.get(2)).toEqual({
      id: 2,
      x: 100,
      y: 200,
      kind: 'touch',
      cancelled: false,
    });

    pointers.drag(2, 110, 210);
    expect(input.pointers.get(2)).toMatchObject({ x: 110, y: 210 });

    pointers.lift(1);
    expect(Array.from(input.pointers.keys())).toEqual([2]);
  });

  it('hands move listeners the live sample from `pointers`', () => {
    const seen: PointerSample[] = [];
    input.pointerMove.connect((sample) => seen.push(sample));
    pointers.touch(1, 0, 0);
    pointers.drag(1, 5, 5);
    pointers.drag(1, 9, 9);
    expect(seen[0]).toBe(input.pointers.get(1));
    expect(seen[1]).toBe(seen[0]);
  });

  it('passes on an up that the source cancelled', () => {
    pointers.touch(1, 10, 20);
    pointers.cancelAll();
    expect(log).toEqual(['down 1 10,20', 'up 1 10,20 cancelled']);
    expect(input.pointers.size).toBe(0);
  });
});

describe('InputHandler: closing the gate releases pointers', () => {
  beforeEach(() => input.setEnabled(true));

  it('ends every pointer that is down with one cancelled up at its last position', () => {
    pointers.touch(1, 10, 20);
    pointers.touch(2, 100, 200);
    pointers.drag(2, 120, 220);
    log.length = 0;

    input.setEnabled(false);

    expect(log).toEqual(['up 1 10,20 cancelled', 'up 2 120,220 cancelled']);
    expect(input.pointers.size).toBe(0);
  });

  it('tells the source to forget its pointers too', () => {
    pointers.touch(1);
    input.setEnabled(false);
    expect(pointers.cancelAllCalls).toBe(1);
  });

  it('delivers nothing from a finger that stays down across the pause', () => {
    pointers.touch(1, 10, 20);
    input.setEnabled(false);
    input.setEnabled(true);
    log.length = 0;

    pointers.drag(1, 30, 40);
    pointers.lift(1, 30, 40);
    expect(log).toEqual([]);

    pointers.touch(1, 1, 2);
    pointers.lift(1, 3, 4);
    expect(log).toEqual(['down 1 1,2', 'up 1 3,4']);
  });

  it('is already closed when the cancelled up arrives', () => {
    let enabledInside: boolean | null = null;
    input.pointerUp.connect(() => {
      enabledInside = input.enabled;
      input.press('thrust');
    });
    pointers.touch(1);
    input.setEnabled(false);
    expect(enabledInside).toBe(false);
    expect(log.filter((line) => line.startsWith('thrust'))).toEqual([]);
  });
});

describe('InputHandler: actions from keys', () => {
  beforeEach(() => input.setEnabled(true));

  it('turns a bound key into press and release', () => {
    keys.keyDown('Space');
    expect(input.isHeld('fire')).toBe(true);
    keys.keyUp('Space');
    expect(input.isHeld('fire')).toBe(false);
    expect(log).toEqual(['fire press 1', 'fire release 0']);
  });

  it('ignores key repeat', () => {
    keys.keyDown('ArrowUp');
    keys.keyDown('ArrowUp', true);
    keys.keyDown('ArrowUp', true);
    keys.keyUp('ArrowUp');
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
  });

  it('ignores keys that are not bound', () => {
    keys.keyDown('KeyQ');
    keys.keyUp('KeyQ');
    expect(log).toEqual([]);
  });

  it('holds an action from the first of its keys down to the last one up', () => {
    keys.keyDown('ArrowUp');
    keys.keyDown('KeyW');
    keys.keyUp('ArrowUp');
    expect(input.isHeld('thrust')).toBe(true);
    keys.keyUp('KeyW');
    expect(input.isHeld('thrust')).toBe(false);
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
  });

  it('adds bindings without dropping earlier ones', () => {
    input.bindKeys({ fire: ['Enter'] });
    keys.keyDown('Enter');
    keys.keyUp('Enter');
    keys.keyDown('Space');
    keys.keyUp('Space');
    expect(log).toEqual(['fire press 1', 'fire release 0', 'fire press 1', 'fire release 0']);
  });

  it('moves a key that is bound again to its new action', () => {
    input.bindKeys({ fire: ['KeyW'] });
    keys.keyDown('KeyW');
    expect(log).toEqual(['fire press 1']);
  });

  it('releases the action that was pressed, even if the key was rebound meanwhile', () => {
    keys.keyDown('KeyW');
    input.bindKeys({ fire: ['KeyW'] });
    keys.keyUp('KeyW');
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
    expect(input.isHeld('fire')).toBe(false);
  });

  it('accepts bindings while the gate is closed', () => {
    input.setEnabled(false);
    input.bindKeys({ fire: ['KeyF'] });
    input.setEnabled(true);
    keys.keyDown('KeyF');
    expect(log).toEqual(['fire press 1']);
  });
});

describe('InputHandler: actions from the game’s own controls', () => {
  beforeEach(() => input.setEnabled(true));

  it('brackets a hold with press and release', () => {
    input.press('thrust');
    expect(input.isHeld('thrust')).toBe(true);
    input.release('thrust');
    expect(input.isHeld('thrust')).toBe(false);
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
  });

  it('presses once however often press is called', () => {
    input.press('thrust');
    input.press('thrust');
    input.release('thrust');
    input.release('thrust');
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
  });

  it('ignores a release without a press', () => {
    input.release('thrust');
    expect(log).toEqual([]);
  });

  it('keeps an action held while a key or a control still holds it', () => {
    input.press('thrust');
    keys.keyDown('ArrowUp');
    input.release('thrust');
    expect(input.isHeld('thrust')).toBe(true);
    keys.keyUp('ArrowUp');
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);

    log.length = 0;
    keys.keyDown('ArrowUp');
    input.press('thrust');
    keys.keyUp('ArrowUp');
    expect(input.isHeld('thrust')).toBe(true);
    input.release('thrust');
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
  });

  it('delivers a tap like a quick key press: press, then release', () => {
    input.trigger('fire');
    expect(log).toEqual(['fire press 1', 'fire release 0']);
    expect(input.isHeld('fire')).toBe(false);
  });

  it('reports the action as held while the press of a tap is delivered', () => {
    const heldInside: boolean[] = [];
    input.onAction('fire', (event) => {
      if (event.phase === 'press') heldInside.push(input.isHeld('fire'));
    });
    input.trigger('fire');
    expect(heldInside).toEqual([true]);
  });

  it('ignores a tap on an action that is being held', () => {
    keys.keyDown('Space');
    input.trigger('fire');
    keys.keyUp('Space');
    expect(log).toEqual(['fire press 1', 'fire release 0']);
  });

  it('delivers an analog value as one change, kept within 0..1', () => {
    input.trigger('thrust', 0.25);
    input.trigger('thrust', 7);
    input.trigger('thrust', -1);
    input.trigger('thrust', 0);
    input.trigger('thrust', 1);
    input.trigger('thrust', Number.NaN);
    input.trigger('thrust', 'full' as unknown as number);
    expect(log).toEqual([
      'thrust change 0.25',
      'thrust change 1',
      'thrust change 0',
      'thrust change 0',
      'thrust change 1',
    ]);
    expect(input.isHeld('thrust')).toBe(false);
  });

  it('delivers an analog change independently of a hold on the same action', () => {
    keys.keyDown('ArrowUp');
    input.trigger('thrust', 0.5);
    keys.keyUp('ArrowUp');
    expect(log).toEqual(['thrust press 1', 'thrust change 0.5', 'thrust release 0']);
  });

  it('lets one handler serve keys, taps and tap buttons by skipping the release', () => {
    let fired = 0;
    input.onAction('fire', (event) => {
      if (event.phase !== 'release') fired++;
    });
    keys.keyDown('Space');
    keys.keyUp('Space');
    input.trigger('fire');
    // The UI kit's bindTap() passes a value (1 unless told otherwise).
    input.trigger('fire', 1);
    expect(fired).toBe(3);
  });

  it('delivers frozen events to every listener and stops when unsubscribed', () => {
    const events: ActionEvent[] = [];
    const stop = input.onAction('fire', (event) => events.push(event));
    input.trigger('fire');
    input.trigger('fire', 0.5);
    stop();
    input.trigger('fire', 1);
    expect(events).toEqual([
      { action: 'fire', phase: 'press', value: 1 },
      { action: 'fire', phase: 'release', value: 0 },
      { action: 'fire', phase: 'change', value: 0.5 },
    ]);
    expect(Object.isFrozen(events[0])).toBe(true);
    // The listener from beforeEach heard all four events.
    expect(log).toHaveLength(4);
  });

  it('accepts actions nobody listens to', () => {
    input.press('unknown');
    expect(input.isHeld('unknown')).toBe(true);
    input.release('unknown');
    input.trigger('unknown');
    input.trigger('unknown', 0.5);
    expect(log).toEqual([]);
  });
});

describe('InputHandler: closing the gate releases actions', () => {
  beforeEach(() => input.setEnabled(true));

  it('releases every held action exactly once', () => {
    keys.keyDown('ArrowUp');
    keys.keyDown('KeyW');
    input.press('thrust');
    input.press('fire');
    log.length = 0;

    input.setEnabled(false);

    expect(log).toEqual(['thrust release 0', 'fire release 0']);
    expect(input.isHeld('thrust')).toBe(false);
    expect(input.isHeld('fire')).toBe(false);
  });

  it('forgets held keys, so a late key-up or repeat does nothing', () => {
    keys.keyDown('ArrowUp');
    input.setEnabled(false);
    expect(keys.releaseAllCalls).toBe(1);
    input.setEnabled(true);
    log.length = 0;

    keys.keyDown('ArrowUp', true);
    keys.keyUp('ArrowUp');
    expect(log).toEqual([]);
    expect(input.isHeld('thrust')).toBe(false);

    keys.keyDown('ArrowUp');
    keys.keyUp('ArrowUp');
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
  });

  it('forgets held controls, so a late release does nothing', () => {
    input.press('thrust');
    input.setEnabled(false);
    input.setEnabled(true);
    log.length = 0;

    input.release('thrust');
    expect(log).toEqual([]);

    input.press('thrust');
    expect(log).toEqual(['thrust press 1']);
  });

  it('lets a control press again after the pause without a release in between', () => {
    input.press('thrust');
    input.setEnabled(false);
    input.setEnabled(true);
    log.length = 0;

    input.press('thrust');

    expect(log).toEqual(['thrust press 1']);
    expect(input.isHeld('thrust')).toBe(true);
  });

  it('forgets held keys by itself, whatever the key source does', () => {
    // A source that keeps quiet when told to release everything.
    const quietKeys = new FakeKeys();
    quietKeys.releaseAll = () => {};
    const handler = new InputHandler(new FakePointers(), quietKeys);
    const heard: string[] = [];
    handler.onAction('thrust', (event) => heard.push(event.phase));
    handler.bindKeys({ thrust: ['ArrowUp'] });
    handler.setEnabled(true);
    quietKeys.keyDown('ArrowUp');

    handler.setEnabled(false);
    handler.setEnabled(true);
    // The key-up got lost (the window had lost focus); the key is simply pressed again.
    quietKeys.keyDown('ArrowUp');

    expect(heard).toEqual(['press', 'release', 'press']);
  });

  it('is already closed when the releases arrive, and drops what they try to start', () => {
    const enabledInside: boolean[] = [];
    input.onAction('thrust', (event) => {
      if (event.phase !== 'release') return;
      enabledInside.push(input.enabled);
      input.press('fire');
      input.trigger('fire');
      input.trigger('thrust', 1);
    });
    input.press('thrust');
    log.length = 0;

    input.setEnabled(false);

    expect(enabledInside).toEqual([false]);
    expect(log).toEqual(['thrust release 0']);
    expect(input.isHeld('fire')).toBe(false);
  });

  it('releases pointers and actions together', () => {
    pointers.touch(1, 10, 20);
    keys.keyDown('Space');
    log.length = 0;
    input.setEnabled(false);
    expect(log).toEqual(['up 1 10,20 cancelled', 'fire release 0']);
  });

  it('releases a control once when its press closes the gate', () => {
    input.onAction('fire', (event) => {
      if (event.phase === 'press') input.setEnabled(false);
    });
    input.press('fire');
    input.release('fire');
    expect(log).toEqual(['fire press 1', 'fire release 0']);
    expect(input.isHeld('fire')).toBe(false);
  });

  it('releases a tap once when its press closes the gate', () => {
    input.onAction('fire', (event) => {
      if (event.phase === 'press') input.setEnabled(false);
    });
    input.trigger('fire');
    expect(log).toEqual(['fire press 1', 'fire release 0']);
    expect(input.isHeld('fire')).toBe(false);
  });

  it('releases a key once when its press closes the gate', () => {
    input.onAction('thrust', (event) => {
      if (event.phase === 'press') input.setEnabled(false);
    });
    keys.keyDown('ArrowUp');
    keys.keyUp('ArrowUp');
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
  });

  it('releases only once when closed twice', () => {
    input.press('thrust');
    input.setEnabled(false);
    input.setEnabled(false);
    expect(log).toEqual(['thrust press 1', 'thrust release 0']);
    expect(pointers.cancelAllCalls).toBe(1);
  });
});

describe('InputHandler: whatever happens, nothing stays stuck', () => {
  it('pairs every down with one up and every press with one release', () => {
    const random = createRng(20231013);
    const actions = ['thrust', 'fire'];
    const codes = ['ArrowUp', 'KeyW', 'Space', 'KeyQ'];

    // What a game would believe from the events alone.
    const pointersDown = new Set<number>();
    const actionsHeld = new Set<string>();
    // Collected here and checked at the end: a signal catches what its listeners
    // throw, so an expect() inside a listener could never fail the test.
    const violations: string[] = [];

    input.pointerDown.connect((sample) => {
      if (!input.enabled) violations.push(`down ${sample.id} while closed`);
      if (pointersDown.has(sample.id)) violations.push(`down ${sample.id} twice`);
      pointersDown.add(sample.id);
    });
    input.pointerMove.connect((sample) => {
      if (!input.enabled) violations.push(`move ${sample.id} while closed`);
      if (!pointersDown.has(sample.id)) violations.push(`move ${sample.id} without down`);
    });
    input.pointerUp.connect((sample) => {
      if (!pointersDown.delete(sample.id)) violations.push(`up ${sample.id} without down`);
      // An up that arrives while the gate is closed can only be the cancelled one.
      if (!input.enabled && !sample.cancelled)
        violations.push(`plain up ${sample.id} while closed`);
    });
    for (const action of actions) {
      input.onAction(action, (event) => {
        if (event.phase === 'press') {
          if (!input.enabled) violations.push(`${action} pressed while closed`);
          if (actionsHeld.has(action)) violations.push(`${action} pressed twice`);
          actionsHeld.add(action);
        } else if (event.phase === 'release') {
          if (!actionsHeld.delete(action)) violations.push(`${action} released without press`);
        } else if (!input.enabled) {
          violations.push(`${action} changed while closed`);
        }
      });
    }

    for (let step = 0; step < 5000; step++) {
      const id = random.int(1, 3);
      const action = random.pick(actions);
      const code = random.pick(codes);
      switch (random.int(0, 10)) {
        case 0:
          input.setEnabled(!input.enabled);
          break;
        case 1:
          pointers.touch(id, random.int(0, 300), random.int(0, 600));
          break;
        case 2:
          pointers.drag(id, random.int(0, 300), random.int(0, 600));
          break;
        case 3:
          pointers.lift(id);
          break;
        case 4:
          keys.keyDown(code);
          break;
        case 5:
          keys.keyDown(code, true);
          break;
        case 6:
          keys.keyUp(code);
          break;
        case 7:
          input.press(action);
          break;
        case 8:
          input.release(action);
          break;
        case 9:
          input.trigger(action);
          break;
        default:
          input.trigger(action, random.next());
          break;
      }

      // What the game believes always matches what the handler reports.
      expect(new Set(input.pointers.keys())).toEqual(pointersDown);
      for (const name of actions) expect(input.isHeld(name)).toBe(actionsHeld.has(name));
      if (!input.enabled) {
        expect(pointersDown.size).toBe(0);
        expect(actionsHeld.size).toBe(0);
      }
    }
    input.setEnabled(false);
    expect(violations).toEqual([]);
    expect(pointersDown.size).toBe(0);
    expect(actionsHeld.size).toBe(0);
  });
});

describe('InputHandler: destroy', () => {
  it('stops listening to the sources and disconnects its own listeners', () => {
    input.setEnabled(true);
    pointers.touch(1);
    keys.keyDown('ArrowUp');
    log.length = 0;

    input.destroy();

    expect(log).toEqual([]);
    expect(input.enabled).toBe(false);
    expect(input.pointers.size).toBe(0);
    expect(input.isHeld('thrust')).toBe(false);
    expect(pointers.down.listenerCount).toBe(0);
    expect(pointers.move.listenerCount).toBe(0);
    expect(pointers.up.listenerCount).toBe(0);
    expect(keys.pressed.listenerCount).toBe(0);
    expect(keys.released.listenerCount).toBe(0);

    pointers.touch(2);
    keys.keyDown('Space');
    input.setEnabled(true);
    input.trigger('fire');
    expect(log).toEqual([]);
  });
});

describe('InputHandler: with the real engine sources', () => {
  let canvas: HTMLCanvasElement;
  let pointerSource: PointerSource;
  let keySource: KeySource;

  function pointer(type: string, init: PointerEventInit): void {
    canvas.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: 'touch',
        ...init,
      }),
    );
  }

  function key(type: 'keydown' | 'keyup', code: string, repeat = false): void {
    document.body.dispatchEvent(
      new KeyboardEvent(type, { code, repeat, bubbles: true, cancelable: true }),
    );
  }

  beforeEach(() => {
    canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    canvas.getBoundingClientRect = () => ({ left: 100, top: 50 }) as DOMRect;
    pointerSource = new PointerSource(canvas);
    keySource = new KeySource();
    input = new InputHandler(pointerSource, keySource);
    log = [];
    listenToPointers();
    listenToAction('thrust');
    input.bindKeys({ thrust: ['ArrowUp'] });
  });

  afterEach(() => {
    input.destroy();
    pointerSource.destroy();
    keySource.destroy();
    canvas.remove();
  });

  it('delivers canvas-relative pointers and bound keys while open', () => {
    input.setEnabled(true);
    pointer('pointerdown', { clientX: 130, clientY: 90 });
    pointer('pointermove', { clientX: 140, clientY: 95 });
    pointer('pointerup', { clientX: 140, clientY: 95 });
    key('keydown', 'ArrowUp');
    key('keydown', 'ArrowUp', true);
    key('keyup', 'ArrowUp');
    expect(log).toEqual([
      'down 1 30,40',
      'move 1 40,45',
      'up 1 40,45',
      'thrust press 1',
      'thrust release 0',
    ]);
  });

  it('releases a finger and a key that stay down across a pause, and ignores them afterwards', () => {
    input.setEnabled(true);
    pointer('pointerdown', { clientX: 130, clientY: 90 });
    key('keydown', 'ArrowUp');
    log.length = 0;

    input.setEnabled(false);
    expect(log).toEqual(['up 1 30,40 cancelled', 'thrust release 0']);
    expect(pointerSource.active.size).toBe(0);
    expect(keySource.isDown('ArrowUp')).toBe(false);

    input.setEnabled(true);
    log.length = 0;
    pointer('pointermove', { clientX: 150, clientY: 99 });
    pointer('pointerup', { clientX: 150, clientY: 99 });
    key('keydown', 'ArrowUp', true);
    key('keyup', 'ArrowUp');
    expect(log).toEqual([]);

    pointer('pointerdown', { clientX: 101, clientY: 51 });
    key('keydown', 'ArrowUp');
    expect(log).toEqual(['down 1 1,1', 'thrust press 1']);
  });

  it('delivers nothing while closed', () => {
    pointer('pointerdown', { clientX: 130, clientY: 90 });
    pointer('pointermove', { clientX: 140, clientY: 95 });
    pointer('pointerup', { clientX: 140, clientY: 95 });
    key('keydown', 'ArrowUp');
    key('keyup', 'ArrowUp');
    expect(log).toEqual([]);
  });
});
