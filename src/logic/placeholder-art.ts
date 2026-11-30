/**
 * PLACEHOLDER CARD ART: a simple picture for a mission card on the main menu.
 *
 * Used until a game has its own card picture (src/games/<id>/card-art.ts). All
 * four placeholders show the same quiet scene, a body with something travelling
 * around it; the colour of the body and a short label tell them apart.
 *
 * Kept apart from placeholder-game.ts on purpose: the card pictures are needed
 * for the main menu and load with it, while the games load only when chosen.
 */

import { FONTS, UI_COLORS } from '@/content/theme';
import { TAU } from '@/engine/math';
import type { Illustration } from './api';

/** Seconds the traveller takes for one trip around the body. Slow: menus stay calm. */
const ORBIT_SECONDS = 16;
/** How far the orbit is tipped, in radians. */
const ORBIT_TILT = -0.35;

/**
 * Creates a looping card picture.
 *
 * @param label A few letters drawn in the corner, so developers can tell the
 *   placeholders apart. It is decoration: the card's real title is DOM text.
 * @param bodyColor Colour of the body in the middle (one of WORLD_COLORS).
 */
export function createPlaceholderArt(label: string, bodyColor: string): Illustration {
  return (g, width, height, timeSeconds) => {
    const sky = g.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, UI_COLORS.space1);
    sky.addColorStop(1, UI_COLORS.surface1);
    g.fillStyle = sky;
    g.fillRect(0, 0, width, height);

    const centerX = width / 2;
    const centerY = height * 0.55;
    const size = Math.min(width, height);
    const orbitWidth = size * 0.6;
    const orbitHeight = size * 0.22;

    g.lineWidth = 1.5;
    g.strokeStyle = UI_COLORS.line;
    g.beginPath();
    g.ellipse(centerX, centerY, orbitWidth, orbitHeight, ORBIT_TILT, 0, TAU);
    g.stroke();

    g.fillStyle = bodyColor;
    g.beginPath();
    g.arc(centerX, centerY, size * 0.16, 0, TAU);
    g.fill();

    // A point on the tipped ellipse: first on the flat ellipse, then rotated.
    const angle = (timeSeconds / ORBIT_SECONDS) * TAU;
    const flatX = Math.cos(angle) * orbitWidth;
    const flatY = Math.sin(angle) * orbitHeight;
    const travellerX = centerX + flatX * Math.cos(ORBIT_TILT) - flatY * Math.sin(ORBIT_TILT);
    const travellerY = centerY + flatX * Math.sin(ORBIT_TILT) + flatY * Math.cos(ORBIT_TILT);
    g.fillStyle = UI_COLORS.text1;
    g.beginPath();
    g.arc(travellerX, travellerY, Math.max(2, size * 0.025), 0, TAU);
    g.fill();

    g.fillStyle = UI_COLORS.text3;
    g.font = `600 ${Math.round(size * 0.16)}px ${FONTS.display}`;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText(label, size * 0.08, size * 0.06);
  };
}
