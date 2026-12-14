import {
  AGENT_KEY_COUNT,
  STATUS_COLORS,
  advance as advanceDemo,
  createDemo,
  nextMove,
  press as pressKey,
  type ActionKey,
} from "./codexMicroDemo";
import {
  BODY,
  BODY_INVERSE,
  CAP,
  INDICATORS,
  KEYS,
  KNOB,
  SIZE,
  STICK,
  SURFACE,
  THICKNESS,
  UP,
  buildMesh,
  drawAtlas,
} from "./codexMicroShape";
import {
  compose,
  linearColor,
  rotationX,
  rotationY,
  transformDirection,
  transformPoint,
  translation,
  type Mat4,
  type Vec3,
} from "./math";
import type { DeviceModel } from "./stage";

const KEY_LIGHT_REACH = 0.46;
const UNDERGLOW_REACH = 1.1;
const UNDERGLOW_PER_SIDE = 4;
const KEY_POWER = 1.5;
const IDLE_LEVEL = 0.2;
const UNDERGLOW_POWER = 0.42;
// A whole frame lit in one color is far brighter than the chase, so it runs lower.
const HIGHLIGHT_LEVEL = 0.2;
const VOICE_COLOR = 0x2e8b57;
// The keyboard's firmware owns the breath and chase curves and publishes no periods. These are by eye.
const BREATH_MS = 2600;
const VOICE_BREATH_MS = 4200;
const SNAKE_MS = 2400;
const HIGHLIGHT_MS = 4000;
const COLOR_RATE = 0.012;
const PILOT_GAP_MS = 2400;
const HANDS_OFF_MS = 9000;
const TAP_MS = 150;
const KNOB_DETENT = Math.PI / 4;

/** A key by its place in `KEYS`, or one of the two controls that are not keys. */
type Control = number | "knob" | "stick";

const onBodyPoint = (x: number, y: number, z: number, reach: number) =>
  [...transformPoint(BODY, [x, y, z]), reach] as const;

/** The transform that applies `local`, written in body coordinates, to a finished part. */
const inBody = (local: Mat4) => compose(BODY, local, BODY_INVERSE);

const about = (x: number, y: number, z: number, rotation: Mat4) =>
  inBody(compose(translation(x, y, z), rotation, translation(-x, -y, -z)));

function rayOnPlane(origin: Vec3, direction: Vec3, y: number): readonly [number, number] | null {
  if (Math.abs(direction[1]) < 1e-6) return null;
  const t = (y - origin[1]) / direction[1];
  return t > 0 ? [origin[0] + direction[0] * t, origin[2] + direction[2] * t] : null;
}

/**
 * Work Louder's Codex Micro, lit the way Supaterm lights it. A stand-in user works six threads
 * from the keyboard until a visitor presses a key, and takes over again once they stop.
 */
