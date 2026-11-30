import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMPONENT_IDS, type ComponentId } from '@/content/model';
import {
  componentAnchor,
  componentBounds,
  createSpacecraftDiagram,
  drawSpacecraft,
  hitTestSpacecraft,
  SOLAR_PANELS_M,
  SPACECRAFT_POINTS_M,
  SPACECRAFT_SIZE_M,
  type SpacecraftPose,
  spacecraftDiagramPose,
  spacecraftToScreen,
} from './spacecraft';
import {
  createFakeContext,
  FORBIDDEN_CANVAS_FEATURES,
  installFakeCanvas,
  isBalanced,
} from './test-support';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The model itself: 1 px per metre, centred on the origin, not rotated. */
const MODEL: SpacecraftPose = { x: 0, y: 0, scale: 1 };

/** A spread of placements: tiny, typical, huge, moved and turned every which way. */
const POSES: readonly SpacecraftPose[] = [
  MODEL,
  { x: 200, y: 150, scale: 12 },
  { x: 50, y: 60, scale: 48 / SPACECRAFT_SIZE_M.length },
  { x: 180, y: 400, scale: 40 },
  { x: 300, y: 300, scale: 12, rotation: Math.PI / 4 },
  { x: 300, y: 300, scale: 15, rotation: Math.PI / 2 },
  { x: -40, y: 900, scale: 9, rotation: (200 * Math.PI) / 180 },
  { x: 10, y: 10, scale: 3, rotation: -1.1 },
  { x: 500, y: 20, scale: 22, rotation: 7.5 },
];

/** Smallest box that contains the bounds of every component. */
function wholeCraftBounds(pose: SpacecraftPose): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const component of COMPONENT_IDS) {
    const box = componentBounds(component, pose);
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { left, top, right, bottom };
}

describe('spacecraft geometry', () => {
  it('has the real overall size: 24.76 m long and 7.34 m wide', () => {
    expect(SPACECRAFT_SIZE_M).toEqual({ length: 24.76, width: 7.34 });
    const arrays = componentBounds('solar-arrays', MODEL);
    expect(arrays.width).toBeCloseTo(24.76, 6);
    expect(arrays.height).toBeCloseTo(7.34, 6);
    // Centred on the body.
    expect(arrays.x).toBeCloseTo(-12.38, 6);
    expect(arrays.y).toBeCloseTo(-3.67, 6);
  });

  it('keeps the real length-to-width ratio within a few percent, booms and dish included', () => {
    const all = wholeCraftBounds(MODEL);
    const ratio = (all.right - all.left) / (all.bottom - all.top);
    const real = 24.76 / 7.34;
    expect(Math.abs(ratio - real) / real).toBeLessThan(0.03);
    // Nothing sticks out beyond the arrays.
    expect(all.right - all.left).toBeCloseTo(24.76, 6);
    expect(all.bottom - all.top).toBeCloseTo(7.34, 6);
  });

  it('has two wings of five panels each', () => {
    expect(SOLAR_PANELS_M).toHaveLength(10);
    expect(SOLAR_PANELS_M.filter((panel) => panel.wing === 'left')).toHaveLength(5);
    expect(SOLAR_PANELS_M.filter((panel) => panel.wing === 'right')).toHaveLength(5);
    for (const panel of SOLAR_PANELS_M) {
      // Right-wing panels lie entirely right of the body, left-wing ones left of it.
      if (panel.wing === 'right') expect(panel.x).toBeGreaterThan(1.2);
      else expect(panel.x + panel.width).toBeLessThan(-1.2);
    }
  });

  it('arranges each wing as a plus sign: a centre panel with one neighbour on every side', () => {
    for (const wing of ['left', 'right'] as const) {
      const panels = SOLAR_PANELS_M.filter((panel) => panel.wing === wing);
      const centres = panels.map((panel) => ({
        x: panel.x + panel.width / 2,
        y: panel.y + panel.height / 2,
      }));
      const columns = [...new Set(centres.map((c) => c.x.toFixed(3)))];
      const rows = [...new Set(centres.map((c) => c.y.toFixed(3)))];
      expect(columns).toHaveLength(3);
      expect(rows).toHaveLength(3);
      const middleX = centres.map((c) => c.x).sort((a, b) => a - b)[2] as number;
      // Three panels share the middle column, three share the middle row.
      expect(centres.filter((c) => Math.abs(c.x - middleX) < 1e-6)).toHaveLength(3);
      expect(centres.filter((c) => Math.abs(c.y) < 1e-6)).toHaveLength(3);
    }
  });

  it('mirrors the left wing from the right wing and never lets panels overlap', () => {
    const right = SOLAR_PANELS_M.filter((panel) => panel.wing === 'right');
    const left = SOLAR_PANELS_M.filter((panel) => panel.wing === 'left');
    right.forEach((panel, i) => {
      const twin = left[i];
      expect(twin).toBeDefined();
      expect(twin?.x).toBeCloseTo(-(panel.x + panel.width), 9);
      expect(twin?.y).toBeCloseTo(panel.y, 9);
    });
    for (const a of SOLAR_PANELS_M) {
      for (const b of SOLAR_PANELS_M) {
        if (a === b) continue;
        const apartX = a.x + a.width <= b.x || b.x + b.width <= a.x;
        const apartY = a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apartX || apartY).toBe(true);
      }
    }
  });

  it('gives the body the size of a small van and puts the thrusters behind it', () => {
    const bus = componentBounds('bus', MODEL);
    expect(bus.width).toBeCloseTo(2.4, 6);
    expect(bus.height).toBeCloseTo(3.1, 6);
    const thrusters = componentBounds('hall-thrusters', MODEL);
    // +y is "behind": the craft flies up the screen at rotation 0.
    expect(thrusters.y + thrusters.height).toBeGreaterThan(bus.y + bus.height);
    const dish = componentBounds('antenna', MODEL);
    expect(dish.width).toBeCloseTo(2, 6);
    expect(dish.height).toBeCloseTo(2, 6);
  });
});

