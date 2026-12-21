// oxlint-disable effecttsgo/node-builtin-import -- Tar callbacks hash entries incrementally and ASAR uses host path separators.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { extractFile, listPackage } from "@electron/asar";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Tar from "tar";
import { Header } from "tar/header";
import { isSharedClientPath, wslClientTar } from "./wsl-client.ts";

class WslRuntimePackError extends Schema.TaggedError<WslRuntimePackError>()("WslRuntimePackError", {
  cause: Schema.Defect(),
}) {}

const clientRoot = "apps/server/dist/client/";
/** Constant, because a versioned folder name would change every tar header on every release. */
export const WSL_RUNTIME_ROOT = "supaterm";
const FRAME_BYTES = 16 * 1024 * 1024;
const COMPRESSION_LEVEL = 19;
const zstdCompress = NodeUtil.promisify(NodeZlib.zstdCompress);

export const sharedClientDigest = Effect.fn("sharedClientDigest")(function* (
  asarPath: string,
  files: ReadonlyArray<string>,
) {
  const hash = NodeCrypto.createHash("sha256");
  yield* wslClientTar(files, (file) =>
    Effect.try({
      try: () => extractFile(asarPath, NodePath.join(clientRoot, file)),
      catch: (cause) => new WslRuntimePackError({ cause }),
    }),
  ).pipe(Stream.runForEach((chunk) => Effect.sync(() => hash.update(chunk))));
  return hash.digest("hex");
});

interface RuntimeEntry {
  readonly path: string;
  readonly section: number;
  readonly bytes: Buffer;
}

// Dependencies rarely change, the executable's embedded CLI always does, and client files move with it.
const CLIENT_SECTION = 2;
const releaseSection = (path: string) =>
  path === "supaterm" ? 1 : path === "client" || path.startsWith("client/") ? CLIENT_SECTION : 0;
// Build machines stamp every file anew. Client files keep theirs, which HTTP caching reads.
const pinnedModifiedTime = DateTime.toDate(DateTime.makeUnsafe("2000-01-01T12:00:00Z"));

function encodeEntry(entry: Tar.ReadEntry, path: string, section: number, bytes: Buffer): Buffer {
  if (entry.type !== "File" && entry.type !== "Directory") {
    throw new Error(`Unsupported ${entry.type} entry in the WSL runtime: ${entry.path}`);
  }
  const mtime = section === CLIENT_SECTION ? entry.mtime : pinnedModifiedTime;
  const block = Buffer.alloc(512);
  const needsPax = new Header({
    path: `${WSL_RUNTIME_ROOT}/${path}${entry.type === "Directory" ? "/" : ""}`,
    type: entry.type,
    size: bytes.length,
    mode: entry.mode ?? (entry.type === "Directory" ? 0o755 : 0o644),
    ...(mtime && { mtime }),
  }).encode(block);
  if (needsPax) throw new Error(`WSL runtime path is too long for a tar header: ${entry.path}`);
  return Buffer.concat([block, bytes, Buffer.alloc(-bytes.length & 511)]);
}

interface PackInput {
  readonly source: string;
  readonly sourceRoot: string;
  readonly destination: string;
  readonly asarPath: string;
}

