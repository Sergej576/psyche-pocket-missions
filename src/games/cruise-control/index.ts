/**
 * Cruise Control: the game module, loaded on demand by src/games/registry.ts.
 *
 * The player is the flight team on the long cruise from Earth (October 2023) to
 * asteroid Psyche (July 2029): sharing the fading sunlight between the engine, the
 * heaters, the science instruments and the radio, making the xenon last, checking
 * in with Earth and handling the real events of the flight.
 *
 *   logic/   the rules (pure and deterministic), the scripted players and the
 *            balance tests
 *   view/    the picture, the controls, the sounds and the briefing pictures
 *
 * Keep the default export: the registry imports exactly that.
 */

import type { MiniGameModule } from '@/logic/api';
import { CruiseControlGame } from './view/game';
import { ILLUSTRATIONS } from './view/illustrations';

const cruiseControl: MiniGameModule = {
  id: 'cruise-control',
  create: (context) => new CruiseControlGame(context),
  illustrations: ILLUSTRATIONS,
};

export default cruiseControl;
