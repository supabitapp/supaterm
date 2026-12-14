import { basis, linearChannel, translation } from "./math";
import {
  MeshBuilder,
  fillet,
  polygon,
  roundedRect,
  type Material,
  type OutlinePoint,
  type Ring,
} from "./mesh";
import { FLOOR_KIND, FLOOR_PART } from "./renderer";
import {
  SIDE_PULSE_LED_COUNT,
  SIDE_PULSE_LIT_MS,
  sidePulseFrame,
  type SidePulseLight,
} from "./sidePulseEffects";
import type { DeviceModel } from "./stage";

// Millimetres. x runs along the laptop's right side toward the hinge, y is up from the desk, and
// z points out of the side wall, which stands at z = 0.
const SLAB = { from: -64, to: 78, top: 17.1, bottom: 1.6, topEdge: 0.9, bottomEdge: 4.6 } as const;
const WELL = { edge: -21, depth: 0.7 } as const;
const KEY = { size: 16.2, pitch: 19, firstX: -47.5, rows: [-31.6, -50.6] } as const;
const SLOT_Y = 9;
const CAP = { length: 25.9, height: 2.5, proud: 1.3 } as const;
const LED = { first: 0.163, last: 0.837, depth: 0.55, reach: 1.15 } as const;

const WALL_KIND = 2;
const DECK_KIND = 3;
const CAP_KIND = 4;

const ALUMINIUM: Material = { color: 0xc8cacd, roughness: 0.45, metalness: 0.86 };
const WELL_FLOOR: Material = { color: 0x0b0b0c, roughness: 0.6 };
const KEYCAP: Material = { color: 0x1b1b1d, roughness: 0.55 };
const SMOKED: Material = { color: 0x767c83, roughness: 0.55, translucency: 1, kind: CAP_KIND };
const DESK: Material = { color: 0, roughness: 1 };

// Each default effect's first frame is dark, so a new light rises out of the old one fading away.
const FADE_OUT_MS = 260;
// Idle's glow spends its first two seconds dark; starting halfway shows it straight away.
const START_MS: Readonly<Record<SidePulseLight, number>> = {
  attention: 0,
  working: 0,
  done: 0,
  idle: 2000,
};
const LED_POWER = 3.2;
const TOUR: ReadonlyArray<SidePulseLight> = ["working", "attention", "done", "idle"];
const TOUR_STOP_MS = 7000;

