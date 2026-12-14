import mapsUrl from "../../assets/models/macbook-pro-14-maps.webp?url";
import meshUrl from "../../assets/models/macbook-pro-14.bin?url";
import { fetchBakedMesh, type BakedHeader, type BakedMaterial } from "./bakedMesh";
import { basis, linearChannel, translation } from "./math";
import { MeshBuilder, fillet, mergeMeshes, polygon, roundedRect, type Material } from "./mesh";
import {
  SIDE_PULSE_LED_COUNT,
  SIDE_PULSE_LIT_MS,
  sidePulseFrame,
  type SidePulseLight,
} from "./sidePulseEffects";
import type { DeviceModel } from "./stage";

// Millimetres, as the baked laptop is. x runs along its right side toward the hinge, y is up from
// the desk, and z points out of the side wall, which stands at z = 0 with the SD card slot at x = 0.
// The laptop is Apple's own model of the MacBook Pro: see assets/models/sources.json.
const CAP = { gap: 0.2, proud: 1.3 } as const;
const LED = { first: 0.163, last: 0.837, depth: 0.3, reach: 1.5 } as const;

const LAPTOP_KIND = 0;
const GRILLE_KIND = 1;
const CAP_KIND = 2;
const KINDS: Readonly<Record<BakedMaterial["role"], number>> = {
  solid: LAPTOP_KIND,
  screen: LAPTOP_KIND,
  grille: GRILLE_KIND,
};

const FROSTED: Material = { color: 0x8b9096, roughness: 0.72, translucency: 1, kind: CAP_KIND };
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
const LED_POWER = 1.7;
const TOUR: ReadonlyArray<SidePulseLight> = ["working", "attention", "done", "idle"];
const TOUR_STOP_MS = 7000;

const surfaceGlsl = (header: BakedHeader) => `
void surface(int kind, vec3 p, inout Surface s) {
  if (uFloor) {
    s.occlusion = smoothstep(-3.0, 15.0, p.z);
  } else if (kind == ${LAPTOP_KIND}) {
    if (vUv.x >= 0.0) s.occlusion = texture(uAtlas, vUv).r;
  } else if (kind == ${GRILLE_KIND}) {
    vec2 cell = vUv * ${(header.grilleCells ?? 1).toFixed(3)};
    float pixel = max(fwidth(cell.x), fwidth(cell.y));
    float hole = 1.0 - smoothstep(0.2 - pixel * 0.7, 0.2 + pixel * 0.7, length(fract(cell) - 0.5));
    // Past the point where a hole is narrower than a pixel, the grille is drawn as its average tone.
    s.alpha *= mix(0.126, hole, clamp(1.7 - pixel * 1.3, 0.0, 1.0));
  } else if (kind == ${CAP_KIND}) {
    // The cap is printed in layers that run its length, and they streak the light as it leaves.
    float layers = sin(p.y * 26.0 + p.z * 19.0) * (0.75 + 0.25 * sin(p.x * 2.3 + p.y * 7.0));
    s.albedo *= 0.94 + 0.07 * layers;
    s.translucency *= 0.82 + 0.18 * layers;
  }
}`;

function buildFurniture(slot: BakedHeader["slot"]) {
  const builder = new MeshBuilder();
  const length = slot.length - 2 * CAP.gap;
  const height = slot.height - CAP.gap;
  builder.part();
  builder.transform = translation(0, slot.y, 0);
  builder.sweep(
    roundedRect(0, 0, length, height, height / 2, 10),
    [{ h: -1.5 }, ...fillet(CAP.proud, 0.75)],
    FROSTED,
    { top: { depth: -0.14 } },
  );

  builder.part("floor");
  builder.transform = basis([1, 0, 0], [0, 0, 1], [0, 1, 0]);
  builder.sweep(
    polygon([
      [-260, -40],
      [260, -40],
      [260, 260],
      [-260, 260],
    ]),
    [{ h: 0 }],
    DESK,
    { top: {} },
  );
  return { mesh: builder.build(), capLength: length };
}

export interface SidePulseModel extends DeviceModel {
  /** Shows `light` and stops the tour of the lights. */
  choose(light: SidePulseLight): void;
}

/**
 * Fetches the laptop and builds the scene. It tours the lights in `TOUR` order from `initial`,
 * telling `onChange` about each, until one is chosen.
 */
export async function loadSidePulseModel(
  initial: SidePulseLight,
  onChange: (light: SidePulseLight) => void,
): Promise<SidePulseModel> {
  const maps = new Image();
  maps.src = mapsUrl;
  const [laptop] = await Promise.all([
    fetchBakedMesh(meshUrl, (material) => KINDS[material.role]),
    maps.decode(),
  ]);
  const { slot } = laptop.header;
  const furniture = buildFurniture(slot);
  const ledStep = ((LED.last - LED.first) * furniture.capLength) / (SIDE_PULSE_LED_COUNT - 1);
  const lights = Array.from(
    { length: SIDE_PULSE_LED_COUNT },
    (_, led) =>
      [
        (LED.first - 0.5) * furniture.capLength + led * ledStep,
        slot.y,
        LED.depth,
        LED.reach,
      ] as const,
  );
  const current = new Uint8Array(SIDE_PULSE_LED_COUNT * 3);
  const fading = new Uint8Array(SIDE_PULSE_LED_COUNT * 3);
  let light = initial;
  let previous: SidePulseLight | null = null;
  let switchedAt = 0;
  let previousSwitchedAt = 0;
  let now = 0;
  let touring = true;

  const write = (out: Float32Array, fade: number) => {
    for (let i = 0; i < current.length; i++) {
      const leaving = fade > 0 ? linearChannel(fading[i]! / 255) * fade : 0;
      out[i] = (linearChannel(current[i]! / 255) + leaving) * LED_POWER;
    }
  };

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
      mesh: mergeMeshes([laptop.mesh, furniture.mesh]),
      surfaceGlsl: surfaceGlsl(laptop.header),
      atlas: maps,
      atlasIsData: true,
      bounds: { centre: [30, 30, -45], radius: 150 },
      keyLight: [-0.36, 0.74, 0.57],
      lights,
      ledPoint: { radius: 0.5, strength: 2.6 },
      spill: { reach: 1.1, strength: 0.55 },
      bloom: 1.15,
      exposure: 1,
      floorShadow: 0.55,
    },
    // The bake keeps only what this camera can see across its swing. Check a change to either
    // against the `keep` region in assets/models/sources.json.
    camera: {
      target: [3.5, 9, -2],
      radius: 28,
      yaw: -0.62,
      pitch: 0.5,
      fovY: 0.4,
      swing: { yaw: 0.16, pitch: 0.06 },
    },
    advance(dt) {
      now += dt * 1000;
      if (touring && now - switchedAt >= TOUR_STOP_MS) {
        show(TOUR[(TOUR.indexOf(light) + 1) % TOUR.length]!);
      }
      return false;
    },
    pose(out) {
      sidePulseFrame(light, now - switchedAt + START_MS[light], current);
      const fade = previous === null ? 0 : Math.max(0, 1 - (now - switchedAt) / FADE_OUT_MS);
      if (previous !== null && fade > 0) {
        sidePulseFrame(previous, now - previousSwitchedAt + START_MS[previous], fading);
      }
      write(out, fade);
    },
    stillPose(out) {
      sidePulseFrame(light, SIDE_PULSE_LIT_MS[light], current);
      write(out, 0);
    },
    choose(next) {
      touring = false;
      show(next);
    },
  };
}
