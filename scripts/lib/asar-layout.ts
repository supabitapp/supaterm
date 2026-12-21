// oxlint-disable effecttsgo/node-builtin-import -- Pure buffer work shared by electron-builder hooks, which run outside an Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodeZlib from "node:zlib";

/**
 * Compression restarts at multiples of this inside an ASAR: the Windows installer's LZMA2 chunk,
 * the Mac update ZIP's deflate segment, and a multiple of the AppImage's 128 KiB SquashFS block.
 */
export const ASAR_BLOCK_BYTES = 256 * 1024;
const MIN_GROUP_BYTES = 2 * ASAR_BLOCK_BYTES;
// One name in this many may start a group, once the current group is long enough.
const GROUP_CUT_ODDS = 8;
const PICKLE_PREFIX_BYTES = 16;

interface AsarNode {
  readonly files?: Record<string, AsarNode>;
  readonly link?: string;
  readonly unpacked?: boolean;
  readonly size?: number;
  offset?: string;
}

interface PackedFile {
  readonly path: string;
  readonly name: string;
  readonly rank: number;
  readonly node: AsarNode;
  readonly bytes: Uint8Array;
}

const releaseRank = (path: string): number => {
  if (path.startsWith("node_modules/")) return 0;
  if (!/\.(?:[cm]?js|css|html|json)$/.test(path)) return 1;
  return path.includes("/client/") ? 2 : 3;
};

// A chunk keeps its place when only its content hash changes.
const withoutContentHash = (path: string) => path.replace(/-[\w-]{8}((?:\.\w+)+)$/, "$1");

function* packedFiles(node: AsarNode, prefix: string): Generator<[string, AsarNode]> {
  for (const [name, child] of Object.entries(node.files ?? {})) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (child.files) yield* packedFiles(child, path);
    else if (child.link === undefined && !child.unpacked) yield [path, child];
  }
}

/**
 * Rewrites an ASAR so that the next release changes as few compressed blocks as possible.
 *
 * Differential updates reuse compressed bytes. In a plain ASAR one resized file shifts every later
 * file off its compression block, so the whole archive downloads again. Here dependencies and media
 * come first, and the files each release touches sit in groups that start on a block boundary.
 */
export function layoutAsarForUpdates(archive: Buffer): Buffer {
  const headerLength = archive.readUInt32LE(12);
  const header = JSON.parse(
    archive.toString("utf8", PICKLE_PREFIX_BYTES, PICKLE_PREFIX_BYTES + headerLength),
  ) as AsarNode;
  const dataStart = 8 + archive.readUInt32LE(4);

  const files: PackedFile[] = [];
  for (const [path, node] of packedFiles(header, "")) {
    const start = dataStart + Number(node.offset);
    const end = start + (node.size ?? 0);
    if (!(start >= dataStart && end <= archive.length)) {
      throw new Error(`ASAR entry ${path} is outside the archive.`);
    }
    files.push({
      path,
      name: withoutContentHash(path),
      rank: releaseRank(path),
      node,
      bytes: archive.subarray(start, end),
    });
  }
  files.sort(
    (a, b) => a.rank - b.rank || compareText(a.name, b.name) || compareText(a.path, b.path),
  );

  const body: Uint8Array[] = [];
  let offset = 0;
  let groupStart = 0;
  let rank: number | undefined;
  for (const file of files) {
    const startsGroup =
      file.rank !== rank ||
      (file.rank > 1 &&
        offset - groupStart >= MIN_GROUP_BYTES &&
        NodeZlib.crc32(file.name) % GROUP_CUT_ODDS === 0);
    rank = file.rank;
    if (startsGroup) {
      const padding = -offset & (ASAR_BLOCK_BYTES - 1);
      if (padding > 0) body.push(Buffer.alloc(padding));
      offset += padding;
      groupStart = offset;
    }
    file.node.offset = String(offset);
    body.push(file.bytes);
    offset += file.bytes.length;
  }

  // Trailing spaces are valid JSON, and keep a longer header from shifting the data after it.
  const json = Buffer.from(JSON.stringify(header));
  const headerEnd =
    Math.ceil((PICKLE_PREFIX_BYTES + json.length) / ASAR_BLOCK_BYTES) * ASAR_BLOCK_BYTES;
  const head = Buffer.alloc(headerEnd, " ");
  const paddedLength = headerEnd - PICKLE_PREFIX_BYTES;
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(paddedLength + 8, 4);
  head.writeUInt32LE(paddedLength + 4, 8);
  head.writeUInt32LE(paddedLength, 12);
  json.copy(head, PICKLE_PREFIX_BYTES);
  return Buffer.concat([head, ...body]);
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function layoutAsarFileForUpdates(path: string): Promise<void> {
  const { mode } = await NodeFSP.stat(path);
  await NodeFSP.writeFile(path, layoutAsarForUpdates(await NodeFSP.readFile(path)), { mode });
}