const SURFACE = `
float stadium(vec2 q, float halfLength, float halfHeight) {
  q.x = max(abs(q.x) - (halfLength - halfHeight), 0.0);
  return length(q) - halfHeight;
}

float box(vec2 q, vec2 halfSize) {
  vec2 d = abs(q) - halfSize;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

float hdmi(vec2 q) {
  float cut = (abs(q.x) - q.y - 7.55) * 0.7071;
  return max(box(q, vec2(6.8, 2.15)), cut) - 0.4;
}

void surface(int kind, vec3 p, inout Surface s) {
  float along = smoothstep(-48.0, -27.0, p.x) * (1.0 - smoothstep(38.0, 62.0, p.x));
  float across = smoothstep(-60.0, -31.0, p.z) * (1.0 - smoothstep(30.0, 76.0, p.z));
  s.alpha = along * across;
  if (kind == ${FLOOR_KIND}) {
    s.occlusion = smoothstep(-3.0, 15.0, p.z);
  } else if (kind == ${WALL_KIND}) {
    vec2 q = p.xy - vec2(0.0, ${SLOT_Y.toFixed(1)});
    vec2 usb = q - vec2(24.57, 0.0);
    vec2 video = q - vec2(43.07, -0.6);
    float d = min(stadium(q, 13.45, 1.38), min(stadium(usb, 4.25, 1.45), hdmi(video)));
    float aa = fwidth(d) * 0.75 + 0.0001;
    float hole = 1.0 - smoothstep(-aa, aa, d);
    float tongue = min(stadium(usb, 3.2, 0.36), box(video - vec2(0.0, 0.3), vec2(5.4, 0.4)));
    float lip = (1.0 - smoothstep(0.04, 0.34, d)) * (1.0 - hole);
    s.roughness = mix(s.roughness - lip * 0.2, 0.7, hole);
    s.metalness *= 1.0 - hole;
    s.albedo = mix(s.albedo * (1.0 + lip * 0.25), vec3(0.004), hole);
    s.albedo = mix(s.albedo, vec3(0.045), 1.0 - smoothstep(-aa, aa, tongue));
  } else if (kind == ${DECK_KIND}) {
    float zone = smoothstep(-19.9, -19.3, p.z) * (1.0 - smoothstep(-2.9, -2.3, p.z));
    vec2 cell = vec2(p.x / 1.05, p.z / 0.91);
    cell.x += 0.5 * mod(floor(cell.y), 2.0);
    vec2 offset = (fract(cell) - 0.5) * vec2(1.05, 0.91);
    float pixel = fwidth(p.x) + fwidth(p.z);
    float aa = max(pixel * 0.6, 0.0001);
    float perforation = 1.0 - smoothstep(0.25 - aa, 0.25 + aa, length(offset));
    // Past the point where a hole is narrower than a pixel, the grille is drawn as its average tone.
    float detail = clamp(1.7 - pixel * 2.4, 0.0, 1.0);
    float holes = zone * mix(0.2, perforation, detail);
    s.albedo = mix(s.albedo, vec3(0.012), holes);
    s.metalness *= 1.0 - holes;
  } else if (kind == ${CAP_KIND}) {
    s.albedo *= 0.92 + 0.08 * sin(p.y * 21.0) * sin(p.z * 17.0 + 1.0);
  }
}`;

const flat = (
  z0: number,
  y0: number,
  z1: number,
  y1: number,
  nz: number,
  ny: number,
): ReadonlyArray<OutlinePoint> => [
  { x: z0, y: y0, nx: nz, ny },
  { x: z1, y: y1, nx: nz, ny },
];

const arc = (
  centreZ: number,
  centreY: number,
  radius: number,
  from: number,
  to: number,
  steps = 8,
): ReadonlyArray<OutlinePoint> =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / steps;
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);
    return { x: centreZ + radius * nx, y: centreY + radius * ny, nx, ny };
  });

function buildMesh() {
  const builder = new MeshBuilder();
  const { from, to, top, bottom, topEdge, bottomEdge } = SLAB;
  const span: ReadonlyArray<Ring> = [{ h: from }, { h: to }];
  const ribbon = (outline: ReadonlyArray<OutlinePoint>, material: Material) =>
    builder.sweep(outline, span, material, { open: true });

  builder.part("laptop");
  builder.transform = basis([0, 0, 1], [0, 1, 0], [1, 0, 0]);
  ribbon(flat(-84, top - WELL.depth, WELL.edge, top - WELL.depth, 0, 1), WELL_FLOOR);
  ribbon(flat(WELL.edge, top, -topEdge, top, 0, 1), { ...ALUMINIUM, kind: DECK_KIND });
  ribbon(arc(-topEdge, top - topEdge, topEdge, Math.PI / 2, 0), ALUMINIUM);
  ribbon(flat(0, top - topEdge, 0, bottom + bottomEdge, 1, 0), { ...ALUMINIUM, kind: WALL_KIND });
  ribbon(arc(-bottomEdge, bottom + bottomEdge, bottomEdge, 0, -Math.PI / 2), ALUMINIUM);

  builder.transform = basis([1, 0, 0], [0, 0, 1], [0, 1, 0]);
  for (const z of KEY.rows) {
    for (let x: number = KEY.firstX; x < to; x += KEY.pitch) {
      builder.sweep(
        roundedRect(x, z, KEY.size, KEY.size, 1.7),
        [{ h: top - WELL.depth }, ...fillet(top - 0.05, 0.35)],
        KEYCAP,
        { top: {} },
      );
    }
  }

  builder.part("cap");
  builder.transform = translation(0, SLOT_Y, 0);
  builder.sweep(
    roundedRect(0, 0, CAP.length, CAP.height, CAP.height / 2, 10),
    [{ h: -1.5 }, ...fillet(CAP.proud, 0.75)],
    SMOKED,
    { top: { depth: -0.14 } },
  );

  builder.part(FLOOR_PART);
  builder.transform = basis([1, 0, 0], [0, 0, 1], [0, 1, 0]);
  builder.sweep(
    polygon([
      [-80, -14],
      [100, -14],
      [100, 96],
      [-80, 96],
    ]),
    [{ h: 0 }],
    DESK,
    { top: {} },
  );
  return builder.build();
}