function readRuntimeEntries(input: PackInput) {
  const assets = new Set(
    listPackage(input.asarPath, { isPack: false }).map((file) =>
      file.replaceAll("\\", "/").slice(1),
    ),
  );
  const shared: string[] = [];
  const entries: RuntimeEntry[] = [];
  const keepEntry = (entry: Tar.ReadEntry, bytes: Buffer) => {
    const [root, ...segments] = entry.path.replace(/^\.\//, "").replace(/\/$/, "").split("/");
    if (root === "" || root === ".") return;
    if (root !== input.sourceRoot) {
      throw new Error(`Expected only ${input.sourceRoot}/ in the archive, found ${entry.path}`);
    }
    if (segments.length === 0) return;
    const path = segments.join("/");
    const file = path.startsWith("client/") ? path.slice("client/".length) : undefined;
    if (
      entry.type === "File" &&
      isSharedClientPath(file) &&
      assets.has(clientRoot + file) &&
      extractFile(input.asarPath, NodePath.join(clientRoot, file)).equals(bytes)
    ) {
      shared.push(file);
      return;
    }
    const section = releaseSection(path);
    entries.push({ path, section, bytes: encodeEntry(entry, path, section, bytes) });
  };
  Tar.list({
    sync: true,
    file: input.source,
    strict: true,
    onReadEntry(entry) {
      const chunks: Buffer[] = [];
      entry.on("data", (chunk) => chunks.push(chunk));
      entry.on("end", () => keepEntry(entry, Buffer.concat(chunks)));
    },
  });
  shared.sort();
  entries.sort((a, b) => a.section - b.section || (a.path < b.path ? -1 : 1));
  return { shared, entries };
}

/** Each section starts a frame, so a dependency change cannot shift the frames of the executable. */
function splitFrames(entries: ReadonlyArray<RuntimeEntry>): ReadonlyArray<Buffer> {
  const sections = new Map<number, Buffer[]>();
  for (const { section, bytes } of entries) {
    const parts = sections.get(section);
    if (parts) parts.push(bytes);
    else sections.set(section, [bytes]);
  }
  const frames: Buffer[] = [];
  for (const parts of sections.values()) {
    const section = Buffer.concat(parts);
    for (let start = 0; start < section.length; start += FRAME_BYTES) {
      frames.push(section.subarray(start, start + FRAME_BYTES));
    }
  }
  const endOfArchive = Buffer.alloc(1024);
  return [...frames, endOfArchive];
}

/**
 * Repacks the Linux CLI archive for the Windows installer: without client files that `server.asar`
 * already ships, and as Zstandard frames ordered so an update downloads only the frames that changed.
 */
export const packWslRuntime = Effect.fn("packWslRuntime")(function* (input: PackInput) {
  const { shared, entries } = yield* Effect.try({
    try: () => readRuntimeEntries(input),
    catch: (cause) => new WslRuntimePackError({ cause }),
  });
  const plain = splitFrames(entries);
  const frames = yield* Effect.forEach(
    plain,
    (bytes) =>
      Effect.tryPromise({
        try: () =>
          zstdCompress(bytes, {
            params: { [NodeZlib.constants.ZSTD_c_compressionLevel]: COMPRESSION_LEVEL },
          }),
        catch: (cause) => new WslRuntimePackError({ cause }),
      }),
    { concurrency: 4 },
  );
  yield* Effect.tryPromise({
    try: () => NodeFSP.writeFile(input.destination, Buffer.concat(frames)),
    catch: (cause) => new WslRuntimePackError({ cause }),
  });
  const hash = NodeCrypto.createHash("sha256");
  for (const bytes of plain) hash.update(bytes);
  return { files: shared, sha256: hash.digest("hex"), frames: frames.map(({ length }) => length) };
});

/** The runtime tar inside a packaged archive, decoded the way the desktop app does. */
export const readWslRuntimeTar = Effect.fn("readWslRuntimeTar")(function (
  archivePath: string,
  frames: ReadonlyArray<number>,
) {
  return Effect.tryPromise({
    try: async () => {
      const archive = await NodeFSP.readFile(archivePath);
      let offset = 0;
      const plain = frames.map((length) => {
        const frame = archive.subarray(offset, offset + length);
        offset += length;
        return NodeZlib.zstdDecompressSync(frame);
      });
      if (offset !== archive.length) throw new Error("WSL runtime frames do not cover the archive");
      return Buffer.concat(plain);
    },
    catch: (cause) => new WslRuntimePackError({ cause }),
  });
});

export function listTarMembers(tar: Buffer): ReadonlyArray<string> {
  const members: string[] = [];
  const parser = new Tar.Parser({
    strict: true,
    onReadEntry(entry) {
      members.push(entry.path.replace(/\/$/, ""));
      entry.resume();
    },
  });
  parser.end(tar);
  return members;
}
