import type { ActionKey, DemoKey } from "./codexMicroDemo";
import {
  basis,
  compose,
  invertRigid,
  multiply,
  rotationX,
  transformDirection,
  translation,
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

// One unit is a key pitch. Body coordinates start at the case's rear left corner on its top
// face: x runs right, z toward the user, y up out of the case.
export const SIZE = 5.6;
const HALF = SIZE / 2;
export const THICKNESS = 0.47;
const EDGE = 0.06;
const TILT = Math.asin(0.76 / SIZE);
const CENTRE_HEIGHT = 1.18;
const RECESS = { from: 0.43, size: 4.74, depth: 0.05, radius: 0.12 } as const;
export const CAP = { size: 0.93, radius: 0.17, bottom: 0.3, top: 0.55, travel: 0.085 } as const;
export const KNOB = { x: 1.3, z: 1.3, radius: 0.45, step: 0.7, top: 1 } as const;
export const STICK = { x: 4.3, z: 1.3, radius: 0.36, top: 0.56, pivot: 0.28 } as const;
const BASE = { flange: 2.5, column: 2.1, lip: 0.13, sweep: 0.28 } as const;

const FRAME_KIND = 1;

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

export const KEYS: ReadonlyArray<KeySpec> = [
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
export const INDICATORS = [4.17, 4.35, 4.53].map((z) => [0.77, z] as const);

export const BODY = compose(
  translation(0, CENTRE_HEIGHT, 0),
  rotationX(TILT),
  translation(-HALF, 0, -HALF),
);
export const BODY_INVERSE = invertRigid(BODY);
const PLAN = basis([1, 0, 0], [0, 0, 1], [0, 1, 0]);
export const UP = transformDirection(BODY, [0, 1, 0]);

export const SURFACE = `
void surface(int kind, vec3 p, inout Surface s) {
  decal(s);
  if (uFloor) s.alpha = 1.0 - smoothstep(3.4, 7.4, length(p.xz));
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

export function drawAtlas(icons: Readonly<Record<ActionKey, string>>): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS;
  canvas.height = ATLAS;
  const ctx = canvas.getContext("2d")!;
  const unit = BOARD_PX / RECESS.size;
  const at = (v: number) => (v - RECESS.from) * unit;
  const ink = "#171717";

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

  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(96, 102, 108, 0.55)";
  ctx.lineWidth = 0.014 * unit;
  ctx.beginPath();
  ctx.arc(at(TOUCH.x), at(TOUCH.z), 0.34 * unit, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#1c1d1f";
  ctx.beginPath();
  ctx.arc(at(TOUCH.x), at(TOUCH.z), 0.2 * unit, 0, Math.PI * 2);
  ctx.fill();

  // The icons are drawn in a 24-unit square.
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

export function buildMesh() {
  const builder = new MeshBuilder();
  const onBody = multiply(BODY, PLAN);
  const recess = roundedRect(HALF, HALF, RECESS.size, RECESS.size, RECESS.radius, 10);
  // Where the case's underside sits above the desk, so the base can rise to meet it.
  const underside = (_x: number, z: number) => {
    const along = (z + THICKNESS * Math.sin(TILT)) / Math.cos(TILT);
    return CENTRE_HEIGHT - THICKNESS * Math.cos(TILT) - along * Math.sin(TILT) + 0.01;
  };

  builder.part();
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
  for (const key of KEYS) {
    parts.keys.push(builder.part());
    builder.sweep(
      roundedRect(key.x, key.z, key.width, CAP.size, CAP.radius, 6, 6),
      [{ h: CAP.bottom, tilt: 0.12 }, ...fillet(CAP.top, 0.075, 0.03)],
      typeof key.key === "number" ? AGENT_CAP : ACTION_CAP,
      { top: { depth: 0.07, extent: 0.92, uv: uvOf(key.tile) }, bottom: true },
    );
  }

  parts.knob = builder.part();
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

  parts.stick = builder.part();
  builder.sweep(circle(STICK.x, STICK.z, 0.17, 20), [{ h: STICK.pivot }, { h: 0.4 }], RUBBER);
  builder.sweep(
    circle(STICK.x, STICK.z, STICK.radius, 40),
    [...filletUnder(0.38, 0.05), ...fillet(STICK.top, 0.07)],
    RUBBER,
    { top: { depth: 0.025, extent: 0.8, uv: uvOf(GROOVE_TILE) }, bottom: true },
  );

  builder.part("floor");
  builder.transform = PLAN;
  builder.sweep(circle(0, 0, 8, 48), [{ h: 0 }], DESK, { top: {} });
  return { mesh: builder.build(), parts };
}
