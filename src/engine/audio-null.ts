import type { AudioEngine, LoopHandle } from './api';

function doNothing(): void {
  // Intentionally empty: this is what "silence" does.
}

/**
 * A loop handle that controls nothing. The real engine hands it out when it has to refuse a
 * loop (too many are alive, or Web Audio failed), so games never have to check for null.
 */
export const SILENT_LOOP: LoopHandle = Object.freeze({
  setVolume: doNothing,
  setFreq: doNothing,
  setFilterFreq: doNothing,
  stop: doNothing,
});

/**
 * An AudioEngine that accepts every call and plays nothing; `unlocked` stays false.
 *
 * Use it in unit tests and anywhere the game must run without sound, so game code can call
 * `audio.sfx(...)` unconditionally instead of checking whether audio exists.
 */
export function createNullAudio(): AudioEngine {
  return {
    unlocked: false,
    unlock: doNothing,
    sfx: doNothing,
    tone: doNothing,
    tones: doNothing,
    loop: () => SILENT_LOOP,
    setMusic: doNothing,
    setVolumes: doNothing,
    suspend: doNothing,
    resume: doNothing,
  };
}