describe('hitTestSpacecraft', () => {
  it('hits every component at its own anchor, in every pose', () => {
    for (const pose of POSES) {
      for (const component of COMPONENT_IDS) {
        const anchor = componentAnchor(component, pose);
        expect(
          hitTestSpacecraft(anchor.x, anchor.y, pose),
          `${component} at ${JSON.stringify(pose)}`,
        ).toBe(component);
      }
    }
  });

  it('still hits every component at its anchor with no slop at all', () => {
    for (const pose of POSES) {
      for (const component of COMPONENT_IDS) {
        const anchor = componentAnchor(component, pose);
        expect(hitTestSpacecraft(anchor.x, anchor.y, pose, 0)).toBe(component);
      }
    }
  });

  it('returns null well away from the craft', () => {
    for (const pose of POSES) {
      const reach = SPACECRAFT_SIZE_M.length * pose.scale;
      expect(hitTestSpacecraft(pose.x + reach, pose.y + reach, pose)).toBeNull();
      expect(hitTestSpacecraft(pose.x - reach * 3, pose.y, pose)).toBeNull();
      expect(hitTestSpacecraft(pose.x, pose.y + reach * 0.5 + 15, pose)).toBeNull();
    }
  });

  it('reaches slopPx beyond a part and no further', () => {
    const pose: SpacecraftPose = { x: 400, y: 300, scale: 10 };
    const wingTip = 400 + 12.38 * 10;
    expect(hitTestSpacecraft(wingTip + 10, 300, pose)).toBe('solar-arrays');
    expect(hitTestSpacecraft(wingTip + 13.5, 300, pose)).toBe('solar-arrays');
    expect(hitTestSpacecraft(wingTip + 14.5, 300, pose)).toBeNull();
    expect(hitTestSpacecraft(wingTip + 30, 300, pose, 40)).toBe('solar-arrays');
    expect(hitTestSpacecraft(wingTip + 1, 300, pose, 0)).toBeNull();
  });

  it('prefers the smaller part where parts overlap', () => {
    const pose: SpacecraftPose = { x: 0, y: 0, scale: 20 };
    // The dish and the tank window both lie on top of the body.
    expect(hitTestSpacecraft(0, -0.6 * 20, pose)).toBe('antenna');
    expect(hitTestSpacecraft(0.2 * 20, 0.9 * 20, pose)).toBe('xenon-tanks');
    // Bare deck beside the tank window is the body itself.
    expect(hitTestSpacecraft(0.95 * 20, 0.8 * 20, pose)).toBe('bus');
  });

  it('gives thin booms a finger-sized target', () => {
    const pose: SpacecraftPose = { x: 0, y: 0, scale: 12 };
    const magnetometer = componentAnchor('magnetometer', pose);
    const spectrometer = componentAnchor('spectrometer', pose);
    // 9 px off the boom, on the side facing away from the rest of the craft.
    expect(hitTestSpacecraft(magnetometer.x - 9, magnetometer.y, pose)).toBe('magnetometer');
    expect(hitTestSpacecraft(spectrometer.x + 9, spectrometer.y - 4, pose)).toBe('spectrometer');
  });

  it('follows the rotation of the pose', () => {
    const upright: SpacecraftPose = { x: 100, y: 100, scale: 10 };
    const quarterTurn: SpacecraftPose = { x: 100, y: 100, scale: 10, rotation: Math.PI / 2 };
    // 80 px right of the centre is a wing when upright ...
    expect(hitTestSpacecraft(180, 100, upright)).toBe('solar-arrays');
    // ... and empty space after a quarter turn, when the wings point up and down.
    expect(hitTestSpacecraft(180, 100, quarterTurn)).toBeNull();
    expect(hitTestSpacecraft(100, 180, quarterTurn)).toBe('solar-arrays');
    // Rotation is clockwise on screen: the thrusters (model +y) end up on the left.
    const thrusters = componentAnchor('hall-thrusters', quarterTurn);
    expect(thrusters.x).toBeLessThan(100);
    expect(thrusters.y).toBeCloseTo(100, 6);
  });

  it('returns null for a pose without a usable scale', () => {
    expect(hitTestSpacecraft(0, 0, { x: 0, y: 0, scale: 0 })).toBeNull();
    expect(hitTestSpacecraft(0, 0, { x: 0, y: 0, scale: -3 })).toBeNull();
    expect(hitTestSpacecraft(0, 0, { x: 0, y: 0, scale: Number.NaN })).toBeNull();
  });
});

