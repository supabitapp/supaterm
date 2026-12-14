import {
  AGENT_KEY_COUNT,
  STATUS_COLORS,
  advance,
  createDemo,
  nextMove,
  press,
  type ActionKey,
  type DemoKey,
} from "./codexMicroDemo";
import {
  basis,
  compose,
  invertRigid,
  linearColor,
  multiply,
  rotationX,
  rotationY,
  transformDirection,
  transformPoint,
  translation,
  type Mat4,
  type Vec3,
} from "./math";
import {
  MeshBuilder,
  circle,
  fillet,
  filletUnder,
  polygon,
  roundedRect,
  type Material,
  type OutlinePoint,
  type Ring,
} from "./mesh";
import { FLOOR_KIND, FLOOR_PART } from "./renderer";
import type { DeviceModel } from "./stage";

// One unit is a key pitch. Body coordinates start at the case's rear left corner on its top
// face: x runs right, z toward the user, y up out of the case.
const SIZE = 5.6;
const HALF = SIZE / 2;
const THICKNESS = 0.47;
const EDGE = 0.06;
const TILT = Math.asin(0.76 / SIZE);
const CENTRE_HEIGHT = 1.18;
const RECESS = { from: 0.43, size: 4.74, depth: 0.05, radius: 0.12 } as const;
const CAP = { size: 0.93, radius: 0.17, bottom: 0.3, top: 0.55, travel: 0.085 } as const;
const KNOB = { x: 1.3, z: 1.3, radius: 0.45, step: 0.7, top: 1 } as const;
const STICK = { x: 4.3, z: 1.3, radius: 0.36, top: 0.56, pivot: 0.28 } as const;
const BASE = { flange: 2.5, column: 2.1, lip: 0.13, sweep: 0.28 } as const;

const FRAME_KIND = 2;

const FROST: Material = { color: 0xb4b8bd, roughness: 0.62, translucency: 1, kind: FRAME_KIND };
const BOARD: Material = { color: 0xe4e7e8, roughness: 0.74 };
const AGENT_CAP: Material = { color: 0x80858b, roughness: 0.5, translucency: 1 };
const ACTION_CAP: Material = { color: 0xecedeb, roughness: 0.56 };
const HOUSING: Material = { color: 0x1a1a1a, roughness: 0.5 };
const KNOB_CAP: Material = { color: 0xe9eae8, roughness: 0.5 };
const RUBBER: Material = { color: 0x262626, roughness: 0.82 };
const STEEL: Material = { color: 0xb5b7ba, roughness: 0.5, metalness: 0.7 };
const ALUMINIUM: Material = { color: 0xc9cccd, roughness: 0.44, metalness: 0.88 };
const INDICATOR: Material = { color: 0xf2f2f0, roughness: 0.5, translucency: 1 };
const DESK: Material = { color: 0, roughness: 1 };

interface KeySpec {
  readonly key: DemoKey;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  /** The decal on the cap, a tile in the atlas. */
  readonly tile: Tile;
}

type Tile = readonly [x: number, y: number, width: number, height: number];

const ATLAS = 1024;
const BOARD_PX = 768;
const TILE = 128;
const tile = (column: number, row: number, columns = 1): Tile => [
  BOARD_PX + column * TILE,
  row * TILE,
  columns * TILE,
  TILE,
];
const STEM_TILE = tile(1, 2);
const GROOVE_TILE = tile(0, 3);
const ACTION_TILES: Readonly<Record<ActionKey, Tile>> = {
  fast: tile(0, 0),
  approve: tile(1, 0),
  decline: tile(0, 1),
  fork: tile(1, 1),
  send: tile(0, 2),
  mic: tile(0, 4, 2),
};

const agentKey = (agent: number, x: number, z: number): KeySpec => ({
  key: agent,
  x,
  z,
  width: CAP.size,
  tile: STEM_TILE,
});
const actionKey = (action: ActionKey, x: number, z: number, width: number = CAP.size): KeySpec => ({
  key: action,
  x,
  z,
  width,
  tile: ACTION_TILES[action],
});

