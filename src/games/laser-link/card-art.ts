/**
 * Laser Link: the picture on its mission card in the main menu.
 *
 * A small, calm loop of the game: the telescope drifts along Earth's edge and a
 * stream of laser pulses from the spacecraft bends to meet it, aimed ahead so
 * that every pulse arrives.
 *
 * This file is loaded with the main menu, so it imports no game rules: only the
 * small drawing helpers of view/mini.ts. Keep the export `cardArt`: the registry
 * imports exactly that name.
 */

import type { Illustration } from '@/logic/api';
import {
  createMiniLayout,
  drawMiniBackground,
  drawMiniCraft,
  drawMiniData,
  drawMiniDome,
  drawMiniPulses,
  type MiniMotion,
  miniLayout,
  miniReceiver,
} from './view/mini';

const layout = createMiniLayout();
const motion: MiniMotion = {
  amplitude: 0.42,
  speed: 0.6,
  lightTime: 0.75,
  lead: true,
  halfWidth: 0.28,
};

/** The animated card picture (square, about 96 to 120 px). */
export const cardArt: Illustration = (g, width, height, time) => {
  miniLayout(layout, width, height);
  drawMiniBackground(g, layout);
  const receiver = miniReceiver(motion, time);
  drawMiniDome(g, layout, receiver, motion.halfWidth, 0.85, 1);
  drawMiniData(g, layout, receiver, time, 0.8);
  drawMiniCraft(g, layout);
  drawMiniPulses(g, layout, motion, time);
};
