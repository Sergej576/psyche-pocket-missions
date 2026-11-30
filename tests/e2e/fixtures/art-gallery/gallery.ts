/**
 * Art gallery: a test fixture that shows everything in src/content/art on one
 * dark page, for visual review in all three browsers, and times the draw
 * functions through window.__gallery.
 *
 * Open it with the dev server running:
 *   http://localhost:5173/tests/e2e/fixtures/art-gallery/index.html
 */

import {
  type BackdropTint,
  componentAnchor,
  componentBounds,
  createSpaceBackdrop,
  createSpacecraftDiagram,
  drawEarth,
  drawMars,
  drawPsyche,
  drawSpacecraft,
  drawSun,
  hitTestSpacecraft,
  psycheOutlinePath,
  SPACECRAFT_SIZE_M,
  type SpacecraftPose,
  type SpacecraftStyle,
  spacecraftDiagramPose,
} from '@/content/art';
import { COMPONENT_IDS, type ComponentId } from '@/content/model';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';

/** What the page exposes to tests and to the screenshot script. */
interface GalleryApi {
  ready: boolean;
  /** Average milliseconds per draw over `iterations` draws, including rasterising. */
  timeDraw(name: string, iterations: number): number;
}

declare global {
  interface Window {
    __gallery?: GalleryApi;
  }
}

const PAGE_WIDTH = 1200;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const DEG = Math.PI / 180;

const root = document.documentElement;
root.style.setProperty('--bg', UI_COLORS.space0);
root.style.setProperty('--text1', UI_COLORS.text1);
root.style.setProperty('--text2', UI_COLORS.text2);

const main = document.getElementById('gallery') as HTMLElement;