const KEYS: ReadonlyArray<KeySpec> = [
  agentKey(0, 2.3, 1.3),
  agentKey(1, 3.3, 1.3),
  agentKey(2, 1.3, 2.3),
  agentKey(3, 2.3, 2.3),
  agentKey(4, 3.3, 2.3),
  agentKey(5, 4.3, 2.3),
  actionKey("fast", 1.3, 3.3),
  actionKey("approve", 2.3, 3.3),
  actionKey("decline", 3.3, 3.3),
  actionKey("fork", 4.3, 3.3),
  actionKey("mic", 2.8, 4.3, 1.93),
  actionKey("send", 4.3, 4.3),
];
const SWITCHES: ReadonlyArray<readonly [number, number]> = [
  ...KEYS.flatMap((key) => (key.width === CAP.size ? [[key.x, key.z] as const] : [])),
  [2.3, 4.3],
  [3.3, 4.3],
];
const SCREWS = [0.74, 4.86].flatMap((x) => [0.74, 4.86].map((z) => [x, z] as const));
const TOUCH = { x: 1.3, z: 4.35 } as const;
const INDICATORS = [4.17, 4.35, 4.53].map((z) => [0.77, z] as const);

const BODY = compose(
  translation(0, CENTRE_HEIGHT, 0),
  rotationX(TILT),
  translation(-HALF, 0, -HALF),
);
const BODY_INVERSE = invertRigid(BODY);
const PLAN = basis([1, 0, 0], [0, 0, 1], [0, 1, 0]);
const UP = transformDirection(BODY, [0, 1, 0]);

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

const SURFACE = `
void surface(int kind, vec3 p, inout Surface s) {
  decal(s);
  if (kind == ${FLOOR_KIND}) s.alpha = 1.0 - smoothstep(3.4, 7.4, length(p.xz));
  // The frame carries the underglow. Every other frosted part glows with the key lights.
  else if (kind == ${FRAME_KIND}) s.glow = vec2(0.0, 1.0);
  else s.glow = vec2(1.0, 0.0);
}`;

const inward = (outline: ReadonlyArray<OutlinePoint>) =>
  outline.map((point) => ({ ...point, nx: -point.nx, ny: -point.ny }));

/** Half a disc: the arc that starts at `angle`, closed by a flat face across its ends. */
function halfDisc(cx: number, cy: number, radius: number, angle: number, steps = 24) {
  const points: OutlinePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = angle + (i / steps) * Math.PI;
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    points.push({ x: cx + radius * nx, y: cy + radius * ny, nx, ny });
  }
  const face = { nx: Math.sin(angle), ny: -Math.cos(angle) };
  return [
    ...points,
    { x: points.at(-1)!.x, y: points.at(-1)!.y, ...face },
    { x: points[0]!.x, y: points[0]!.y, ...face },
  ];
}

function chamferedSquare(cx: number, cy: number, size: number, chamfer: number) {
  const h = size / 2;
  const c = h - chamfer;
  return polygon(
    [
      [h, c],
      [c, h],
      [-c, h],
      [-h, c],
      [-h, -c],
      [-c, -h],
      [c, -h],
      [h, -c],
    ].map(([x, y]) => [cx + x!, cy + y!] as const),
  );
}

