/**
 * COMPOSITION ROOT: the only file that knows every layer.
 *
 * It builds the engine pieces, hands them to the logic services, adds the
 * content and the shared art, and mounts the user interface. Nothing else in
 * the project imports from more than the layers directly below it.
 *
 *   ui  ->  logic + games  ->  content  ->  engine
 */

import { CONTENT } from '@/content';
import { createAmbientBackdrop, createSpacecraftDiagram } from '@/content/art';
import type { AppContent } from '@/content/ui';
import type { AudioEngine } from '@/engine/api';
import { createAudioEngine } from '@/engine/audio';
import { createNullAudio } from '@/engine/audio-null';
import { CARD_ART, GAME_LOADERS } from '@/games/registry';
import type { AppServices, Illustration } from '@/logic/api';
import { createLogicServices } from '@/logic/create-services';
import { installTestHooks } from '@/logic/test-hooks';
import { mountApp } from '@/ui/app';

/** Web Audio can be missing or blocked; the game must still run, silently. */
function createAudio(): AudioEngine {
  try {
    return createAudioEngine();
  } catch (error) {
    console.warn('Audio is not available; continuing without sound.', error);
    return createNullAudio();
  }
}

/** The background of the menus: dim fields of colour that drift slowly behind the glass. */
function createAmbient(): Illustration {
  const backdrop = createAmbientBackdrop({ seed: 16 });
  return (g, width, height, time) => backdrop.draw(g, width, height, time);
}

function start(): void {
  const root = document.getElementById('app');
  if (root === null) throw new Error('The page has no #app element.');

  const audio = createAudio();
  const logic = createLogicServices({
    audio,
    loaders: GAME_LOADERS,
    content: CONTENT,
    messages: {
      loadFailed: CONTENT.ui.menu.app.loadFailed,
      crashed: CONTENT.ui.menu.app.crashed,
    },
  });
  installTestHooks(logic);

  const services: AppServices<AppContent> = {
    state: logic.state,
    settings: logic.settings,
    save: logic.save,
    sessions: logic.sessions,
    audio,
    haptics: logic.haptics,
    content: CONTENT,
    cardArt: CARD_ART,
    ambient: createAmbient(),
    spacecraft: createSpacecraftDiagram(),
  };
  mountApp(root, services);
}

/** Last resort: if start-up itself fails, say so in plain text instead of showing a blank page. */
function showBootFailure(error: unknown): void {
  console.error(error);
  const root = document.getElementById('app');
  if (root === null) return;
  const message = document.createElement('p');
  message.className = 'pm-boot-failure';
  message.textContent = CONTENT.ui.menu.app.bootFailed;
  root.replaceChildren(message);
}

try {
  start();
} catch (error) {
  showBootFailure(error);
}
