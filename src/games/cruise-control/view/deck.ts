/**
 * CRUISE CONTROL - the control deck at the bottom of the screen.
 *
 * Two parts, both real DOM so that every word is crisp, readable and reachable by
 * keyboard and screen reader:
 *
 *   THE POWER GAUGE  The lesson of the game in one picture. The gauge is a fixed
 *                  scale from 0 to 9.5 kW (all the power the electronics can pass on).
 *                  The warm wash (the "yellow box") is the sunlight the arrays deliver
 *                  right now, ending in an amber mark: it starts full and shrinks as
 *                  the spacecraft flies away from the Sun. The soft white blocks are
 *                  what the systems draw, one block each. Whatever reaches past the
 *                  amber mark turns red: that part comes out of the battery, and the
 *                  line under the gauge says so.
 *   THE CONTROLS   Engine (minus, level bars, plus), Heaters, Science and Check in.
 *                  Each button carries a small status light and says in words what
 *                  it is doing and what it draws. During the xenon pressure problem
 *                  the engine row turns into the "Switch to backup line" button.
 *
 * The deck never decides anything. Buttons only report actions to GameInput (so a
 * paused game ignores them), and sync() shows the state of the rules. sync() is
 * called every frame; it compares plain numbers and builds text or touches the page
 * only when something it shows has changed.
 */

import type { GameInput } from '@/logic/api';
import { h, setAttr, setText } from '@/ui/dom';
import { type IconName, icon, uniqueId } from '@/ui/kit';
import { CONFIG } from '../logic/config';
import type { CruiseState, EngineLock, LoadBreakdown } from '../logic/sim';
import { checkInBlocker, enginePowerAt, heaterPowerAt, MAX_THROTTLE } from '../logic/sim';
import { type CruiseIconName, cruiseIcon } from './icons';
import { heaterWord, kw, kwExact, STRINGS, say } from './text';

/** Names of the actions the deck reports (the game binds the same names to keys). */
export const ACTIONS = {
  throttleUp: 'throttle-up',
  throttleDown: 'throttle-down',
  heaters: 'heaters',
  science: 'science',
  checkIn: 'check-in',
  backupLine: 'backup-line',
} as const;

/** How much room the deck takes: chosen by the game from the height of the stage. */
export type DeckDensity = 'roomy' | 'regular' | 'compact';

/** What the deck shows besides the raw state of the rules. */
export interface DeckView {
  /** What each system draws right now. */
  readonly loads: LoadBreakdown;
  /** Highest engine level the sunlight powers with the other systems as they are. */
  readonly maxFit: number;
  /** True while an open science chance still needs data and the instruments are off. */
  readonly scienceCalling: boolean;
  /** True until the player has started the engine for the first time. */
  readonly engineCalling: boolean;
}

/** The scale of the power bar: the most the power electronics pass on, in kW. */
const SCALE_KW = CONFIG.power.usableLimitKw;
/** Bar positions are counted in steps of 1/BAR_STEPS of the bar. */
const BAR_STEPS = 400;

type LoadKey = 'systems' | 'engine' | 'heaters' | 'science' | 'radio';
const LOAD_KEYS: readonly LoadKey[] = ['systems', 'engine', 'heaters', 'science', 'radio'];

type PowerState = 'charging' | 'full' | 'draining' | 'safe';
const POWER_WORDS: Readonly<Record<PowerState, string>> = {
  charging: STRINGS['power.charging'],
  full: STRINGS['power.full'],
  draining: STRINGS['power.draining'],
  safe: STRINGS['power.safe'],
};
const POWER_STATES: readonly PowerState[] = ['charging', 'full', 'draining', 'safe'];

const LOCK_WORDS: Readonly<Record<Exclude<EngineLock, 'none'>, string>> = {
  'safe-mode': STRINGS['engine.lock.safe-mode'],
  anomaly: STRINGS['engine.lock.anomaly'],
  flyby: STRINGS['engine.lock.flyby'],
};
const LOCKS: readonly EngineLock[] = ['none', 'safe-mode', 'anomaly', 'flyby'];

/** Check-in button states. */
const CHECK_SENDING = -1;
const CHECK_NO_RADIO = -2;
const CHECK_SAFE = -3;