describe('componentAnchor and componentBounds', () => {
  it('places every anchor inside the bounds of its component', () => {
    for (const pose of POSES) {
      for (const component of COMPONENT_IDS) {
        const anchor = componentAnchor(component, pose);
        const box = componentBounds(component, pose);
        expect(anchor.x).toBeGreaterThanOrEqual(box.x - 1e-9);
        expect(anchor.x).toBeLessThanOrEqual(box.x + box.width + 1e-9);
        expect(anchor.y).toBeGreaterThanOrEqual(box.y - 1e-9);
        expect(anchor.y).toBeLessThanOrEqual(box.y + box.height + 1e-9);
      }
    }
  });

  it('gives every component its own anchor, clearly apart from the others', () => {
    const anchors = COMPONENT_IDS.map((component) => componentAnchor(component, MODEL));
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        const a = anchors[i] as { x: number; y: number };
        const b = anchors[j] as { x: number; y: number };
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.7);
      }
    }
  });

  it('scales and moves with the pose', () => {
    const anchor = componentAnchor('antenna', MODEL);
    const moved = componentAnchor('antenna', { x: 30, y: -20, scale: 5 });
    expect(moved.x).toBeCloseTo(30 + anchor.x * 5, 9);
    expect(moved.y).toBeCloseTo(-20 + anchor.y * 5, 9);
    const box = componentBounds('bus', { x: 30, y: -20, scale: 5 });
    expect(box.width).toBeCloseTo(12, 9);
    expect(box.height).toBeCloseTo(15.5, 9);
  });

  it('swaps width and height of the arrays after a quarter turn', () => {
    const box = componentBounds('solar-arrays', { x: 0, y: 0, scale: 2, rotation: Math.PI / 2 });
    expect(box.width).toBeCloseTo(7.34 * 2, 6);
    expect(box.height).toBeCloseTo(24.76 * 2, 6);
  });

  it('converts model points to the screen, and names the points effects attach to', () => {
    const pose: SpacecraftPose = { x: 100, y: 50, scale: 10, rotation: Math.PI / 2 };
    // A quarter turn clockwise: model +x points down the screen, model +y to the left.
    expect(spacecraftToScreen(0, 0, pose)).toEqual({ x: 100, y: 50 });
    const along = spacecraftToScreen(2, 0, pose);
    expect(along.x).toBeCloseTo(100, 9);
    expect(along.y).toBeCloseTo(70, 9);
    const behind = spacecraftToScreen(0, 3, pose);
    expect(behind.x).toBeCloseTo(70, 9);
    expect(behind.y).toBeCloseTo(50, 9);

    for (const anyPose of POSES) {
      // Each named point lies on the part it belongs to.
      const laser = SPACECRAFT_POINTS_M.laserAperture;
      const dish = SPACECRAFT_POINTS_M.dishCentre;
      const exit = SPACECRAFT_POINTS_M.thrusterExit;
      const at = (point: { x: number; y: number }): ComponentId | null => {
        const screen = spacecraftToScreen(point.x, point.y, anyPose);
        return hitTestSpacecraft(screen.x, screen.y, anyPose, 0);
      };
      expect(at(laser)).toBe('laser');
      expect(at(dish)).toBe('antenna');
      expect(at(exit)).toBe('hall-thrusters');
      // The anchor of a part is the same conversion of its model anchor.
      const anchor = componentAnchor('antenna', anyPose);
      const viaPoint = spacecraftToScreen(dish.x, dish.y, anyPose);
      expect(anchor.x).toBeCloseTo(viaPoint.x, 9);
      expect(anchor.y).toBeCloseTo(viaPoint.y, 9);
    }
  });

  it('throws a clear error for an unknown component', () => {
    expect(() => componentAnchor('warp-drive' as ComponentId, MODEL)).toThrow(/warp-drive/);
  });
});

