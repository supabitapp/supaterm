export type Vec3 = readonly [number, number, number];
/** Column-major, as WebGL reads it. */
export type Mat4 = Float32Array;

export const IDENTITY: Mat4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const normalize = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row]! * b[column * 4 + k]!;
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

export const compose = (...matrices: ReadonlyArray<Mat4>): Mat4 => matrices.reduce(multiply);

export const translation = (x: number, y: number, z: number): Mat4 =>
  new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);

export function rotationX(angle: number): Mat4 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
}

export function rotationY(angle: number): Mat4 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
}

/** Maps local x, y, z onto the given world axes. */
export const basis = (x: Vec3, y: Vec3, z: Vec3): Mat4 =>
  new Float32Array([...x, 0, ...y, 0, ...z, 0, 0, 0, 0, 1]);

export function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const range = 1 / (near - far);
  return new Float32Array([
    f / aspect,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    (far + near) * range,
    -1,
    0,
    0,
    2 * far * near * range,
    0,
  ]);
}

export function orthographic(halfWidth: number, halfHeight: number, near: number, far: number) {
  const range = 1 / (near - far);
  return new Float32Array([
    1 / halfWidth,
    0,
    0,
    0,
    0,
    1 / halfHeight,
    0,
    0,
    0,
    0,
    2 * range,
    0,
    0,
    0,
    (far + near) * range,
    1,
  ]);
}

export function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const z = normalize(sub(eye, target));
  const x = normalize(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([
    x[0],
    y[0],
    z[0],
    0,
    x[1],
    y[1],
    z[1],
    0,
    x[2],
    y[2],
    z[2],
    0,
    -dot(x, eye),
    -dot(y, eye),
    -dot(z, eye),
    1,
  ]);
}

/** Inverse of a rotation and translation, which is every matrix the models build. */
export function invertRigid(m: Mat4): Mat4 {
  const t: Vec3 = [m[12]!, m[13]!, m[14]!];
  const x: Vec3 = [m[0]!, m[1]!, m[2]!];
  const y: Vec3 = [m[4]!, m[5]!, m[6]!];
  const z: Vec3 = [m[8]!, m[9]!, m[10]!];
  return new Float32Array([
    x[0],
    y[0],
    z[0],
    0,
    x[1],
    y[1],
    z[1],
    0,
    x[2],
    y[2],
    z[2],
    0,
    -dot(x, t),
    -dot(y, t),
    -dot(z, t),
    1,
  ]);
}

export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
  return [
    (m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!) / w,
    (m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!) / w,
    (m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!) / w,
  ];
}

export const transformDirection = (m: Mat4, d: Vec3): Vec3 => [
  m[0]! * d[0] + m[4]! * d[1] + m[8]! * d[2],
  m[1]! * d[0] + m[5]! * d[1] + m[9]! * d[2],
  m[2]! * d[0] + m[6]! * d[1] + m[10]! * d[2],
];

/** One sRGB channel, 0 to 1, as linear light. */
export const linearChannel = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** `0xrrggbb` in sRGB to linear light. */
export function linearColor(hex: number): Vec3 {
  return [
    linearChannel(((hex >> 16) & 255) / 255),
    linearChannel(((hex >> 8) & 255) / 255),
    linearChannel((hex & 255) / 255),
  ];
}
