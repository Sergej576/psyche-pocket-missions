/**
 * Tiny helpers for building the interface by hand, without a framework.
 *
 * The screens of this game are small, so plain DOM calls are enough. `h()` only
 * removes the repetition: one call creates an element, gives it classes,
 * attributes and listeners, and appends its children.
 *
 *     const pause = h(
 *       'button',
 *       { class: 'pm-icon-button', attrs: { type: 'button' }, aria: { label: 'Pause' }, on: { click: onPause } },
 *       icon('pause'),
 *     );
 *
 * Text always goes in as text nodes, never as markup, so nothing that comes from
 * content or from a game can inject HTML. (The one exception in the project are
 * the icon drawings in kit/icons.ts, which are trusted files from our own build.)
 */

/**
 * Class names in any convenient shape: a string, a list, or an object whose keys
 * are used when their value is true. Empty and falsy entries are skipped, so
 * `['pm-button', isPrimary && 'pm-button--primary']` works.
 */
export type ClassValue =
  | string
  | false
  | null
  | undefined
  | readonly ClassValue[]
  | { readonly [name: string]: boolean | null | undefined };

/** A value for an attribute. `false`, `null` and `undefined` mean "leave it out". */
export type AttributeValue = string | number | boolean | null | undefined;

/** What can be appended to an element. Falsy entries are skipped; lists are flattened. */
export type Child = Node | string | number | false | null | undefined | readonly Child[];

/** Event listeners by event name, with the matching event type for each. */
export type ListenerMap = {
  [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void;
};

/** Everything `h()` can set on a new element. All fields are optional. */
export interface Props {
  class?: ClassValue;
  id?: string;
  role?: string;
  /** Any other attributes, e.g. `{ type: 'button', tabindex: -1 }`. `true` writes an empty attribute. */
  attrs?: Readonly<Record<string, AttributeValue>>;
  /** ARIA attributes without the "aria-" prefix. Booleans are written as "true" / "false". */
  aria?: Readonly<Record<string, AttributeValue>>;
  /** Data attributes without the "data-" prefix. `true` writes an empty attribute. */
  data?: Readonly<Record<string, AttributeValue>>;
  /**
   * Inline styles by CSS property name, meant for style variables such as
   * `{ '--fill': '40%' }`. Looks belong in the style sheets, not here.
   */
  style?: Readonly<Record<string, string | number | null | undefined>>;
  /** Event listeners, e.g. `{ click: handler }`. */
  on?: ListenerMap;
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

function addClassNames(value: ClassValue, out: string[]): void {
  if (!value) return;
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const entry of value as readonly ClassValue[]) addClassNames(entry, out);
  } else {
    const flags = value as { readonly [name: string]: boolean | null | undefined };
    for (const name of Object.keys(flags)) {
      if (flags[name]) out.push(name);
    }
  }
}

/**
 * Joins class names into one string for a `class` attribute, skipping everything
 * falsy: `classes('pm-tab', { 'is-selected': selected })`.
 */
export function classes(...values: ClassValue[]): string {
  const names: string[] = [];
  addClassNames(values, names);
  return names.join(' ');
}

function setAttributes(
  element: Element,
  prefix: string,
  values: Readonly<Record<string, AttributeValue>>,
  booleansAsWords: boolean,
): void {
  for (const name of Object.keys(values)) {
    const value = values[name];
    if (value === null || value === undefined) continue;
    if (typeof value === 'boolean') {
      if (booleansAsWords) element.setAttribute(prefix + name, value ? 'true' : 'false');
      else if (value) element.setAttribute(prefix + name, '');
      continue;
    }
    element.setAttribute(prefix + name, String(value));
  }
}

function appendChildren(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(document.createTextNode(String(child)));
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      appendChildren(parent, child);
    }
  }
}

/**
 * Creates an HTML element.
 *
 * @param tag Tag name, e.g. 'div' or 'button'. The return type follows it.
 * @param props Classes, attributes, style variables and listeners (may be null).
 * @param children Nodes and text to append, in order.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props) {
    const className = classes(props.class);
    if (className) element.className = className;
    if (props.id) element.id = props.id;
    if (props.role) element.setAttribute('role', props.role);
    if (props.attrs) setAttributes(element, '', props.attrs, false);
    if (props.aria) setAttributes(element, 'aria-', props.aria, true);
    if (props.data) setAttributes(element, 'data-', props.data, false);
    if (props.style) {
      for (const name of Object.keys(props.style)) {
        const value = props.style[name];
        if (value !== null && value !== undefined) element.style.setProperty(name, String(value));
      }
    }
    if (props.on) {
      const listeners = props.on as Readonly<Record<string, EventListener | undefined>>;
      for (const type of Object.keys(listeners)) {
        const listener = listeners[type];
        if (listener) element.addEventListener(type, listener);
      }
    }
  }
  appendChildren(element, children);
  return element;
}

/**
 * Creates an SVG element (SVG lives in its own namespace, so `h()` cannot make
 * one). Attributes are written as given: `svg('circle', { cx: 16, cy: 16, r: 9 })`.
 */
export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Readonly<Record<string, AttributeValue>> | null,
  ...children: Node[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NAMESPACE, tag);
  if (attrs) setAttributes(element, '', attrs, true);
  for (const child of children) element.appendChild(child);
  return element;
}

/** Removes everything inside a node. */
export function clear(node: Node): void {
  node.textContent = '';
}

/** Last text written by setText(), so that a comparison never has to read the DOM. */
const writtenText = new WeakMap<Node, string>();

/**
 * Sets the text of a node, but only touches the DOM when the text really changed.
 * Returns true if it wrote. Made for values that are checked every frame (HUD
 * numbers, clocks): calling it with the same text again costs one comparison.
 *
 * Write to such a node only through setText(), or the remembered text goes stale.
 */
export function setText(node: Node, text: string): boolean {
  const previous = writtenText.has(node) ? writtenText.get(node) : node.textContent;
  if (previous === text) {
    writtenText.set(node, text);
    return false;
  }
  node.textContent = text;
  writtenText.set(node, text);
  return true;
}

/**
 * Sets or removes an attribute, but only touches the DOM when the value changed.
 * `null` removes the attribute. Returns true if it wrote.
 */
export function setAttr(element: Element, name: string, value: string | null): boolean {
  if (element.getAttribute(name) === value) return false;
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
  return true;
}