describe('drawSpacecraft', () => {
  it('draws without a browser once Path2D exists, and leaves the context balanced', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    for (const pose of POSES) {
      drawSpacecraft(fake.g, pose);
      drawSpacecraft(fake.g, pose, { highlight: 'imager', dimOthers: true, time: 1.5 });
    }
    expect(isBalanced(fake.names())).toBe(true);
    for (const value of fake.numbers()) expect(Number.isFinite(value)).toBe(true);
  });

  it('places the model with exactly the pose it was given', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    drawSpacecraft(fake.g, { x: 123, y: 45, scale: 7, rotation: 0.5 });
    const transforms = fake.calls.filter((call) =>
      ['translate', 'rotate', 'scale'].includes(call[0]),
    );
    expect(transforms).toEqual([
      ['translate', 123, 45],
      ['rotate', 0.5],
      ['scale', 7, 7],
    ]);
  });

  it('is deterministic: the same pose and style give the same drawing commands', () => {
    installFakeCanvas();
    const first = createFakeContext();
    const second = createFakeContext();
    const pose: SpacecraftPose = { x: 200, y: 150, scale: 12, rotation: 0.3 };
    const style = { highlight: 'antenna' as const, dimOthers: true, time: 2.25, arrayLight: 0.6 };
    drawSpacecraft(first.g, pose, style);
    drawSpacecraft(second.g, pose, style);
    // Path2D objects are compared by their recorded commands.
    expect(JSON.stringify(second.calls)).toBe(JSON.stringify(first.calls));
    expect(first.calls.length).toBeGreaterThan(40);
  });

  it('simplifies the drawing when the craft is small', () => {
    installFakeCanvas();
    const paint = (acrossPx: number, detail?: 'auto' | 'low' | 'high'): number => {
      const fake = createFakeContext();
      drawSpacecraft(
        fake.g,
        { x: 0, y: 0, scale: acrossPx / SPACECRAFT_SIZE_M.length },
        detail === undefined ? {} : { detail },
      );
      return fake.count('fill') + fake.count('stroke') + fake.count('fillRect');
    };
    const full = paint(300);
    const medium = paint(120);
    const tiny = paint(48);
    expect(tiny).toBeLessThan(medium);
    expect(medium).toBeLessThan(full);
    // 'auto' switches at about 70 px; 'low' and 'high' override it.
    expect(paint(69)).toBe(tiny);
    expect(paint(71)).toBeGreaterThan(tiny);
    expect(paint(300, 'low')).toBe(tiny);
    expect(paint(48, 'high')).toBeGreaterThan(tiny);
  });

  it('draws the plume only when there is thrust, from a sprite that is built once', () => {
    const log = installFakeCanvas();
    const fake = createFakeContext();
    const pose: SpacecraftPose = { x: 0, y: 0, scale: 12 };
    drawSpacecraft(fake.g, pose, { thrust: 0 });
    expect(fake.count('drawImage')).toBe(0);
    drawSpacecraft(fake.g, pose, { thrust: 1, time: 0.1 });
    expect(fake.count('drawImage')).toBeGreaterThan(0);
    // Whatever sprites the first plume needed exist now: further frames create none.
    const spritesAfterFirstPlume = log.canvases.length;
    drawSpacecraft(fake.g, pose, { thrust: 0.4, time: 0.2 });
    drawSpacecraft(fake.g, pose, { thrust: 1, time: 0.3 });
    expect(log.canvases.length).toBe(spritesAfterFirstPlume);
  });

  it('adds an outline and a halo for the highlighted component', () => {
    installFakeCanvas();
    const plain = createFakeContext();
    const lit = createFakeContext();
    const pose: SpacecraftPose = { x: 0, y: 0, scale: 12 };
    drawSpacecraft(plain.g, pose);
    for (const component of COMPONENT_IDS) {
      lit.reset();
      drawSpacecraft(lit.g, pose, { highlight: component, time: 0.4 });
      // Halo rings, a dark keyline and the bright line: at least eight more strokes.
      expect(lit.count('stroke') - plain.count('stroke')).toBeGreaterThanOrEqual(8);
      expect(lit.count('clip')).toBe(1);
    }
  });

  it('never uses canvas features that our minimum browsers lack', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    for (const component of COMPONENT_IDS) {
      for (const pose of POSES) {
        drawSpacecraft(fake.g, pose, { highlight: component, dimOthers: true, thrust: 0.7 });
      }
    }
    const used = new Set(fake.names());
    for (const feature of FORBIDDEN_CANVAS_FEATURES) expect(used.has(feature)).toBe(false);
  });

  it('draws nothing for an unusable scale', () => {
    installFakeCanvas();
    const fake = createFakeContext();
    drawSpacecraft(fake.g, { x: 0, y: 0, scale: 0 });
    drawSpacecraft(fake.g, { x: 0, y: 0, scale: Number.POSITIVE_INFINITY });
    expect(fake.calls).toHaveLength(0);
  });
});