/** A labelled two-line button: a title with a status light, and a state line ("Low · 0.35 kW"). */
interface SystemButton {
  readonly el: HTMLButtonElement;
  /** The state word ("Low", "On", "Fix 62%"). */
  readonly state: HTMLSpanElement;
  /** What the system draws (" · 0.35 kW"); left out on the narrowest screens. */
  readonly draw: HTMLSpanElement;
}

/** A block of the power bar and the steps it was last drawn at. */
interface BarPiece {
  readonly el: HTMLElement;
  left: number;
  width: number;
}

function barPiece(el: HTMLElement): BarPiece {
  return { el, left: -1, width: -1 };
}

/** Moves a block of the bar, writing only the values that changed. Positions are in steps. */
function placePiece(piece: BarPiece, left: number, width: number): void {
  if (left !== piece.left) {
    piece.left = left;
    piece.el.style.left = `${(left * 100) / BAR_STEPS}%`;
  }
  if (width !== piece.width) {
    piece.width = width;
    piece.el.style.width = `${(width * 100) / BAR_STEPS}%`;
  }
}

/** Moves the mark at the end of the sunlight (its width comes from the style sheet). */
function placeMark(piece: BarPiece, left: number): void {
  if (left === piece.left) return;
  piece.left = left;
  piece.el.style.left = `${(left * 100) / BAR_STEPS}%`;
}

/** Steps of the bar that a power takes. */
function steps(kwValue: number): number {
  return Math.round((kwValue / SCALE_KW) * BAR_STEPS);
}

/** A boolean attribute or class that is written only when it changes. */
class Flag {
  private value: boolean | null = null;

  constructor(
    private readonly element: HTMLElement,
    private readonly write: (element: HTMLElement, on: boolean) => void,
  ) {}

  set(on: boolean): void {
    if (on === this.value) return;
    this.value = on;
    this.write(this.element, on);
  }
}

/** aria-disabled, the way the kit marks a control that cannot be used right now. */
function unavailable(element: HTMLElement): Flag {
  return new Flag(element, (el, on) => setAttr(el, 'aria-disabled', on ? 'true' : null));
}

function classFlag(element: HTMLElement, name: string): Flag {
  return new Flag(element, (el, on) => el.classList.toggle(name, on));
}

/** The control deck of Cruise Control. Build it once; call sync() every frame. */
export class Deck {
  /** The root element, appended to the game's panel. */
  readonly el: HTMLDivElement;

  private readonly input: GameInput;
  private readonly removers: (() => void)[] = [];

  // Power bar.
  private readonly sunValue: HTMLSpanElement;
  private readonly useValue: HTMLSpanElement;
  private readonly stateBox: HTMLSpanElement;
  private readonly stateWord: HTMLSpanElement;
  private readonly bar: HTMLDivElement;
  private readonly sunBox: BarPiece;
  private readonly edge: BarPiece;
  private readonly over: BarPiece;
  private readonly segments: Readonly<Record<LoadKey, BarPiece>>;
  private readonly overBudget: Flag;

  // Engine.
  private readonly engineRow: HTMLDivElement;
  private readonly down: HTMLButtonElement;
  private readonly up: HTMLButtonElement;
  private readonly engineValue: HTMLSpanElement;
  private readonly engineFits: HTMLSpanElement;
  /** A live region that repeats the engine level when it changes. */
  private readonly engineSaid: HTMLSpanElement;
  private readonly levelBars: HTMLElement[] = [];
  private readonly backup: HTMLButtonElement;
  private readonly flags: {
    readonly downOff: Flag;
    readonly upOff: Flag;
    readonly upCalling: Flag;
    readonly engineLocked: Flag;
    readonly enginePaused: Flag;
    readonly backupOff: Flag;
    readonly heatersOff: Flag;
    readonly scienceOff: Flag;
    readonly scienceCalling: Flag;
    readonly sciencePressed: Flag;
    readonly checkOff: Flag;
    readonly checkBusy: Flag;
    readonly checkStale: Flag;
  };

  // Other systems.
  private readonly heaters: SystemButton;
  private readonly science: SystemButton;
  private readonly checkIn: SystemButton;

