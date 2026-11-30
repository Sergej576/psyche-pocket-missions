/**
 * The shared art library: every picture in the project is drawn by code in this
 * folder, so the spacecraft, the asteroid and the planets look the same in all
 * four games and in the menus.
 *
 * Import from here:
 *   import { drawSpacecraft, drawPsyche, createSpaceBackdrop } from '@/content/art';
 *
 * Nothing in the library touches the page when it is imported: shapes and sprites
 * are built on the first draw.
 */

export { type AmbientBackdrop, ambientPeakLuminance, createAmbientBackdrop } from './ambient';
export {
  type AsteroidStyle,
  drawPsyche,
  PSYCHE_DAY_SECONDS,
  PSYCHE_SIZE_KM,
  type PsycheOutline,
  psycheOutlinePath,
} from './asteroid';
export {
  type BackdropTint,
  createSpaceBackdrop,
  type SpaceBackdrop,
  type SpaceBackdropDrawOptions,
  type SpaceBackdropOptions,
} from './backdrop';
export {
  drawEarth,
  drawMars,
  drawSun,
  type EarthOptions,
  type MarsOptions,
} from './planets';
export {
  componentAnchor,
  componentBounds,
  createSpacecraftDiagram,
  drawSpacecraft,
  hitTestSpacecraft,
  SOLAR_PANELS_M,
  type SolarPanelRect,
  SPACECRAFT_POINTS_M,
  SPACECRAFT_SIZE_M,
  type SpacecraftPose,
  type SpacecraftStyle,
  spacecraftDiagramPose,
  spacecraftToScreen,
} from './spacecraft';
