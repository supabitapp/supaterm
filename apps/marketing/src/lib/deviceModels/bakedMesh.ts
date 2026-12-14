import { VERTEX_FLOATS, type Mesh, type Part } from "./mesh";

export interface BakedMaterial {
  readonly role: "solid" | "grille" | "screen";
  /** Linear RGB. */
  readonly color: readonly [number, number, number];
  readonly roughness: number;
  readonly metalness: number;
}

export interface BakedHeader {
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly indexBytes: 2 | 4;
  /** Millimetres per unit of a stored position. */
  readonly positionScale: number;
  readonly parts: ReadonlyArray<Part>;
  readonly materials: ReadonlyArray<BakedMaterial>;
  /** The SD card slot's opening: its height above the desk and its size, in millimetres. */
  readonly slot: { readonly y: number; readonly length: number; readonly height: number };
  /** How many speaker grille holes a grille uv of 1 spans. */
  readonly grilleCells: number | null;
}

const NO_UV = 65535;

/**
 * Fetches a mesh that scripts/bake-marketing-macbook.py wrote, which is gzipped. `kindOf` picks
 * the `kind` the scene's surface shader sees for each material.
 */
export async function fetchBakedMesh(url: string, kindOf: (material: BakedMaterial) => number) {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`No mesh at ${url}`);
  const unzipped = response.body.pipeThrough(new DecompressionStream("gzip"));
  return decodeBakedMesh(await new Response(unzipped).arrayBuffer(), kindOf);
}

function decodeBakedMesh(
  buffer: ArrayBuffer,
  kindOf: (material: BakedMaterial) => number,
): { readonly mesh: Mesh; readonly header: BakedHeader } {
  const headerBytes = new DataView(buffer).getUint32(0, true);
  const header: BakedHeader = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, headerBytes)),
  );
  let offset = 4 + headerBytes;
  // Each stream is padded to four bytes and, but for the materials, stores the step from the
  // value before it. Typed arrays wrap the way the bake's subtraction did.
  const read = <T extends Int16Array | Uint16Array | Uint32Array | Uint8Array>(
    Stream: { new (buffer: ArrayBuffer): T; readonly BYTES_PER_ELEMENT: number },
    count: number,
    stepped = true,
  ): T => {
    const bytes = count * Stream.BYTES_PER_ELEMENT;
    const values = new Stream(buffer.slice(offset, offset + bytes));
    offset += bytes + ((4 - (bytes % 4)) % 4);
    if (stepped) for (let i = 1; i < count; i++) values[i]! += values[i - 1]!;
    return values;
  };
  const count = header.vertexCount;
  const position = [read(Int16Array, count), read(Int16Array, count), read(Int16Array, count)];
  const normalX = read(Int16Array, count);
  const normalY = read(Int16Array, count);
  const u = read(Uint16Array, count);
  const v = read(Uint16Array, count);
  const materials = read(Uint8Array, count, false);
  const indices = Uint32Array.from(
    header.indexBytes === 4
      ? read(Uint32Array, header.indexCount)
      : read(Uint16Array, header.indexCount),
  );

  // A file cut short reads as zeros, which would draw nothing and still claim the stage.
  if (offset !== buffer.byteLength) throw new Error("The mesh is not the size its header says");

  const vertices = new Float32Array(count * VERTEX_FLOATS);
  const kinds = header.materials.map(kindOf);
  for (let i = 0; i < count; i++) {
    const to = i * VERTEX_FLOATS;
    for (let axis = 0; axis < 3; axis++) {
      vertices[to + axis] = position[axis]![i]! * header.positionScale;
    }
    // Normals are octahedral: a unit vector folded onto a square.
    const ox = normalX[i]! / 32767;
    const oy = normalY[i]! / 32767;
    const nz = 1 - Math.abs(ox) - Math.abs(oy);
    const nx = nz < 0 ? (1 - Math.abs(oy)) * Math.sign(ox) : ox;
    const ny = nz < 0 ? (1 - Math.abs(ox)) * Math.sign(oy) : oy;
    const length = Math.hypot(nx, ny, nz) || 1;
    vertices[to + 3] = nx / length;
    vertices[to + 4] = ny / length;
    vertices[to + 5] = nz / length;
    const material = header.materials[materials[i]!]!;
    vertices.set(material.color, to + 6);
    vertices[to + 9] = material.roughness;
    vertices[to + 10] = material.metalness;
    vertices[to + 12] = kinds[materials[i]!]!;
    const hasUv = u[i] !== NO_UV || v[i] !== NO_UV;
    vertices[to + 13] = hasUv ? u[i]! / 65534 : -1;
    vertices[to + 14] = hasUv ? v[i]! / 65534 : -1;
  }
  return { mesh: { vertices, indices, parts: header.parts }, header };
}