function drawAtlas(icons: Readonly<Record<ActionKey, string>>): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS;
  canvas.height = ATLAS;
  const ctx = canvas.getContext("2d")!;
  const unit = BOARD_PX / RECESS.size;
  const at = (v: number) => (v - RECESS.from) * unit;
  const ink = "#171717";

  // The board: the shade around everything that stands on it, then its print.
  ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
  ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
  ctx.shadowBlur = 0.11 * unit;
  for (const [x, z] of SWITCHES) {
    ctx.fillRect(at(x - 0.37), at(z - 0.37), 0.74 * unit, 0.74 * unit);
  }
  ctx.fillRect(at(STICK.x - 0.47), at(STICK.z - 0.47), 0.94 * unit, 0.94 * unit);
  ctx.beginPath();
  ctx.arc(at(KNOB.x), at(KNOB.z), KNOB.radius * unit, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = "transparent";

  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.022 * unit;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(at(2.8), at(0.8));
  ctx.lineTo(at(2.8), at(0.6));
  ctx.moveTo(at(2.72), at(0.68));
  ctx.lineTo(at(2.8), at(0.6));
  ctx.lineTo(at(2.88), at(0.68));
  ctx.stroke();

  ctx.strokeStyle = "rgba(96, 102, 108, 0.55)";
  ctx.lineWidth = 0.014 * unit;
  ctx.beginPath();
  ctx.arc(at(TOUCH.x), at(TOUCH.z), 0.34 * unit, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#1c1d1f";
  ctx.beginPath();
  ctx.arc(at(TOUCH.x), at(TOUCH.z), 0.2 * unit, 0, Math.PI * 2);
  ctx.fill();

  // Icons are 24 units square. A cap's decal covers its top inside the rounded edge.
  const iconScale = (TILE * 0.46) / 24;
  ctx.fillStyle = ink;
  for (const [action, [x, y, width]] of Object.entries(ACTION_TILES) as Array<[ActionKey, Tile]>) {
    ctx.save();
    ctx.translate(x + width / 2 - 12 * iconScale, y + TILE / 2 - 12 * iconScale);
    ctx.scale(iconScale, iconScale);
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- This is a canvas fill, not Array.fill.
    ctx.fill(new Path2D(icons[action]));
    ctx.restore();
  }

  // The switch stem that shows through a frosted cap.
  const [sx, sy] = STEM_TILE;
  const stem = ctx.createRadialGradient(sx + 64, sy + 64, 0, sx + 64, sy + 64, 30);
  stem.addColorStop(0, "rgba(92, 96, 176, 0.82)");
  stem.addColorStop(0.72, "rgba(92, 96, 176, 0.72)");
  stem.addColorStop(1, "rgba(92, 96, 176, 0)");
  ctx.fillStyle = stem;
  ctx.fillRect(sx, sy, TILE, TILE);
  ctx.strokeStyle = "rgba(64, 68, 140, 0.7)";
  ctx.lineWidth = 7;
  ctx.shadowColor = "rgba(64, 68, 140, 0.8)";
  ctx.shadowBlur = 3;
  ctx.beginPath();
  ctx.moveTo(sx + 64, sy + 50);
  ctx.lineTo(sx + 64, sy + 78);
  ctx.moveTo(sx + 50, sy + 64);
  ctx.lineTo(sx + 78, sy + 64);
  ctx.stroke();
  ctx.shadowColor = "transparent";

  const [gx, gy] = GROOVE_TILE;
  ctx.strokeStyle = "rgba(8, 8, 8, 0.85)";
  ctx.lineWidth = 6;
  for (const turn of [0, 1, 2, 3]) {
    const angle = Math.PI / 4 + (turn * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(gx + 64 + Math.cos(angle) * 18, gy + 64 + Math.sin(angle) * 18);
    ctx.lineTo(gx + 64 + Math.cos(angle) * 40, gy + 64 + Math.sin(angle) * 40);
    ctx.stroke();
  }
  return canvas;
}

const uvOf = ([x, y, width, height]: Tile) =>
  [x / ATLAS, y / ATLAS, (x + width) / ATLAS, (y + height) / ATLAS] as const;

function buildMesh() {
  const builder = new MeshBuilder();
  const onBody = multiply(BODY, PLAN);
  const recess = roundedRect(HALF, HALF, RECESS.size, RECESS.size, RECESS.radius, 10);
  // Where the case's underside sits above the desk, so the base can rise to meet it.
  const underside = (_x: number, z: number) => {
    const along = (z + THICKNESS * Math.sin(TILT)) / Math.cos(TILT);
    return CENTRE_HEIGHT - THICKNESS * Math.cos(TILT) - along * Math.sin(TILT) + 0.01;
  };

  builder.part("body");
  builder.transform = PLAN;
  builder.sweep(
    circle(0, 0, BASE.flange, 72),
    [...filletUnder(0, 0.03), ...fillet(BASE.lip, 0.035)],
    ALUMINIUM,
    { top: {} },
  );
  const sweepUp: Ring[] = Array.from({ length: 9 }, (_, i) => {
    const angle = (i / 8) * (Math.PI / 2);
    return {
      h: BASE.lip + BASE.sweep * (1 - Math.cos(angle)),
      inset: -BASE.sweep * (1 - Math.sin(angle)),
      tilt: Math.PI / 2 - angle,
    };
  });
  builder.sweep(circle(0, 0, BASE.column, 72), [...sweepUp, { h: underside }], ALUMINIUM);

  builder.transform = onBody;
  builder.sweep(
    roundedRect(HALF, HALF, SIZE, SIZE, 0.55, 10),
    [...filletUnder(-THICKNESS, EDGE), ...fillet(0, EDGE)],
    FROST,
    { bottom: true },
  );
  builder.band(
    roundedRect(HALF, HALF, SIZE - 2 * EDGE, SIZE - 2 * EDGE, 0.55 - EDGE, 10),
    recess,
    0,
    FROST,
  );
  builder.sweep(inward(recess), [{ h: -RECESS.depth }, { h: 0 }], FROST);
  builder.sweep(recess, [{ h: -RECESS.depth }], BOARD, {
    top: { uv: [0, 0, BOARD_PX / ATLAS, BOARD_PX / ATLAS] },
  });
  for (const [x, z] of SCREWS) {
    builder.sweep(circle(x, z, 0.125, 20), [{ h: -RECESS.depth }, ...fillet(0.02, 0.02)], HOUSING, {
      top: {},
    });
  }
  for (const [x, z] of SWITCHES) {
    builder.sweep(
      roundedRect(x, z, 0.74, 0.74, 0.06, 3),
      [{ h: -RECESS.depth }, { h: CAP.bottom - 0.02 }],
      HOUSING,
      { top: {} },
    );
  }
  for (const [x, z] of INDICATORS) {
    builder.sweep(
      roundedRect(x, z, 0.09, 0.05, 0.012, 2),
      [{ h: -RECESS.depth }, { h: -RECESS.depth + 0.03 }],
      INDICATOR,
      { top: {} },
    );
  }
  builder.sweep(
    chamferedSquare(STICK.x, STICK.z, 0.94, 0.16),
    [{ h: -RECESS.depth }, { h: STICK.pivot }],
    STEEL,
    { top: {} },
  );

  const parts = { keys: [] as number[], knob: 0, stick: 0 };
  for (const [index, key] of KEYS.entries()) {
    parts.keys.push(builder.part(`key${index}`));
    builder.sweep(
      roundedRect(key.x, key.z, key.width, CAP.size, CAP.radius, 6, 6),
      [{ h: CAP.bottom, tilt: 0.12 }, ...fillet(CAP.top, 0.075, 0.03)],
      typeof key.key === "number" ? AGENT_CAP : ACTION_CAP,
      { top: { depth: 0.07, extent: 0.92, uv: uvOf(key.tile) }, bottom: true },
    );
  }

  parts.knob = builder.part("knob");
  builder.sweep(
    circle(KNOB.x, KNOB.z, KNOB.radius, 44),
    [{ h: 0.03 }, ...fillet(KNOB.step, 0.03)],
    KNOB_CAP,
    { top: {} },
  );
  builder.sweep(
    halfDisc(KNOB.x, KNOB.z, KNOB.radius, (3 * Math.PI) / 4),
    [{ h: KNOB.step }, { h: KNOB.top }],
    KNOB_CAP,
    { top: {} },
  );

  parts.stick = builder.part("stick");
  builder.sweep(circle(STICK.x, STICK.z, 0.17, 20), [{ h: STICK.pivot }, { h: 0.4 }], RUBBER);
  builder.sweep(
    circle(STICK.x, STICK.z, STICK.radius, 40),
    [...filletUnder(0.38, 0.05), ...fillet(STICK.top, 0.07)],
    RUBBER,
    { top: { depth: 0.025, extent: 0.8, uv: uvOf(GROOVE_TILE) }, bottom: true },
  );

  builder.part(FLOOR_PART);
  builder.transform = PLAN;
  builder.sweep(circle(0, 0, 8, 48), [{ h: 0 }], DESK, { top: {} });
  return { mesh: builder.build(), parts };
}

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
export function createCodexMicroModel(icons: Readonly<Record<ActionKey, string>>): DeviceModel {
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
  const depth = new Float32Array(KEYS.length);
  const tappedUntil = new Float64Array(KEYS.length);
  let demo = createDemo(0);
  let now = 0;
  let pilotAt = PILOT_GAP_MS;
  let held: number | "knob" | "stick" | null = null;
  let knobAngle = 0;
  let knobTarget = 0;
  let stickTilt = 0;

  const want = (light: number, color: Vec3, level: number) => {
    for (let channel = 0; channel < 3; channel++)
      wanted[light * 3 + channel] = color[channel]! * level;
  };

  const act = (index: number, timeMs: number) => {
    demo = press(demo, KEYS[index]!.key, timeMs);
  };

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
    lights(timeMs, out) {
      const dt = timeMs - now;
      now = timeMs;
      demo = advance(demo, timeMs);
      if (timeMs >= pilotAt) {
        const move = nextMove(demo, timeMs);
        if (move !== null) {
          const index = KEYS.findIndex((key) => key.key === move);
          act(index, timeMs);
          tappedUntil[index] = timeMs + TAP_MS;
          pilotAt = timeMs + PILOT_GAP_MS;
        }
      }

      const selected = demo.threads[demo.selected]!;
      const breath = 0.5 + 0.5 * Math.cos(((timeMs - demo.selectedAt) / BREATH_MS) * Math.PI * 2);
      demo.threads.forEach((thread, index) => {
        const level = thread.status === "idle" ? IDLE_LEVEL : 1;
        const pulse = index === demo.selected ? 0.28 + 0.72 * breath : 1;
        want(index, linearColor(STATUS_COLORS[thread.status]), KEY_POWER * level * pulse);
      });
      want(indicator, [1, 1, 1], 0.9);

      const sinceVoice = timeMs - demo.voiceAt;
      const sinceSelected = timeMs - demo.selectedAt;
      underglow.forEach((_, i) => {
        const light = firstUnderglow + i;
        if (demo.voice === "recording") {
          const swell = 0.5 - 0.5 * Math.cos((sinceVoice / VOICE_BREATH_MS) * Math.PI * 2);
          want(light, linearColor(VOICE_COLOR), UNDERGLOW_POWER * (0.25 + 0.75 * swell) * 2);
        } else if (demo.voice === "transcribing") {
          want(light, linearColor(VOICE_COLOR), UNDERGLOW_POWER * 2);
        } else if (selected.status === "working") {
          const behind = (((timeMs / SNAKE_MS - i / underglow.length) % 1) + 1) % 1;
          want(
            light,
            linearColor(STATUS_COLORS.working),
            UNDERGLOW_POWER * 1.5 * (1 - behind) ** 3,
          );
        } else if (sinceSelected < HIGHLIGHT_MS) {
          const level = selected.status === "idle" ? IDLE_LEVEL : HIGHLIGHT_LEVEL;
          want(light, linearColor(STATUS_COLORS[selected.status]), UNDERGLOW_POWER * level);
        } else {
          want(light, [0, 0, 0], 0);
        }
      });

      // A clock that is not running means a still picture, which shows the lights where they settle.
      const blend = dt > 0 ? 1 - Math.exp(-dt * COLOR_RATE) : 1;
      for (let i = 0; i < shown.length; i++) shown[i]! += (wanted[i]! - shown[i]!) * blend;
      out.set(shown);
    },
    animate(dt, transforms) {
      let moving = false;
      const ease = (value: number, target: number, rate: number) => {
        if (value === target) return target;
        moving = true;
        const next = value + (target - value) * (1 - Math.exp(-dt * rate));
        return Math.abs(target - next) < 0.0005 ? target : next;
      };
      for (const [index, part] of parts.keys.entries()) {
        const down = held === index || tappedUntil[index]! > now;
        depth[index] = ease(depth[index]!, down ? CAP.travel : 0, down ? 46 : 26);
        transforms[part] =
          depth[index] === 0
            ? null
            : translation(-UP[0] * depth[index]!, -UP[1] * depth[index]!, -UP[2] * depth[index]!);
      }
      knobAngle = ease(knobAngle, knobTarget, 14);
      stickTilt = ease(stickTilt, held === "stick" ? 0.2 : 0, 20);
      transforms[parts.knob] =
        knobAngle === 0 ? null : about(KNOB.x, 0, KNOB.z, rotationY(-knobAngle));
      transforms[parts.stick] =
        stickTilt === 0 ? null : about(STICK.x, STICK.pivot, STICK.z, rotationX(stickTilt));
      return moving;
    },
    hit(origin, direction) {
      const o = transformPoint(BODY_INVERSE, origin);
      const d = transformDirection(BODY_INVERSE, direction);
      const within = (y: number, x: number, z: number, radius: number) => {
        const point = rayOnPlane(o, d, y);
        return point !== null && Math.hypot(point[0] - x, point[1] - z) <= radius;
      };
      if ([KNOB.top, KNOB.step, 0.4].some((y) => within(y, KNOB.x, KNOB.z, KNOB.radius)))
        return "knob";
      if ([STICK.top, 0.42].some((y) => within(y, STICK.x, STICK.z, STICK.radius))) return "stick";
      const top = rayOnPlane(o, d, CAP.top - 0.03);
      if (top === null) return null;
      const index = KEYS.findIndex(
        (key) =>
          Math.abs(top[0] - key.x) <= key.width / 2 && Math.abs(top[1] - key.z) <= CAP.size / 2,
      );
      return index < 0 ? null : String(index);
    },
    press(target) {
      held = target === "knob" || target === "stick" ? target : Number(target);
    },
    release(timeMs, activate) {
      if (activate && held === "knob") knobTarget += KNOB_DETENT;
      else if (activate && typeof held === "number") {
        act(held, timeMs);
        pilotAt = timeMs + HANDS_OFF_MS;
      }
      held = null;
    },
    stillMs: () => demo.selectedAt,
  };
}
