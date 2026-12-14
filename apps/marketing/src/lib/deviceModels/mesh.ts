import {
  IDENTITY,
  linearColor,
  transformDirection,
  transformPoint,
  type Mat4,
  type Vec3,
} from "./math";

export interface Material {
  /** `0xrrggbb` in sRGB. */
  readonly color: number;
  readonly roughness: number;
  readonly metalness?: number;
  /** How much the surface glows near a light, as frosted plastic does. */
  readonly translucency?: number;
  /** Selects a pattern in the scene's `surface` shader. */
  readonly kind?: number;
}

/** A point on a 2D outline and the direction it faces. Repeat a point to crease it. */
export interface OutlinePoint {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
}

/** `edge` splits each straight side into that many segments, which a dished cap needs to curve. */
export function roundedRect(
  cx: number,
  cy: number,
  width: number,
  height: number,
  radius: number,
  steps = 6,
  edge = 1,
): ReadonlyArray<OutlinePoint> {
  const bx = width / 2 - radius;
  const by = height / 2 - radius;
  const corners = (
    [
      [1, 1, 0],
      [-1, 1, Math.PI / 2],
      [-1, -1, Math.PI],
      [1, -1, (3 * Math.PI) / 2],
    ] as const
  ).map(([sx, sy, start]) =>
    Array.from({ length: steps + 1 }, (_, i): OutlinePoint => {
      const angle = start + (i / steps) * (Math.PI / 2);
      const nx = Math.cos(angle);
      const ny = Math.sin(angle);
      return { x: cx + sx * bx + radius * nx, y: cy + sy * by + radius * ny, nx, ny };
    }),
  );
  return corners.flatMap((corner, index) => {
    const from = corner.at(-1)!;
    const to = corners[(index + 1) % corners.length]![0]!;
    const side = Array.from({ length: edge - 1 }, (_, i): OutlinePoint => {
      const t = (i + 1) / edge;
      return { ...from, x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    });
    return [...corner, ...side];
  });
}

export function circle(cx: number, cy: number, radius: number, segments = 48) {
  return Array.from({ length: segments }, (_, i): OutlinePoint => {
    const angle = (i / segments) * Math.PI * 2;
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);
    return { x: cx + radius * nx, y: cy + radius * ny, nx, ny };
  });
}

/** A closed polygon with flat faces and hard corners. */
export function polygon(vertices: ReadonlyArray<readonly [number, number]>) {
  const points: OutlinePoint[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const [ax, ay] = vertices[i]!;
    const [bx, by] = vertices[(i + 1) % vertices.length]!;
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (by - ay) / length;
    const ny = -(bx - ax) / length;
    points.push({ x: ax, y: ay, nx, ny }, { x: bx, y: by, nx, ny });
  }
  return points;
}

/** One level of a sweep: the outline moved in by `inset` at height `h`, facing `tilt` above level. */
export interface Ring {
  readonly h: number | ((x: number, y: number) => number);
  readonly inset?: number;
  readonly tilt?: number;
}

/** Rings that round an edge from a vertical wall onto a flat top at `top`. */
export function fillet(top: number, radius: number, inset = 0, steps = 5): ReadonlyArray<Ring> {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const tilt = (i / steps) * (Math.PI / 2);
    return {
      h: top - radius + radius * Math.sin(tilt),
      inset: inset + radius * (1 - Math.cos(tilt)),
      tilt,
    };
  });
}

/** The mirror of `fillet`, rounding a flat underside at `bottom` up into the wall. */
export function filletUnder(bottom: number, radius: number, inset = 0, steps = 4) {
  return Array.from({ length: steps + 1 }, (_, i): Ring => {
    const tilt = -(1 - i / steps) * (Math.PI / 2);
    return {
      h: bottom + radius + radius * Math.sin(tilt),
      inset: inset + radius * (1 - Math.cos(tilt)),
      tilt,
    };
  });
}

export interface Cap {
  /** How far the middle sinks below the rim. Negative domes it. */
  readonly depth?: number;
  /** The share of the cap's shorter side that the dish spans. */
  readonly extent?: number;
  /** Where the outline's bounding box lands in the scene's atlas: u0, v0, u1, v1. */
  readonly uv?: readonly [number, number, number, number];
}

/**
 * How a part is drawn. Solid parts cast shadows. A decal lies flat on a solid part, may be
 * see-through, and casts none. The floor shows only the shadow and the light that falls on it.
 */
export type Layer = "solid" | "decal" | "floor";

export interface Part {
  readonly layer: Layer;
  readonly start: number;
  readonly count: number;
}

export interface Mesh {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly parts: ReadonlyArray<Part>;
}

/** Floats per vertex: position, normal, linear color, then roughness, metalness, translucency, kind, then uv. */
export const VERTEX_FLOATS = 15;