/** Adds a titled section with one canvas of the given CSS size and returns its context. */
function addSection(
  id: string,
  title: string,
  height: number,
  width: number = PAGE_WIDTH,
): CanvasRenderingContext2D {
  const section = document.createElement('section');
  section.id = id;
  const heading = document.createElement('h2');
  heading.textContent = title;
  const canvas = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  section.append(heading, canvas);
  main.append(section);
  const g = canvas.getContext('2d');
  if (g === null) throw new Error('This browser has no 2D canvas.');
  g.scale(dpr, dpr);
  // The same vertical gradient as the stage background.
  const sky = g.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, UI_COLORS.space1);
  sky.addColorStop(1, UI_COLORS.space2);
  g.fillStyle = sky;
  g.fillRect(0, 0, width, height);
  return g;
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, size = 12): void {
  g.font = `${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillStyle = UI_COLORS.text2;
  g.fillText(text, x, y);
}

/** Scale (CSS px per metre) at which the craft is `acrossPx` wide. */
function scaleFor(acrossPx: number): number {
  return acrossPx / SPACECRAFT_SIZE_M.length;
}

function craft(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  acrossPx: number,
  style: SpacecraftStyle = {},
  rotation = 0,
): void {
  drawSpacecraft(g, { x, y, scale: scaleFor(acrossPx), rotation }, style);
}

// ---------------------------------------------------------------------------
// Spacecraft
// ---------------------------------------------------------------------------

const sizesBackdrop = createSpaceBackdrop({ seed: 20231013, tint: 'violet' });

function drawSizes(): void {
  const height = 190;
  const g = addSection(
    'sc-sizes',
    'Spacecraft: 300, 160, 90 and 48 px across (on the backdrop)',
    height,
  );
  g.save();
  g.beginPath();
  g.rect(0, 0, PAGE_WIDTH, height);
  g.clip();
  sizesBackdrop.draw(g, PAGE_WIDTH, height, 0, 0, 0);
  g.restore();
  const sizes = [300, 160, 90, 48];
  const centres = [190, 490, 690, 830];
  sizes.forEach((size, i) => {
    const x = centres[i] as number;
    craft(g, x, 88, size);
    label(g, `${size} px`, x, 172);
  });
  // The same four with the plume on.
  craft(g, 960, 60, 90, { thrust: 1, time: 0.3 });
  craft(g, 1080, 60, 48, { thrust: 1, time: 0.3 });
  label(g, '90 px, thrust 1', 960, 172);
  label(g, '48 px, thrust 1', 1080, 172);
}

/** Magnified copies of the small sizes: every device pixel becomes a visible square. */
function drawZoom(): void {
  const height = 330;
  const g = addSection(
    'sc-zoom',
    'Spacecraft, magnified: 48 px (x5), 90 px (x3) and 160 px (x3), as rendered at this pixel density',
    height,
  );
  const dpr = window.devicePixelRatio || 1;
  const shots: Array<{ across: number; zoom: number; style: SpacecraftStyle }> = [
    { across: 48, zoom: 5, style: { thrust: 0.8, time: 0.2 } },
    { across: 90, zoom: 3, style: {} },
    { across: 160, zoom: 3, style: {} },
  ];
  let x = 10;
  for (const shot of shots) {
    const cssWidth = shot.across + 8;
    const cssHeight = Math.round(shot.across * 0.62) + 8;
    const small = document.createElement('canvas');
    small.width = Math.round(cssWidth * dpr);
    small.height = Math.round(cssHeight * dpr);
    const sg = small.getContext('2d');
    if (sg === null) continue;
    sg.scale(dpr, dpr);
    sg.fillStyle = UI_COLORS.space1;
    sg.fillRect(0, 0, cssWidth, cssHeight);
    craft(sg, cssWidth / 2, cssHeight * 0.4, shot.across, shot.style);
    // One CSS pixel of the small canvas becomes `zoom` CSS px here.
    const shownWidth = cssWidth * shot.zoom;
    const shownHeight = cssHeight * shot.zoom;
    g.imageSmoothingEnabled = false;
    g.drawImage(small, x, 12, shownWidth, shownHeight);
    g.imageSmoothingEnabled = true;
    label(g, `${shot.across} px across, x${shot.zoom}`, x + shownWidth / 2, height - 10);
    x += shownWidth + 12;
  }
}

function drawRotations(): void {
  const g = addSection(
    'sc-rotations',
    'Spacecraft: rotated 0, 45, 90 and 200 degrees (thrust 0.6)',
    290,
  );
  const angles = [0, 45, 90, 200];
  angles.forEach((angle, i) => {
    const x = 150 + i * 300;
    craft(g, x, 135, 210, { thrust: 0.6, time: 1.1 }, angle * DEG);
    label(g, `${angle} degrees`, x, 278);
  });
}

function drawThrust(): void {
  const g = addSection(
    'sc-thrust',
    'Spacecraft: thrust 0, 0.5 and 1; array light 1, 0.5 and 0',
    250,
  );
  [0, 0.5, 1].forEach((thrust, i) => {
    const x = 120 + i * 190;
    craft(g, x, 80, 170, { thrust, time: 0.5 });
    label(g, `thrust ${thrust}`, x, 238);
  });
  [1, 0.5, 0].forEach((arrayLight, i) => {
    const x = 720 + i * 180;
    craft(g, x, 100, 170, { arrayLight });
    label(g, `arrayLight ${arrayLight}`, x, 238);
  });
}

const COMPONENT_LABELS: Record<ComponentId, string> = {
  'solar-arrays': 'solar-arrays',
  'hall-thrusters': 'hall-thrusters',
  'xenon-tanks': 'xenon-tanks',
  antenna: 'antenna',
  imager: 'imager',
  spectrometer: 'spectrometer',
  magnetometer: 'magnetometer',
  laser: 'laser',
  bus: 'bus',
};

function drawHighlights(): void {
  const cellWidth = 400;
  const cellHeight = 190;
  const g = addSection(
    'sc-highlights',
    'Spacecraft: each of the nine components highlighted (dimOthers on), 320 px across',
    cellHeight * 3,
  );
  COMPONENT_IDS.forEach((component, i) => {
    const x = (i % 3) * cellWidth + cellWidth / 2;
    const y = Math.floor(i / 3) * cellHeight + 84;
    craft(g, x, y, 320, { highlight: component, dimOthers: true, time: 0.3 });
    label(g, COMPONENT_LABELS[component], x, y + 96, 13);
  });
}

/** Close-ups of the body with each body-mounted part highlighted, to judge the small parts. */
function drawCloseUps(): void {
  const g = addSection(
    'sc-closeups',
    'Spacecraft body close-up (40 px per metre): plain, then each small part highlighted',
    520,
  );
  const scale = 40;
  const parts: Array<ComponentId | null> = [
    null,
    'bus',
    'xenon-tanks',
    'antenna',
    'imager',
    'laser',
    'hall-thrusters',
    'magnetometer',
    'spectrometer',
    null,
  ];
  parts.forEach((part, i) => {
    const x = 120 + (i % 5) * 240;
    const y = 140 + Math.floor(i / 5) * 260;
    g.save();
    g.beginPath();
    g.rect(x - 116, y - 132, 232, 252);
    g.clip();
    const style: SpacecraftStyle =
      i === 9 ? { thrust: 1, time: 0.4 } : { highlight: part, dimOthers: part !== null, time: 0.3 };
    drawSpacecraft(g, { x, y: y + 4, scale }, style);
    g.restore();
    label(g, i === 9 ? 'thrust 1' : (part ?? 'no highlight'), x, y + 118, 12);
  });
}

function drawSmallHighlights(): void {
  const g = addSection(
    'sc-highlights-small',
    'Highlights at 160 px and 90 px across, with and without dimOthers',
    150,
  );
  const picks: ComponentId[] = ['solar-arrays', 'antenna', 'magnetometer', 'hall-thrusters'];
  picks.forEach((component, i) => {
    const x = 100 + i * 190;
    craft(g, x, 62, 160, { highlight: component, dimOthers: true, time: 0.3 });
    label(g, `${component}, dim`, x, 138);
  });
  craft(g, 860, 62, 160, { highlight: 'bus', dimOthers: false, time: 0.3 });
  label(g, 'bus, not dimmed', 860, 138);
  craft(g, 1010, 62, 90, { highlight: 'spectrometer', dimOthers: true, time: 0.3 });
  label(g, '90 px, spectrometer', 1010, 138);
  craft(g, 1130, 62, 90, { highlight: 'solar-arrays', dimOthers: false, time: 0.3 });
  label(g, '90 px, arrays', 1130, 138);
}

function drawDiagrams(): void {
  const g = addSection(
    'sc-diagram',
    'SpacecraftDiagram: wide box 340 x 200 and tall box 300 x 420, anchors marked, bounds of the highlighted part dashed (the first and third are caught mid-glint)',
    470,
  );
  const diagram = createSpacecraftDiagram();
  const boxes: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    pick: ComponentId | null;
    time: number;
  }> = [
    { x: 30, y: 20, width: 340, height: 200, pick: null, time: 5.6 },
    { x: 30, y: 250, width: 340, height: 200, pick: 'xenon-tanks', time: 0.3 },
    { x: 420, y: 25, width: 300, height: 420, pick: null, time: 6.2 },
    { x: 770, y: 25, width: 300, height: 420, pick: 'laser', time: 0.3 },
  ];
  for (const box of boxes) {
    g.save();
    g.translate(box.x, box.y);
    g.strokeStyle = UI_COLORS.line;
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, box.width - 1, box.height - 1);
    diagram.draw(g, box.width, box.height, { highlight: box.pick, time: box.time });

    const pose = spacecraftDiagramPose(box.width, box.height);
    if (box.pick !== null) {
      const bounds = componentBounds(box.pick, pose);
      g.setLineDash([3, 3]);
      g.strokeStyle = UI_COLORS.good;
      g.strokeRect(bounds.x - 4, bounds.y - 4, bounds.width + 8, bounds.height + 8);
      g.setLineDash([]);
    }
    COMPONENT_IDS.forEach((component) => {
      const anchor = diagram.anchor(component, box.width, box.height);
      const hit = diagram.hitTest(anchor.x, anchor.y, box.width, box.height);
      // A filled dot when the hit test agrees with the anchor, a hollow red ring if not.
      g.beginPath();
      g.arc(anchor.x, anchor.y, 2.5, 0, Math.PI * 2);
      if (hit === component) {
        g.fillStyle = UI_COLORS.bad;
        g.fill();
      } else {
        g.strokeStyle = UI_COLORS.bad;
        g.lineWidth = 2;
        g.stroke();
      }
    });
    g.restore();
  }
  label(g, 'dots: anchor() of every part (filled = hitTest agrees)', 930, 462, 11);
}

/** Paints which component hitTestSpacecraft() returns for every pixel around the craft. */
function drawHitMap(): void {
  const g = addSection(
    'sc-hitmap',
    'Hit-test map (default 14 px slop): each colour is the component returned for that pixel',
    300,
  );
  const colors: Record<ComponentId, string> = {
    'solar-arrays': WORLD_COLORS.solarCellLight,
    'hall-thrusters': WORLD_COLORS.ion,
    'xenon-tanks': UI_COLORS.text1,
    antenna: WORLD_COLORS.boom,
    imager: UI_COLORS.good,
    spectrometer: UI_COLORS.bad,
    magnetometer: UI_COLORS.warn,
    laser: WORLD_COLORS.laser,
    bus: WORLD_COLORS.bodyFoil,
  };
  const maps: Array<{
    pose: SpacecraftPose;
    left: number;
    top: number;
    width: number;
    height: number;
  }> = [
    { pose: { x: 300, y: 150, scale: scaleFor(520) }, left: 20, top: 20, width: 560, height: 260 },
    {
      pose: { x: 880, y: 150, scale: 38, rotation: 0 },
      left: 700,
      top: 10,
      width: 360,
      height: 280,
    },
  ];
  for (const map of maps) {
    const step = 2;
    for (let y = map.top; y < map.top + map.height; y += step) {
      for (let x = map.left; x < map.left + map.width; x += step) {
        const hit = hitTestSpacecraft(x + step / 2, y + step / 2, map.pose);
        if (hit === null) continue;
        g.fillStyle = colors[hit];
        g.fillRect(x, y, step, step);
      }
    }
    g.save();
    g.beginPath();
    g.rect(map.left, map.top, map.width, map.height);
    g.clip();
    g.globalAlpha = 0.55;
    drawSpacecraft(g, map.pose, { detail: 'high' });
    g.restore();
    COMPONENT_IDS.forEach((component) => {
      const anchor = componentAnchor(component, map.pose);
      g.beginPath();
      g.arc(anchor.x, anchor.y, 2.5, 0, Math.PI * 2);
      g.fillStyle = UI_COLORS.space0;
      g.fill();
    });
  }
}

// ---------------------------------------------------------------------------
// Asteroid
// ---------------------------------------------------------------------------

function drawPsycheSpin(): void {
  const g = addSection(
    'psyche-spin',
    'Psyche: one turn in 8 steps (radius 66 px), then 16 steps (radius 34 px)',
    290,
  );
  for (let i = 0; i < 8; i++) {
    const x = 75 + i * 150;
    const spin = (i / 8) * Math.PI * 2;
    drawPsyche(g, x, 80, 66, { spin });
    label(g, `spin ${i}/8`, x, 162);
  }
  for (let i = 0; i < 16; i++) {
    const x = 38 + i * 75;
    drawPsyche(g, x, 220, 34, { spin: (i / 16) * Math.PI * 2, detail: 'high' });
    label(g, `${i}/16`, x, 276, 11);
  }
}

function drawPsycheSizes(): void {
  const g = addSection(
    'psyche-sizes',
    'Psyche: radius 120, 60, 24 and 10 px, lit from the upper left, the right and below',
    560,
  );
  const lights = [
    { angle: -0.75 * Math.PI, name: 'light from upper left' },
    { angle: 0, name: 'light from the right' },
    { angle: 0.5 * Math.PI, name: 'light from below' },
  ];
  lights.forEach((light, row) => {
    const y = 95 + row * 185;
    const spin = 0.9 + row * 2.1;
    drawPsyche(g, 170, y, 120, { spin, lightAngle: light.angle });
    drawPsyche(g, 420, y, 60, { spin, lightAngle: light.angle });
    drawPsyche(g, 560, y, 24, { spin, lightAngle: light.angle });
    drawPsyche(g, 630, y, 10, { spin, lightAngle: light.angle });
    label(g, light.name, 520, y + 86);
    // The same body tilted, and with the outline helper drawn over it.
    drawPsyche(g, 800, y, 60, { spin, lightAngle: light.angle, tilt: 0.5 });
    label(g, 'tilt 0.5', 800, y + 86);
    drawPsyche(g, 1010, y, 80, { spin, lightAngle: light.angle });
    const outline = psycheOutlinePath(80, spin);
    g.beginPath();
    outline.trace(g, 1010, y);
    g.strokeStyle = UI_COLORS.good;
    g.lineWidth = 1;
    g.setLineDash([4, 4]);
    g.stroke();
    g.setLineDash([]);
    label(g, 'psycheOutlinePath (dashed)', 1010, y + 86);
  });
}

function drawPsycheLarge(): void {
  const g = addSection('psyche-large', 'Psyche: radius 180 px at three spins', 300);
  for (let i = 0; i < 3; i++) {
    drawPsyche(g, 200 + i * 400, 150, 180, { spin: 0.4 + i * 2.2 });
  }
}

// ---------------------------------------------------------------------------
// Sun and planets
// ---------------------------------------------------------------------------

function drawPlanets(): void {
  const g = addSection(
    'planets',
    'Sun, Earth and Mars at radius 60, 24 and 6 px (Mars at phase 0, 0.25, 0.5, 0.75 and 1)',
    470,
  );
  const rows = [
    { radius: 60, y: 110, step: 130 },
    { radius: 24, y: 300, step: 76 },
    { radius: 6, y: 400, step: 46 },
  ];
  for (const row of rows) {
    const r = row.radius;
    label(g, `radius ${r} px`, 50, row.y + 4);
    let x = 160;
    drawSun(g, x, row.y, r, 0);
    x += row.step + (r >= 60 ? 30 : 10);
    drawEarth(g, x, row.y, r, { spin: 0 });
    x += row.step;
    drawEarth(g, x, row.y, r, { spin: 2.2, lightAngle: 0 });
    x += row.step;
    for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
      drawMars(g, x, row.y, r, { phase, spin: phase * 3 });
      x += row.step;
    }
  }
  label(g, 'Sun', 160, 205);
  label(g, 'Earth: spin 0, then spin 2.2 lit from the right', 385, 205);
  label(g, 'Mars: phase 0, 0.25, 0.5, 0.75 and 1', 840, 205);
}

function drawPlanetSpins(): void {
  const g = addSection('planet-spins', 'Earth and Mars: one turn in 8 steps (radius 52 px)', 260);
  for (let i = 0; i < 8; i++) {
    const spin = (i / 8) * Math.PI * 2;
    drawEarth(g, 80 + i * 148, 66, 52, { spin });
    drawMars(g, 80 + i * 148, 192, 52, { spin, phase: 0.2 });
  }
}

function drawPlanetsLarge(): void {
  const g = addSection('planets-large', 'Sun, Earth and Mars at radius 110 px', 300);
  drawSun(g, 220, 150, 70, 0);
  drawEarth(g, 600, 150, 110, { spin: 0.3 });
  drawMars(g, 950, 150, 110, { spin: 1.0, phase: 0.3 });
}

// ---------------------------------------------------------------------------
// Backdrop
// ---------------------------------------------------------------------------

const TINTS: BackdropTint[] = ['violet', 'warm', 'cool'];
const backdrops = TINTS.map((tint, i) => createSpaceBackdrop({ seed: 7 + i * 101, tint }));

function drawBackdrops(): void {
  const g = addSection(
    'backdrop',
    'Backdrop: violet, warm and cool tints (390 x 560 each, phone portrait)',
    580,
  );
  backdrops.forEach((backdrop, i) => {
    g.save();
    g.translate(10 + i * 398, 10);
    g.beginPath();
    g.rect(0, 0, 390, 560);
    g.clip();
    backdrop.draw(g, 390, 560, 0, 0, 0, { twinkle: false });
    g.restore();
    label(g, TINTS[i] as string, 10 + i * 398 + 195, 30, 13);
  });
}

function drawBackdropWide(): void {
  const g = addSection(
    'backdrop-wide',
    'Backdrop: landscape 1200 x 420 with the cast in place; right third dimmed by 0.7',
    420,
  );
  const backdrop = createSpaceBackdrop({ seed: 42, tint: 'violet' });
  g.save();
  g.beginPath();
  g.rect(0, 0, 800, 420);
  g.clip();
  backdrop.draw(g, 1200, 420, 0, 0, 0);
  g.restore();
  g.save();
  g.beginPath();
  g.rect(800, 0, 400, 420);
  g.clip();
  backdrop.draw(g, 1200, 420, 0, 0, 0, { dim: 0.7 });
  g.restore();
  drawSun(g, 90, 90, 30, 0);
  drawEarth(g, 300, 300, 22, { lightAngle: Math.atan2(90 - 300, 90 - 300) });
  drawMars(g, 520, 130, 16, { lightAngle: Math.atan2(90 - 130, 90 - 520), phase: 0.3 });
  drawPsyche(g, 700, 250, 70, { spin: 1.2, lightAngle: Math.atan2(90 - 250, 90 - 700) });
  craft(g, 470, 290, 150, { thrust: 0.7, time: 0.2 }, 62 * DEG);
  craft(g, 1000, 200, 120, {}, -20 * DEG);
}

// ---------------------------------------------------------------------------
// Live preview
// ---------------------------------------------------------------------------

/** Everything in motion, for a person to look at. Not used by the screenshots. */
function startLive(): void {
  const height = 320;
  const g = addSection(
    'live',
    'Live: the cast in motion (thrust, highlight pulse, spins, twinkling stars, slow scroll)',
    height,
  );
  const backdrop = createSpaceBackdrop({ seed: 2026, tint: 'violet' });
  const backdropOptions = { twinkle: true };
  const pose: SpacecraftPose = { x: 930, y: 150, scale: scaleFor(300), rotation: 0 };
  const style: SpacecraftStyle = { thrust: 0, time: 0, highlight: null, dimOthers: true };
  const psyche = { spin: 0, lightAngle: Math.PI };
  const earth = { spin: 0, lightAngle: Math.PI };
  const mars = { spin: 0, lightAngle: Math.PI, phase: 0.3 };

  const frame = (milliseconds: number): void => {
    const time = milliseconds / 1000;
    g.save();
    g.beginPath();
    g.rect(0, 0, PAGE_WIDTH, height);
    g.clip();
    backdrop.draw(g, PAGE_WIDTH, height, time * 14, time * 3, time, backdropOptions);
    drawSun(g, 70, 90, 30, time);
    earth.spin = time * 0.5;
    drawEarth(g, 190, 230, 34, earth);
    mars.spin = time * 0.45;
    mars.phase = 0.5 + 0.5 * Math.sin(time * 0.3);
    drawMars(g, 300, 110, 26, mars);
    psyche.spin = time * 0.6;
    drawPsyche(g, 520, 160, 110, psyche);
    // Every two seconds the highlight moves on to the next part, then pauses.
    const step = Math.floor(time / 2) % (COMPONENT_IDS.length + 2);
    style.highlight = COMPONENT_IDS[step] ?? null;
    style.thrust = Math.max(0, Math.sin(time * 0.8));
    style.time = time;
    drawSpacecraft(g, pose, style);
    g.restore();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------

/**
 * Times one of the draw functions. Every call uses a fresh canvas: browsers move
 * a canvas to slow software drawing once its pixels have been read back a few
 * times, which would spoil later measurements.
 */
function timeDraw(name: string, iterations: number): number {
  const size = 420;
  const dpr = window.devicePixelRatio || 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  const g = canvas.getContext('2d');
  if (g === null) throw new Error('This browser has no 2D canvas.');
  g.scale(dpr, dpr);
  const backdrop = createSpaceBackdrop({ seed: 99, tint: 'violet' });
  const highPose: SpacecraftPose = { x: 210, y: 150, scale: scaleFor(300), rotation: 0.3 };
  const highStyle: SpacecraftStyle = { thrust: 0.8, time: 0, highlight: null };
  const lowPose: SpacecraftPose = { x: 210, y: 150, scale: scaleFor(48), rotation: 0.3 };
  const lowStyle: SpacecraftStyle = { thrust: 0.8, time: 0 };
  const psycheHigh = { spin: 0, detail: 'high' as const };
  const psycheLow = { spin: 0, detail: 'low' as const };
  const planet = { spin: 0, phase: 0.3 };

  const draws: Record<string, (i: number) => void> = {
    'spacecraft-high': (i) => {
      highStyle.time = i * 0.016;
      drawSpacecraft(g, highPose, highStyle);
    },
    'spacecraft-low': (i) => {
      lowStyle.time = i * 0.016;
      drawSpacecraft(g, lowPose, lowStyle);
    },
    'psyche-high': (i) => {
      psycheHigh.spin = i * 0.01;
      drawPsyche(g, 210, 210, 120, psycheHigh);
    },
    'psyche-low': (i) => {
      psycheLow.spin = i * 0.01;
      drawPsyche(g, 210, 210, 24, psycheLow);
    },
    earth: (i) => {
      planet.spin = i * 0.01;
      drawEarth(g, 210, 210, 60, planet);
    },
    mars: (i) => {
      planet.spin = i * 0.01;
      drawMars(g, 210, 210, 60, planet);
    },
    sun: (i) => drawSun(g, 210, 210, 60, i * 0.016),
    backdrop: (i) => backdrop.draw(g, size, size, i * 2, i, i * 0.016),
  };
  const draw = draws[name];
  if (draw === undefined) throw new Error(`timeDraw: unknown name "${name}".`);
  const count = Math.max(1, Math.floor(iterations));
  // Warm-up: builds paths, sprites and gradients, which is not part of a normal frame.
  for (let i = 0; i < 30; i++) draw(i);
  g.getImageData(0, 0, 1, 1);
  const start = performance.now();
  for (let i = 0; i < count; i++) draw(i);
  // Reading a pixel back forces the browser to finish painting before the clock stops.
  g.getImageData(0, 0, 1, 1);
  const elapsed = performance.now() - start;
  backdrop.dispose();
  canvas.width = 0;
  canvas.height = 0;
  return elapsed / count;
}

// ---------------------------------------------------------------------------

drawSizes();
drawZoom();
drawRotations();
drawThrust();
drawHighlights();
drawCloseUps();
drawSmallHighlights();
drawDiagrams();
drawHitMap();
drawPsycheSpin();
drawPsycheSizes();
drawPsycheLarge();
drawPlanets();
drawPlanetSpins();
drawPlanetsLarge();
drawBackdrops();
drawBackdropWide();
startLive();

window.__gallery = { ready: true, timeDraw };