  // What is on screen now, as plain numbers (-1: nothing shown yet).
  private shownSunTenths = -1;
  private shownUseTenths = -1;
  private shownState: PowerState | null = null;
  private shownLevel = -1;
  private shownFit = -1;
  private shownEngineKey = -1;
  private shownBackup: boolean | null = null;
  private shownHeaters = -1;
  private shownScience: boolean | null = null;
  private shownCheck = Number.NaN;

  constructor(input: GameInput) {
    this.input = input;

    // --- Power bar ---------------------------------------------------------
    this.sunValue = h('span', { class: 'pm-cc-power__num pm-num' });
    this.useValue = h('span', { class: 'pm-cc-power__num pm-num' });
    this.stateWord = h('span', { class: 'pm-cc-power__word' });
    const useBox = h(
      'span',
      { class: 'pm-cc-power__use' },
      h('span', { class: 'pm-cc-power__label' }, STRINGS['power.using']),
      this.useValue,
    );
    this.overBudget = classFlag(useBox, 'is-over');
    this.stateBox = h(
      'span',
      { class: 'pm-cc-power__state', aria: { live: 'polite' } },
      h(
        'span',
        { class: 'pm-cc-power__icons', aria: { hidden: true } },
        POWER_STATES.map((state) => this.stateIcon(state)),
      ),
      this.stateWord,
    );
    const sunBox = h('div', { class: 'pm-cc-bar__sun' });
    const edge = h('div', { class: 'pm-cc-bar__edge' });
    const over = h('div', { class: 'pm-cc-bar__over' });
    const segment = (load: LoadKey): HTMLDivElement =>
      h('div', { class: 'pm-cc-bar__seg', data: { load } });
    const blocks = LOAD_KEYS.map(segment);
    // The mark where the sunlight ends stands taller than the track, so it lies outside it.
    this.bar = h(
      'div',
      { class: 'pm-cc-bar', role: 'img' },
      h('div', { class: 'pm-cc-bar__track' }, sunBox, blocks, over),
      edge,
    );
    this.sunBox = barPiece(sunBox);
    this.edge = barPiece(edge);
    this.over = barPiece(over);
    this.segments = {
      systems: barPiece(blocks[0] as HTMLDivElement),
      engine: barPiece(blocks[1] as HTMLDivElement),
      heaters: barPiece(blocks[2] as HTMLDivElement),
      science: barPiece(blocks[3] as HTMLDivElement),
      radio: barPiece(blocks[4] as HTMLDivElement),
    };
    const power = h(
      'div',
      { class: 'pm-cc-power', role: 'group', aria: { label: STRINGS['power.group'] } },
      h(
        'div',
        { class: 'pm-cc-power__head' },
        h(
          'span',
          { class: 'pm-cc-power__sun' },
          icon('sun', 16),
          h('span', { class: 'pm-cc-power__label' }, STRINGS['power.sunlight']),
          this.sunValue,
        ),
        useBox,
      ),
      this.bar,
      this.stateBox,
    );

    // --- Engine --------------------------------------------------------------
    for (let level = 1; level <= MAX_THROTTLE; level++) {
      this.levelBars.push(h('i', { class: 'pm-cc-level', data: { level } }));
    }
    this.engineValue = h('span', { class: 'pm-cc-engine__value' });
    this.engineFits = h('span', { class: 'pm-sr-only' });
    // Screen readers hear a new engine level, but not every pause for a check-in.
    this.engineSaid = h('span', { class: 'pm-sr-only', aria: { live: 'polite' } });
    const lock = icon('lock', 16);
    lock.classList.add('pm-cc-engine__lock');
    const readoutId = uniqueId('pm-cc-engine');
    // Name over value on the left, the level bars on the right.
    const readout = h(
      'div',
      { class: 'pm-cc-engine__readout', id: readoutId },
      h(
        'span',
        { class: 'pm-cc-engine__text' },
        h('span', { class: 'pm-cc-engine__title' }, STRINGS['engine.title']),
        h('span', { class: 'pm-cc-engine__line' }, lock, this.engineValue),
      ),
      h('span', { class: 'pm-cc-engine__levels', aria: { hidden: true } }, this.levelBars),
      this.engineFits,
      this.engineSaid,
    );
    this.down = this.stepButton('minus', STRINGS['engine.down'], readoutId, 'down');
    this.up = this.stepButton('plus', STRINGS['engine.up'], readoutId, 'up');
    this.engineRow = h('div', { class: 'pm-cc-engine' }, this.down, readout, this.up);
    this.backup = h(
      'button',
      {
        class: 'pm-button pm-button--primary pm-button--block pm-cc-backup',
        attrs: { type: 'button', hidden: true },
      },
      icon('triangle-alert', 22),
      h(
        'span',
        { class: 'pm-cc-backup__text' },
        h('span', { class: 'pm-cc-backup__label' }, STRINGS['backup.label']),
        h('span', { class: 'pm-cc-backup__hint' }, STRINGS['backup.hint']),
      ),
    );

    // --- Heaters, science, check-in -----------------------------------------
    this.heaters = this.systemButton('heaters', STRINGS['heaters.title']);
    this.science = this.systemButton('science', STRINGS['science.title']);
    this.checkIn = this.systemButton('radio', STRINGS['checkin.title']);

    this.flags = {
      downOff: unavailable(this.down),
      upOff: unavailable(this.up),
      upCalling: classFlag(this.up, 'is-calling'),
      engineLocked: classFlag(this.engineRow, 'is-locked'),
      enginePaused: classFlag(this.engineRow, 'is-paused'),
      backupOff: unavailable(this.backup),
      heatersOff: unavailable(this.heaters.el),
      scienceOff: unavailable(this.science.el),
      scienceCalling: classFlag(this.science.el, 'is-calling'),
      sciencePressed: new Flag(this.science.el, (el, on) =>
        el.setAttribute('aria-pressed', on ? 'true' : 'false'),
      ),
      checkOff: unavailable(this.checkIn.el),
      checkBusy: classFlag(this.checkIn.el, 'is-busy'),
      checkStale: classFlag(this.checkIn.el, 'is-stale'),
    };

    this.el = h(
      'div',
      { class: 'pm-cc-deck', data: { density: 'regular' } },
      power,
      this.backup,
      this.engineRow,
      h('div', { class: 'pm-cc-row' }, this.heaters.el, this.science.el, this.checkIn.el),
    );

    this.bind(this.down, ACTIONS.throttleDown);
    this.bind(this.up, ACTIONS.throttleUp);
    this.bind(this.backup, ACTIONS.backupLine);
    this.bind(this.heaters.el, ACTIONS.heaters);
    this.bind(this.science.el, ACTIONS.science);
    this.bind(this.checkIn.el, ACTIONS.checkIn);
    // iOS Safari shows :active (the pressed look) only when a touch listener exists.
    const noop = (): void => {};
    this.el.addEventListener('touchstart', noop, { passive: true });
    this.removers.push(() => this.el.removeEventListener('touchstart', noop));
  }