export interface SidePulseModel extends DeviceModel {
  /** Shows `light` and stops the tour of the lights. */
  choose(light: SidePulseLight): void;
}

/** Tours the lights in `TOUR` order from `initial`, telling `onChange` about each, until one is chosen. */
export function createSidePulseModel(
  initial: SidePulseLight,
  onChange: (light: SidePulseLight) => void,
): SidePulseModel {
  const ledStep = ((LED.last - LED.first) * CAP.length) / (SIDE_PULSE_LED_COUNT - 1);
  const lights = Array.from(
    { length: SIDE_PULSE_LED_COUNT },
    (_, led) =>
      [(LED.first - 0.5) * CAP.length + led * ledStep, SLOT_Y, LED.depth, LED.reach] as const,
  );
  const current = new Uint8Array(SIDE_PULSE_LED_COUNT * 3);
  const fading = new Uint8Array(SIDE_PULSE_LED_COUNT * 3);
  let light = initial;
  let previous: SidePulseLight | null = null;
  let switchedAt = 0;
  let previousSwitchedAt = 0;
  let now = 0;
  let touring = true;

  const show = (next: SidePulseLight) => {
    if (next === light) return;
    previous = light;
    previousSwitchedAt = switchedAt;
    light = next;
    switchedAt = now;
    onChange(light);
  };

  return {
    scene: {
      mesh: buildMesh(),
      surfaceGlsl: SURFACE,
      bounds: { centre: [8, 9, -4], radius: 84 },
      keyLight: [-0.36, 0.74, 0.57],
      lights,
      spill: { reach: 1.4, strength: 0.5 },
      bloom: 1.15,
      exposure: 1,
      floorShadow: 0.55,
    },
    camera: {
      target: [3.5, 9.4, 0],
      radius: 21,
      yaw: -0.6,
      pitch: 0.42,
      fovY: 0.4,
      swing: { yaw: 0.2, pitch: 0.09 },
    },
    lights(timeMs, out) {
      now = timeMs;
      if (touring && timeMs - switchedAt >= TOUR_STOP_MS) {
        show(TOUR[(TOUR.indexOf(light) + 1) % TOUR.length]!);
      }
      sidePulseFrame(light, timeMs - switchedAt + START_MS[light], current);
      const fade = previous === null ? 0 : Math.max(0, 1 - (timeMs - switchedAt) / FADE_OUT_MS);
      if (previous !== null && fade > 0) {
        sidePulseFrame(previous, timeMs - previousSwitchedAt + START_MS[previous], fading);
      } else {
        previous = null;
        fading.fill(0);
      }
      for (let i = 0; i < current.length; i++) {
        const leaving = linearChannel(fading[i]! / 255) * fade;
        out[i] = (linearChannel(current[i]! / 255) + leaving) * LED_POWER;
      }
    },
    stillMs: () => switchedAt + SIDE_PULSE_LIT_MS[light] - START_MS[light],
    choose(next) {
      touring = false;
      show(next);
    },
  };
}