describe('createSpacecraftDiagram', () => {
  const WIDE = { width: 340, height: 200 };
  const TALL = { width: 300, height: 420 };

  it('fits and centres the craft in a wide box, arrays left to right', () => {
    const pose = spacecraftDiagramPose(WIDE.width, WIDE.height);
    expect(pose.rotation).toBe(0);
    expect(pose.x).toBe(170);
    expect(pose.y).toBe(100);
    const all = wholeCraftBounds(pose);
    // Comfortable margins on every side, and most of the width used.
    expect(all.left).toBeGreaterThanOrEqual(10);
    expect(all.top).toBeGreaterThanOrEqual(10);
    expect(all.right).toBeLessThanOrEqual(WIDE.width - 10);
    expect(all.bottom).toBeLessThanOrEqual(WIDE.height - 10);
    expect(all.right - all.left).toBeGreaterThan(WIDE.width * 0.8);
    // Centred.
    expect((all.left + all.right) / 2).toBeCloseTo(WIDE.width / 2, 6);
    expect((all.top + all.bottom) / 2).toBeCloseTo(WIDE.height / 2, 6);
  });

  it('turns the craft a quarter turn in a tall box, so the arrays run top to bottom', () => {
    const pose = spacecraftDiagramPose(TALL.width, TALL.height);
    expect(pose.rotation).toBeCloseTo(Math.PI / 2, 12);
    const all = wholeCraftBounds(pose);
    expect(all.bottom - all.top).toBeGreaterThan(all.right - all.left);
    expect(all.bottom - all.top).toBeGreaterThan(TALL.height * 0.8);
    expect(all.left).toBeGreaterThanOrEqual(10);
    expect(all.top).toBeGreaterThanOrEqual(10);
    expect(all.right).toBeLessThanOrEqual(TALL.width - 10);
    expect(all.bottom).toBeLessThanOrEqual(TALL.height - 10);
    // The drawing stays large: bigger than it would be without the turn.
    const unturned = Math.min(
      TALL.width / SPACECRAFT_SIZE_M.length,
      TALL.height / SPACECRAFT_SIZE_M.width,
    );
    expect(pose.scale).toBeGreaterThan(unturned);
  });

  it('hit-tests every component at its own anchor, in wide and tall boxes', () => {
    const diagram = createSpacecraftDiagram();
    for (const box of [WIDE, TALL, { width: 800, height: 300 }, { width: 220, height: 640 }]) {
      for (const component of COMPONENT_IDS) {
        const anchor = diagram.anchor(component, box.width, box.height);
        expect(anchor.x).toBeGreaterThan(0);
        expect(anchor.x).toBeLessThan(box.width);
        expect(anchor.y).toBeGreaterThan(0);
        expect(anchor.y).toBeLessThan(box.height);
        expect(diagram.hitTest(anchor.x, anchor.y, box.width, box.height)).toBe(component);
      }
    }
  });

  it('draws with exactly the placement that hitTest and anchor use', () => {
    installFakeCanvas();
    const diagram = createSpacecraftDiagram();
    for (const box of [WIDE, TALL]) {
      const fake = createFakeContext();
      diagram.draw(fake.g, box.width, box.height, { highlight: 'laser', time: 0.5 });
      // Read the pose back from what draw() did to the context ...
      const translate = fake.calls.find((call) => call[0] === 'translate');
      const scale = fake.calls.find((call) => call[0] === 'scale');
      const rotate = fake.calls.find((call) => call[0] === 'rotate');
      expect(translate).toBeDefined();
      expect(scale).toBeDefined();
      const drawn: SpacecraftPose = {
        x: translate?.[1] as number,
        y: translate?.[2] as number,
        scale: scale?.[1] as number,
        rotation: rotate === undefined ? 0 : (rotate[1] as number),
      };
      expect(drawn).toEqual(spacecraftDiagramPose(box.width, box.height));
      // ... and check that anchors and hit tests agree with that very pose.
      for (const component of COMPONENT_IDS) {
        const expected = componentAnchor(component, drawn);
        const anchor = diagram.anchor(component, box.width, box.height);
        expect(anchor.x).toBeCloseTo(expected.x, 9);
        expect(anchor.y).toBeCloseTo(expected.y, 9);
        expect(diagram.hitTest(expected.x, expected.y, box.width, box.height)).toBe(
          hitTestSpacecraft(expected.x, expected.y, drawn),
        );
      }
      expect(isBalanced(fake.names())).toBe(true);
    }
  });

  it('lets sunlight glint across the arrays now and then, as its idle animation', () => {
    installFakeCanvas();
    const diagram = createSpacecraftDiagram();
    const paint = (
      time: number,
      highlight: ComponentId | null,
    ): { clips: number; fills: number } => {
      const fake = createFakeContext();
      diagram.draw(fake.g, 340, 200, { highlight, time });
      expect(isBalanced(fake.names())).toBe(true);
      return { clips: fake.count('clip'), fills: fake.count('fill') };
    };
    const still = paint(0, null);
    expect(still.clips).toBe(0);
    // Most of the time nothing extra is drawn ...
    expect(paint(2, null)).toEqual(still);
    // ... but late in every 7-second period a band of light crosses the cells.
    const glinting = paint(6, null);
    expect(glinting.clips).toBe(1);
    expect(glinting.fills).toBe(still.fills + 2);
    expect(paint(6 + 7 * 12, null)).toEqual(glinting);
    // No glint while another part is in the spotlight (the arrays are dimmed then).
    expect(paint(6, 'bus').clips).toBe(paint(0, 'bus').clips);
    expect(paint(6, 'solar-arrays').clips).toBe(paint(0, 'solar-arrays').clips + 1);
  });

  it('returns null outside the craft and copes with an empty box', () => {
    const diagram = createSpacecraftDiagram();
    expect(diagram.hitTest(2, 2, WIDE.width, WIDE.height)).toBeNull();
    expect(diagram.hitTest(WIDE.width - 2, WIDE.height - 2, WIDE.width, WIDE.height)).toBeNull();
    expect(diagram.hitTest(10, 10, 0, 0)).toBeNull();
    installFakeCanvas();
    const fake = createFakeContext();
    diagram.draw(fake.g, 0, 100, { highlight: null, time: 0 });
    expect(fake.calls).toHaveLength(0);
  });

  it('keeps separate diagrams independent of each other', () => {
    const first = createSpacecraftDiagram();
    const second = createSpacecraftDiagram();
    const a = first.anchor('bus', WIDE.width, WIDE.height);
    second.anchor('bus', TALL.width, TALL.height);
    expect(first.anchor('bus', WIDE.width, WIDE.height)).toEqual(a);
  });
});