  /** Chooses how much room the deck takes. */
  setDensity(density: DeckDensity): void {
    setAttr(this.el, 'data-density', density);
  }

  /** Marks large text (the buttons then leave out their power figures). */
  setLargeText(large: boolean): void {
    setAttr(this.el, 'data-text', large ? 'large' : null);
  }

  /** Shows the state of the rules. Cheap when nothing changed: call it every frame. */
  sync(state: CruiseState, view: DeckView): void {
    this.syncPower(state, view);
    this.syncEngine(state, view);
    this.syncSystems(state, view);
  }

  /** Removes the deck and its listeners. */
  destroy(): void {
    for (const remove of this.removers) remove();
    this.removers.length = 0;
    this.el.remove();
  }

  // -------------------------------------------------------------------------
  // Building blocks
  // -------------------------------------------------------------------------

  private stateIcon(state: PowerState): SVGSVGElement {
    const names: Readonly<Record<PowerState, CruiseIconName>> = {
      charging: 'battery-charging',
      full: 'battery-full',
      draining: 'battery-warning',
      safe: 'circle-pause',
    };
    const drawing = cruiseIcon(names[state], 16);
    drawing.setAttribute('data-for', state);
    return drawing;
  }

  private stepButton(
    name: IconName,
    label: string,
    describedBy: string,
    direction: 'up' | 'down',
  ): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'pm-button pm-button--secondary pm-cc-step',
        attrs: { type: 'button' },
        aria: { label, describedby: describedBy },
        data: { dir: direction },
      },
      icon(name, 22),
    );
  }

  private systemButton(load: LoadKey, title: string): SystemButton {
    const state = h('span', { class: 'pm-cc-sys__word' });
    const draw = h('span', { class: 'pm-cc-sys__draw' });
    const el = h(
      'button',
      {
        class: 'pm-button pm-button--secondary pm-cc-sys',
        attrs: { type: 'button' },
        data: { load },
      },
      h(
        'span',
        { class: 'pm-cc-sys__head' },
        h('span', { class: 'pm-cc-sys__title' }, title),
        // The status light: decoration, the state line says the same in words.
        h('i', { class: 'pm-cc-sys__dot', aria: { hidden: true } }),
      ),
      h('span', { class: 'pm-cc-sys__state pm-num' }, state, draw),
    );
    return { el, state, draw };
  }

  /**
   * A press reports the action to GameInput, which drops it while the game is
   * paused. Unavailable controls still report: the game then explains why nothing
   * happens (a friendly "rejected" message) instead of ignoring the press.
   */
  private bind(control: HTMLButtonElement, action: string): void {
    const onClick = (): void => this.input.trigger(action);
    control.addEventListener('click', onClick);
    this.removers.push(() => control.removeEventListener('click', onClick));
  }

  // -------------------------------------------------------------------------
  // Sync
  // -------------------------------------------------------------------------

  private syncPower(state: CruiseState, view: DeckView): void {
    const loads = view.loads;
    const sunTenths = Math.round(state.solarPower * 10);
    const useTenths = Math.round(loads.total * 10);
    const balance = state.solarPower - loads.total;
    let power: PowerState;
    if (state.safeMode.active) power = 'safe';
    else if (balance < 0) power = 'draining';
    else if (state.battery >= CONFIG.battery.capacity - 0.05) power = 'full';
    else power = 'charging';

    const changed =
      sunTenths !== this.shownSunTenths ||
      useTenths !== this.shownUseTenths ||
      power !== this.shownState;
    if (sunTenths !== this.shownSunTenths) {
      this.shownSunTenths = sunTenths;
      setText(this.sunValue, `${kw(state.solarPower)} ${STRINGS['unit.kw']}`);
    }
    if (useTenths !== this.shownUseTenths) {
      this.shownUseTenths = useTenths;
      setText(this.useValue, `${kw(loads.total)} ${STRINGS['unit.kw']}`);
    }
    if (power !== this.shownState) {
      this.shownState = power;
      this.stateBox.setAttribute('data-state', power);
      setText(this.stateWord, POWER_WORDS[power]);
      this.overBudget.set(power === 'draining');
    }
    if (changed) {
      this.bar.setAttribute(
        'aria-label',
        say('power.summary', {
          sun: kw(state.solarPower),
          use: kw(loads.total),
          state: POWER_WORDS[power],
        }),
      );
    }

    // Blocks from the left: systems, engine, heaters, science, radio.
    const sun = Math.min(steps(state.solarPower), BAR_STEPS);
    placePiece(this.sunBox, 0, sun);
    placeMark(this.edge, sun);
    let end = this.placeLoad(this.segments.systems, 0, loads.flight);
    end = this.placeLoad(this.segments.engine, end, loads.engine);
    end = this.placeLoad(this.segments.heaters, end, loads.heaters);
    end = this.placeLoad(this.segments.science, end, loads.science);
    end = Math.min(this.placeLoad(this.segments.radio, end, loads.radio), BAR_STEPS);
    placePiece(this.over, sun, end > sun ? end - sun : 0);
  }

  /** Places one load block after the previous one; returns where the next one starts. */
  private placeLoad(piece: BarPiece, start: number, kwValue: number): number {
    const width = steps(kwValue);
    placePiece(piece, start, width);
    return start + width;
  }

  private syncEngine(state: CruiseState, view: DeckView): void {
    const anomaly = state.anomaly.status === 'active';
    if (anomaly !== this.shownBackup) {
      this.shownBackup = anomaly;
      this.backup.hidden = !anomaly;
      this.engineRow.hidden = anomaly;
    }
    this.flags.backupOff.set(state.safeMode.active);

    const level = state.throttle;
    const fit = view.maxFit;
    if (level !== this.shownLevel && this.shownLevel >= 0) {
      const words =
        level === 0
          ? STRINGS['engine.off']
          : say('engine.level', { level, kw: kwExact(enginePowerAt(level)) });
      setText(this.engineSaid, say('engine.announce', { state: words }));
    }
    if (level !== this.shownLevel || fit !== this.shownFit) {
      this.shownLevel = level;
      this.shownFit = fit;
      for (let i = 0; i < this.levelBars.length; i++) {
        const bar = this.levelBars[i] as HTMLElement;
        bar.setAttribute('data-on', i < level ? 'true' : 'false');
        bar.setAttribute('data-fits', i < fit ? 'true' : 'false');
      }
      setText(
        this.engineFits,
        fit > 0 ? say('engine.fits', { level: fit }) : STRINGS['engine.fitsNone'],
      );
    }

    const lock = state.engineLock;
    const locked = lock !== 'none';
    const paused = !locked && level > 0 && state.checkIn.active;
    // One number for "what the readout says": the text is built only when it changes.
    const key = locked ? 10 + LOCKS.indexOf(lock) : paused ? 9 : level;
    if (key !== this.shownEngineKey) {
      this.shownEngineKey = key;
      let text: string;
      if (lock !== 'none') text = LOCK_WORDS[lock];
      else if (paused) text = STRINGS['engine.paused'];
      else if (level === 0) text = STRINGS['engine.off'];
      else text = say('engine.level', { level, kw: kwExact(enginePowerAt(level)) });
      setText(this.engineValue, text);
    }
    this.flags.engineLocked.set(locked);
    this.flags.enginePaused.set(paused);
    this.flags.downOff.set(locked || level === 0);
    this.flags.upOff.set(locked || level >= MAX_THROTTLE);
    this.flags.upCalling.set(view.engineCalling && !locked);
  }

  private syncSystems(state: CruiseState, view: DeckView): void {
    const safe = state.safeMode.active;

    const heaters = state.heaters;
    if (heaters !== this.shownHeaters) {
      this.shownHeaters = heaters;
      setText(this.heaters.state, heaterWord(heaters));
      setText(
        this.heaters.draw,
        heaters === 0 ? '' : say('state.draw', { kw: kwExact(heaterPowerAt(heaters)) }),
      );
      this.heaters.el.setAttribute('data-level', String(heaters));
    }
    this.flags.heatersOff.set(safe);

    const science = state.science;
    if (science !== this.shownScience) {
      this.shownScience = science;
      setText(this.science.state, science ? STRINGS['science.on'] : STRINGS['science.off']);
      setText(
        this.science.draw,
        science ? say('state.draw', { kw: kwExact(CONFIG.power.scienceKw) }) : '',
      );
    }
    this.flags.sciencePressed.set(science);
    this.flags.scienceOff.set(safe);
    this.flags.scienceCalling.set(view.scienceCalling && !safe);

    const blocker = checkInBlocker(state);
    let check: number;
    if (blocker === 'in-progress') check = CHECK_SENDING;
    else if (blocker === 'conjunction') check = CHECK_NO_RADIO;
    else if (blocker === 'safe-mode') check = CHECK_SAFE;
    else check = Math.round(state.navFix * 100);
    if (check !== this.shownCheck) {
      this.shownCheck = check;
      let text: string;
      if (check === CHECK_SENDING) text = STRINGS['checkin.sending'];
      else if (check === CHECK_NO_RADIO) text = STRINGS['checkin.noRadio'];
      else if (check === CHECK_SAFE) text = STRINGS['checkin.safe'];
      else text = say('checkin.fix', { fix: check });
      setText(this.checkIn.state, text);
    }
    this.flags.checkOff.set(blocker !== 'none');
    this.flags.checkBusy.set(blocker === 'in-progress');
    this.flags.checkStale.set(blocker === 'none' && state.navFix < CONFIG.warnings.navStale);
  }
}