/** One mesh that draws every part of `meshes`, in order. */
export function mergeMeshes(meshes: ReadonlyArray<Mesh>): Mesh {
  const vertices = new Float32Array(meshes.reduce((sum, mesh) => sum + mesh.vertices.length, 0));
  const indices = new Uint32Array(meshes.reduce((sum, mesh) => sum + mesh.indices.length, 0));
  const parts: Part[] = [];
  let vertexOffset = 0;
  let indexOffset = 0;
  for (const mesh of meshes) {
    vertices.set(mesh.vertices, vertexOffset * VERTEX_FLOATS);
    for (let i = 0; i < mesh.indices.length; i++) {
      indices[indexOffset + i] = mesh.indices[i]! + vertexOffset;
    }
    for (const part of mesh.parts) parts.push({ ...part, start: part.start + indexOffset });
    vertexOffset += mesh.vertices.length / VERTEX_FLOATS;
    indexOffset += mesh.indices.length;
  }
  return { vertices, indices, parts };
}
const NO_UV = -1;
const DISH_RINGS = 8;

export class MeshBuilder {
  private readonly vertices: number[] = [];
  private readonly indices: number[] = [];
  private readonly parts: Part[] = [];
  private partLayer: Layer | null = null;
  private partStart = 0;
  transform: Mat4 = IDENTITY;

  /** Everything added until the next call draws as one part, with its own transform at render time. */
  part(layer: Layer = "solid"): number {
    this.closePart();
    this.partLayer = layer;
    this.partStart = this.indices.length;
    return this.parts.length;
  }

  build(): Mesh {
    this.closePart();
    return {
      vertices: new Float32Array(this.vertices),
      indices: new Uint32Array(this.indices),
      parts: this.parts,
    };
  }

  /** Sweeps `outline` through `rings`, bottom to top, in the local x/y plane with height along z. */
  sweep(
    outline: ReadonlyArray<OutlinePoint>,
    rings: ReadonlyArray<Ring>,
    material: Material,
    options: { readonly top?: Cap; readonly bottom?: boolean } = {},
  ) {
    const count = outline.length;
    const rows = rings.map((ring) => {
      const inset = ring.inset ?? 0;
      const tilt = ring.tilt ?? 0;
      return outline.map((point) => {
        const x = point.x - point.nx * inset;
        const y = point.y - point.ny * inset;
        const h = typeof ring.h === "number" ? ring.h : ring.h(x, y);
        return this.vertex(
          [x, y, h],
          [point.nx * Math.cos(tilt), point.ny * Math.cos(tilt), Math.sin(tilt)],
          material,
        );
      });
    });
    for (let k = 0; k < rows.length - 1; k++) {
      for (let j = 0; j < count; j++) {
        const next = (j + 1) % count;
        this.quad(rows[k]![j]!, rows[k]![next]!, rows[k + 1]![next]!, rows[k + 1]![j]!);
      }
    }
    if (options.top) this.cap(outline, rings.at(-1)!, material, options.top, 1);
    if (options.bottom) this.cap(outline, rings[0]!, material, {}, -1);
  }

  /** The flat band between two outlines with matching point counts, facing local +z at height `h`. */
  band(
    outer: ReadonlyArray<OutlinePoint>,
    inner: ReadonlyArray<OutlinePoint>,
    h: number,
    material: Material,
  ) {
    const place = (points: ReadonlyArray<OutlinePoint>) =>
      points.map((point) => this.vertex([point.x, point.y, h], [0, 0, 1], material));
    const a = place(outer);
    const b = place(inner);
    for (let j = 0; j < a.length; j++) {
      const next = (j + 1) % a.length;
      this.quad(a[j]!, a[next]!, b[next]!, b[j]!);
    }
  }