export function createCodexMicroModel(
  icons: Readonly<Record<ActionKey, string>>,
): DeviceModel<Control> {
  const { mesh, parts } = buildMesh();
  const keyLights = KEYS.slice(0, AGENT_KEY_COUNT).map((key) =>
    onBodyPoint(key.x, 0.2, key.z, KEY_LIGHT_REACH),
  );
  const indicatorLight = onBodyPoint(INDICATORS[0]![0], 0, INDICATORS[0]![1], 0.07);
  const edge = Array.from(
    { length: UNDERGLOW_PER_SIDE },
    (_, i) => 0.7 + (i * (SIZE - 1.4)) / (UNDERGLOW_PER_SIDE - 1),
  );
  const inset = 0.22;
  // Clockwise from the rear left corner, the way the light chases round the case.
  const ring = [
    ...edge.map((t) => [t, inset] as const),
    ...edge.map((t) => [SIZE - inset, t] as const),
    ...edge.map((t) => [SIZE - t, SIZE - inset] as const),
    ...edge.map((t) => [inset, SIZE - t] as const),
  ];
  const underglow = ring.map(([x, z]) => onBodyPoint(x, -THICKNESS / 2, z, UNDERGLOW_REACH));
  const lights = [...keyLights, indicatorLight, ...underglow];
  const indicator = keyLights.length;
  const firstUnderglow = indicator + 1;

  const shown = new Float32Array(lights.length * 3);
  const wanted = new Float32Array(lights.length * 3);
  // Doubles, so a key that eases to its target lands on it exactly and stops moving.
  const depth = new Float64Array(KEYS.length);
  const tappedUntil = new Float64Array(KEYS.length);
  let demo = createDemo(0);
  let now = 0;
  let pilotAt = PILOT_GAP_MS;
  let held: Control | null = null;
  let knobAngle = 0;
  let knobTarget = 0;
  let stickTilt = 0;

  const want = (light: number, color: Vec3, level: number) => {
    for (let channel = 0; channel < 3; channel++) {
      wanted[light * 3 + channel] = color[channel]! * level;
    }
  };

  /** Fills `wanted` with what the lights head for now. A still picture holds each swell at its top. */
  const aim = (still: boolean) => {
    const selected = demo.threads[demo.selected]!;
    const sinceSelected = now - demo.selectedAt;
    const breath = still ? 1 : 0.5 + 0.5 * Math.cos((sinceSelected / BREATH_MS) * Math.PI * 2);
    demo.threads.forEach((thread, index) => {
      const level = thread.status === "idle" ? IDLE_LEVEL : 1;
      const pulse = index === demo.selected ? 0.28 + 0.72 * breath : 1;
      want(index, linearColor(STATUS_COLORS[thread.status]), KEY_POWER * level * pulse);
    });
    want(indicator, [1, 1, 1], 0.9);

    const swell = still
      ? 1
      : 0.5 - 0.5 * Math.cos(((now - demo.voiceAt) / VOICE_BREATH_MS) * Math.PI * 2);
    const chase = still ? 0 : now / SNAKE_MS;
    underglow.forEach((_, i) => {
      const light = firstUnderglow + i;
      if (demo.voice === "recording") {
        want(light, linearColor(VOICE_COLOR), UNDERGLOW_POWER * (0.25 + 0.75 * swell) * 2);
      } else if (demo.voice === "transcribing") {
        want(light, linearColor(VOICE_COLOR), UNDERGLOW_POWER * 2);
      } else if (selected.status === "working") {
        const behind = (((chase - i / underglow.length) % 1) + 1) % 1;
        want(light, linearColor(STATUS_COLORS.working), UNDERGLOW_POWER * 1.5 * (1 - behind) ** 3);
      } else if (sinceSelected < HIGHLIGHT_MS) {
        const level = selected.status === "idle" ? IDLE_LEVEL : HIGHLIGHT_LEVEL;
        want(light, linearColor(STATUS_COLORS[selected.status]), UNDERGLOW_POWER * level);
      } else {
        want(light, [0, 0, 0], 0);
      }
    });
  };

  aim(false);
  shown.set(wanted);

  return {
    scene: {
      mesh,
      surfaceGlsl: SURFACE,
      atlas: drawAtlas(icons),
      bounds: { centre: [0, 0.8, 0], radius: 4.7 },
      keyLight: [-0.46, 0.8, 0.39],
      lights,
      lightSplit: firstUnderglow,
      spill: { reach: 0.9, strength: 0.16 },
      bloom: 0.8,
      exposure: 0.62,
      floorShadow: 0.4,
    },
    camera: {
      target: [0.05, 0.95, 0.1],
      radius: 3.75,
      yaw: 0.36,
      pitch: 0.86,
      fovY: 0.42,
      swing: { yaw: 0.26, pitch: 0.1 },
    },
    advance(dt) {
      now += dt * 1000;
      demo = advanceDemo(demo, now);
      if (now >= pilotAt) {
        const move = nextMove(demo, now);
        if (move !== null) {
          demo = pressKey(demo, move, now);
          tappedUntil[KEYS.findIndex((key) => key.key === move)] = now + TAP_MS;
          pilotAt = now + PILOT_GAP_MS;
        }
      }
      aim(false);
      const blend = 1 - Math.exp(-dt * 1000 * COLOR_RATE);
      for (let i = 0; i < shown.length; i++) shown[i]! += (wanted[i]! - shown[i]!) * blend;

      let moving = false;
      const ease = (value: number, target: number, rate: number) => {
        if (value === target) return target;
        moving = true;
        const next = value + (target - value) * (1 - Math.exp(-dt * rate));
        return Math.abs(target - next) < 0.0005 ? target : next;
      };
      for (let index = 0; index < KEYS.length; index++) {
        const down = held === index || tappedUntil[index]! > now;
        depth[index] = ease(depth[index]!, down ? CAP.travel : 0, down ? 46 : 26);
      }
      knobAngle = ease(knobAngle, knobTarget, 14);
      stickTilt = ease(stickTilt, held === "stick" ? 0.2 : 0, 20);
      return moving;
    },
    pose(out, transforms) {
      out.set(shown);
      for (const [index, part] of parts.keys.entries()) {
        const sunk = depth[index]!;
        transforms[part] =
          sunk === 0 ? null : translation(-UP[0] * sunk, -UP[1] * sunk, -UP[2] * sunk);
      }
      transforms[parts.knob] =
        knobAngle === 0 ? null : about(KNOB.x, 0, KNOB.z, rotationY(-knobAngle));
      transforms[parts.stick] =
        stickTilt === 0 ? null : about(STICK.x, STICK.pivot, STICK.z, rotationX(stickTilt));
    },
    stillPose(out, transforms) {
      aim(true);
      out.set(wanted);
      for (const part of parts.keys) transforms[part] = null;
      transforms[parts.knob] =
        knobTarget === 0 ? null : about(KNOB.x, 0, KNOB.z, rotationY(-knobTarget));
      transforms[parts.stick] = null;
    },
    controls: {
      at(origin, direction) {
        const o = transformPoint(BODY_INVERSE, origin);
        const d = transformDirection(BODY_INVERSE, direction);
        const within = (y: number, x: number, z: number, radius: number) => {
          const point = rayOnPlane(o, d, y);
          return point !== null && Math.hypot(point[0] - x, point[1] - z) <= radius;
        };
        if ([KNOB.top, KNOB.step, 0.4].some((y) => within(y, KNOB.x, KNOB.z, KNOB.radius))) {
          return "knob";
        }
        if ([STICK.top, 0.42].some((y) => within(y, STICK.x, STICK.z, STICK.radius))) {
          return "stick";
        }
        const top = rayOnPlane(o, d, CAP.top - 0.03);
        if (top === null) return null;
        const index = KEYS.findIndex(
          (key) =>
            Math.abs(top[0] - key.x) <= key.width / 2 && Math.abs(top[1] - key.z) <= CAP.size / 2,
        );
        return index < 0 ? null : index;
      },
      press(target) {
        held = target;
        // The stand-in keeps its hands off for as long as the visitor's are on.
        pilotAt = Number.POSITIVE_INFINITY;
        return (activate) => {
          if (activate && target === "knob") knobTarget += KNOB_DETENT;
          else if (activate && typeof target === "number") {
            demo = pressKey(demo, KEYS[target]!.key, now);
          }
          held = null;
          pilotAt = now + HANDS_OFF_MS;
        };
      },
    },
  };
}
