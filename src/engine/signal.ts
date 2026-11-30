/**
 * Typed signals: how one part of the game announces "this just happened" without
 * knowing who is listening.
 *
 * "Signals go up": the pointer source emits `down` and a game listens to it, so the
 * pointer source never has to import the game. Compared with DOM events, a signal
 * is checked by TypeScript (the payload has a type) and needs no DOM, so game logic
 * that uses signals can run in unit tests.
 */

import type { Listener, ReadonlySignal, Unsubscribe } from './api';

/** One registered listener. */
interface Connection<T> {
  readonly listener: Listener<T>;
  /** True while the listener is to be removed again after its first call. */
  once: boolean;
  /** Set to false on removal. emit() checks it, so a removed listener is never called. */
  connected: boolean;
}

/**
 * An event with a typed payload.
 *
 * The object that owns the signal keeps it private and calls emit(). Everyone else
 * is given the same object typed as ReadonlySignal, which only lets them listen:
 *
 *     private readonly scoredSignal = new Signal<number>();
 *     readonly scored: ReadonlySignal<number> = this.scoredSignal;
 *
 * Rules that make emit() safe to use from anywhere:
 * - Listeners are called in the order they were connected.
 * - A listener connected during an emit is first called by the NEXT emit.
 * - A listener removed during an emit is not called any more, even by that emit.
 * - A listener that throws is reported with console.error and does not stop the
 *   listeners after it.
 * - Connecting a function that is already connected does not add it a second time.
 */
export class Signal<T = void> implements ReadonlySignal<T> {
  private readonly connections: Connection<T>[] = [];
  private connectedCount = 0;
  /** How many emit() calls are running right now: a listener may emit this signal again. */
  private emitDepth = 0;
  /** True when `connections` still holds removed entries that wait for sweep(). */
  private hasRemoved = false;

  /** Number of listeners connected right now. Mostly useful in tests and for finding leaks. */
  get listenerCount(): number {
    return this.connectedCount;
  }

  /**
   * Calls `listener` on every emit until the returned function is called.
   * Calling the returned function more than once is harmless.
   *
   * If the function is already connected nothing is added: it keeps its place and
   * is still called once per emit. If it was connected with once(), it now stays.
   */
  connect(listener: Listener<T>): Unsubscribe {
    return this.add(listener, false);
  }

  /**
   * Calls `listener` for the next emit only, then removes it. The returned function
   * removes it before that. A function that is already connected with connect()
   * stays connected.
   */
  once(listener: Listener<T>): Unsubscribe {
    return this.add(listener, true);
  }

  /** Calls every connected listener with `payload`. */
  emit(payload: T): void {
    // Emitting works on the list as it is at this moment, without copying it (some
    // signals fire many times per frame). Listeners connected from now on are
    // appended after `count`, and removed ones are only marked, so no index shifts
    // while the loop runs.
    const connections = this.connections;
    const count = connections.length;
    this.emitDepth++;
    try {
      for (let i = 0; i < count; i++) {
        const connection = connections[i] as Connection<T>;
        if (!connection.connected) continue;
        // Removed before the call, so a once-listener that throws or emits again is
        // still called only once.
        if (connection.once) this.disconnect(connection);
        try {
          connection.listener(payload);
        } catch (error) {
          console.error(
            'Signal: a listener threw an error. The other listeners were still called.',
            error,
          );
        }
      }
    } finally {
      this.emitDepth--;
      if (this.emitDepth === 0 && this.hasRemoved) this.sweep();
    }
  }

  /** Removes every listener. Call it when the owner of the signal is destroyed. */
  clear(): void {
    const connections = this.connections;
    for (let i = 0; i < connections.length; i++) {
      (connections[i] as Connection<T>).connected = false;
    }
    this.connectedCount = 0;
    if (this.emitDepth > 0) {
      this.hasRemoved = true;
    } else {
      connections.length = 0;
    }
  }

  private add(listener: Listener<T>, once: boolean): Unsubscribe {
    const existing = this.find(listener);
    if (existing !== null) {
      // connect() asks for every emit, and that request wins over an earlier once().
      if (!once) existing.once = false;
      return () => this.disconnect(existing);
    }
    const connection: Connection<T> = { listener, once, connected: true };
    this.connections.push(connection);
    this.connectedCount++;
    // The returned function is tied to this one registration: if the listener is
    // removed and connected again later, an old copy of it cannot remove the new one.
    return () => this.disconnect(connection);
  }

  private find(listener: Listener<T>): Connection<T> | null {
    const connections = this.connections;
    for (let i = 0; i < connections.length; i++) {
      const connection = connections[i] as Connection<T>;
      if (connection.connected && connection.listener === listener) return connection;
    }
    return null;
  }

  private disconnect(connection: Connection<T>): void {
    if (!connection.connected) return;
    connection.connected = false;
    this.connectedCount--;
    if (this.emitDepth > 0) {
      // An emit() is walking the list by index: leave the entry where it is for now.
      this.hasRemoved = true;
      return;
    }
    const index = this.connections.indexOf(connection);
    if (index !== -1) this.connections.splice(index, 1);
  }

  /** Drops the entries that were removed while an emit() was running. */
  private sweep(): void {
    const connections = this.connections;
    let kept = 0;
    for (let i = 0; i < connections.length; i++) {
      const connection = connections[i] as Connection<T>;
      if (connection.connected) {
        connections[kept] = connection;
        kept++;
      }
    }
    connections.length = kept;
    this.hasRemoved = false;
  }
}