  private cap(
    outline: ReadonlyArray<OutlinePoint>,
    ring: Ring,
    material: Material,
    cap: Cap,
    facing: 1 | -1,
  ) {
    const inset = ring.inset ?? 0;
    const rim = outline.map((point) => {
      const x = point.x - point.nx * inset;
      const y = point.y - point.ny * inset;
      return [x, y, typeof ring.h === "number" ? ring.h : ring.h(x, y)] as const;
    });
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let height = 0;
    for (const [x, y, h] of rim) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      height += h / rim.length;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const depth = cap.depth ?? 0;
    const extent = cap.extent ?? 1;
    const levels = depth === 0 ? 1 : DISH_RINGS;
    const uvOf = (x: number, y: number): readonly [number, number] => {
      if (!cap.uv) return [NO_UV, NO_UV];
      const [u0, v0, u1, v1] = cap.uv;
      return [
        u0 + ((x - minX) / (maxX - minX)) * (u1 - u0),
        v0 + ((y - minY) / (maxY - minY)) * (v1 - v0),
      ];
    };
    // A round dish, or a pill along the longer side, whatever the outline's own shape.
    const reach = (extent * Math.min(maxX - minX, maxY - minY)) / 2;
    const run = Math.abs(maxX - minX - (maxY - minY)) / 2;
    const wide = maxX - minX > maxY - minY;
    const sink = (x: number, y: number) => {
      const along = Math.max(0, Math.abs(wide ? x - cx : y - cy) - run);
      const t = Math.min(1, Math.hypot(along, wide ? y - cy : x - cx) / reach);
      return depth * (1 - t * t) ** 2;
    };
    const first = this.vertices.length / VERTEX_FLOATS;
    const rows: number[][] = [];
    for (let level = 0; level < levels; level++) {
      const s = 1 - level / levels;
      rows.push(
        rim.map(([x, y, h]) => {
          const px = cx + (x - cx) * s;
          const py = cy + (y - cy) * s;
          return this.vertex(
            [px, py, h + (height - h) * (1 - s) - sink(px, py)],
            [0, 0, facing],
            material,
            uvOf(px, py),
          );
        }),
      );
    }
    const centre = this.vertex(
      [cx, cy, height - sink(cx, cy)],
      [0, 0, facing],
      material,
      uvOf(cx, cy),
    );
    for (let level = 0; level < rows.length - 1; level++) {
      for (let j = 0; j < rim.length; j++) {
        const next = (j + 1) % rim.length;
        this.quad(
          rows[level]![j]!,
          rows[level]![next]!,
          rows[level + 1]![next]!,
          rows[level + 1]![j]!,
        );
      }
    }
    const innermost = rows.at(-1)!;
    for (let j = 0; j < rim.length; j++) {
      this.triangle(innermost[j]!, innermost[(j + 1) % rim.length]!, centre);
    }
    if (depth !== 0) this.smooth(first, facing);
  }

  /** Replaces the normals of every vertex from `first` on with the average of its faces. */
  private smooth(first: number, facing: 1 | -1) {
    const end = this.vertices.length / VERTEX_FLOATS;
    const sums = new Float64Array((end - first) * 3);
    for (let i = this.indices.length - 3; i >= 0; i -= 3) {
      const a = this.indices[i]!;
      const b = this.indices[i + 1]!;
      const c = this.indices[i + 2]!;
      if (a < first || b < first || c < first) break;
      const normal = this.faceNormal(a, b, c);
      for (const index of [a, b, c]) {
        for (let k = 0; k < 3; k++) sums[(index - first) * 3 + k]! += normal[k]!;
      }
    }
    const up = transformDirection(this.transform, [0, 0, facing]);
    for (let index = first; index < end; index++) {
      const o = (index - first) * 3;
      let normal: Vec3 = [sums[o]!, sums[o + 1]!, sums[o + 2]!];
      const length = Math.hypot(...normal);
      normal = length > 0 ? [normal[0] / length, normal[1] / length, normal[2] / length] : up;
      for (let k = 0; k < 3; k++) this.vertices[index * VERTEX_FLOATS + 3 + k] = normal[k]!;
    }
  }

  private position(index: number): Vec3 {
    const o = index * VERTEX_FLOATS;
    return [this.vertices[o]!, this.vertices[o + 1]!, this.vertices[o + 2]!];
  }

  private normal(index: number): Vec3 {
    const o = index * VERTEX_FLOATS + 3;
    return [this.vertices[o]!, this.vertices[o + 1]!, this.vertices[o + 2]!];
  }

  private faceNormal(a: number, b: number, c: number): Vec3 {
    const p = this.position(a);
    const q = this.position(b);
    const r = this.position(c);
    const u: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const v: Vec3 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  }

  private vertex(
    position: Vec3,
    normal: Vec3,
    material: Material,
    uv: readonly [number, number] = [NO_UV, NO_UV],
  ): number {
    const index = this.vertices.length / VERTEX_FLOATS;
    this.vertices.push(
      ...transformPoint(this.transform, position),
      ...transformDirection(this.transform, normal),
      ...linearColor(material.color),
      material.roughness,
      material.metalness ?? 0,
      material.translucency ?? 0,
      material.kind ?? 0,
      ...uv,
    );
    return index;
  }

  /** Winds the triangle to face the way its vertices' normals point, and drops it if it has no area. */
  private triangle(a: number, b: number, c: number) {
    const face = this.faceNormal(a, b, c);
    if (Math.hypot(...face) < 1e-12) return;
    const na = this.normal(a);
    const nb = this.normal(b);
    const nc = this.normal(c);
    const facing =
      face[0] * (na[0] + nb[0] + nc[0]) +
      face[1] * (na[1] + nb[1] + nc[1]) +
      face[2] * (na[2] + nb[2] + nc[2]);
    if (facing >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  private quad(a: number, b: number, c: number, d: number) {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  private closePart() {
    if (this.partLayer === null) return;
    this.parts.push({
      layer: this.partLayer,
      start: this.partStart,
      count: this.indices.length - this.partStart,
    });
    this.partLayer = null;
  }
}
