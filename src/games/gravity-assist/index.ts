/**
 * Gravity Assist: the game module, loaded on demand by src/games/registry.ts.
 *
 * Aim the Mars flyby of May 15, 2026: nudge the spacecraft early so that it passes
 * behind Mars at the right height, and Mars swings it on faster. The rules live in
 * ./logic, the picture, controls and sounds in ./view.
 */

import type { MiniGameModule } from '@/logic/api';
import { GravityAssistGame } from './view/game';
import { ILLUSTRATIONS } from './view/illustrations';

const gravityAssist: MiniGameModule = {
  id: 'gravity-assist',
  create: (context) => new GravityAssistGame(context),
  illustrations: ILLUSTRATIONS,
};

export default gravityAssist;
