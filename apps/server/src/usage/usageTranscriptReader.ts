// oxlint-disable effecttsgo/node-builtin-import -- node:fs buffer streaming over ~1.4 GB of transcripts is ~10x cheaper than materializing files
// Cold windows span ~1.4 GB/1,500 files; node:fs buffer streaming is ~10x cheaper than materializing files.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeStringDecoder from "node:string_decoder";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";

import type {
  SelectedFields,
  TranscriptUsageFormat,
  UsageRecord,
} from "@supaterm/provider-core/server/usage";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { createTranscriptJsonReader } from "../project/AgentSessionJson.ts";
import { normalizeWindowsPath, windowsMountFor } from "../workspace/windowsDriveMount.ts";

export function hashCacheDiscriminator(value: string): string {
  return NodeCrypto.createHash("sha256").update(value).digest("hex");
}

export interface TranscriptFile {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/** Resume only if the same file's bytes before resumeOffset match the guard hash; rewritten files would corrupt totals. */
export interface TranscriptParsePosition {
  /** Device and inode, so a file renamed over the path never resumes on a matching guard. */
  readonly fileId?: string;
  readonly resumeOffset: number;
  readonly guardLength: number;
  readonly guardHash: number;
  readonly state: unknown;
}

export interface TranscriptParseResult {
  readonly records: readonly UsageRecord[];
  /** Unterminated tail records stay outside records/position so the next scan rereads them. */
  readonly tailRecords: readonly UsageRecord[];
  /** Timestamps, including tentative tail diagnostics; position.state only includes committed lines. */
  readonly malformedRecords: readonly number[];
  readonly position: TranscriptParsePosition;
  readonly resumed: boolean;
}

export const GUARD_LENGTH = 64;
const STREAMING_THRESHOLD_BYTES = 8 * 1024 * 1024;
const READ_CHUNK_BYTES = 256 * 1024;
const NEWLINE = 0x0a;
const STAT_CONCURRENCY = 32;
const WALK_CONCURRENCY = 16;
// Measured about 3x faster than the promise API's stat across 20,000 transcripts.
const statFile = NodeUtil.promisify(NodeFS.stat);
const CARRIAGE_RETURN = 0x0d;

function selectUsageFields(fields: SelectedFields) {
  return (path: ReadonlyArray<string | number | null>): boolean => {
    let selected: true | SelectedFields = fields;
    for (const key of path) {
      if (selected === true) return true;
      if (typeof key !== "string" || !Object.hasOwn(selected, key)) return false;
      selected = selected[key]!;
    }
    return true;
  };
}

function fnv1a(buffer: Buffer): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < buffer.length; index += 1) {
    hash ^= buffer[index]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Skips Grok logs without usage; preserves readdir order for first-seen deduplication.
 * A source's roots are walked together so a link from one root into another is read once.
 */
export async function listTranscriptFiles(
  roots: readonly string[],
  sinceMs: number,
  options?: { readonly fileName?: string; readonly signal?: AbortSignal },
): Promise<{
  readonly files: readonly TranscriptFile[];
  readonly walked: readonly string[];
  readonly failedPaths: number;
}> {
  const fileName = options?.fileName;
  const signal = options?.signal;
  let failedPaths = 0;
  let reading = 0;
  const waiting: Array<() => void> = [];
  const isMissing = (error: unknown) =>
    error instanceof Error && "code" in error && error.code === "ENOENT";
  // Real paths already walked, so a linked directory reached twice, or a link loop, is read once.
  const walkedDirs = new Set<string>();
  // Sibling directories read together; each returns its own list so the result keeps readdir order.
  const walk = async (
    dir: string,
    realDir: string,
  ): Promise<{ readonly files: readonly string[]; readonly links: readonly string[] }> => {
    if (walkedDirs.has(realDir)) return { files: [], links: [] };
    walkedDirs.add(realDir);
    if (reading < WALK_CONCURRENCY) reading += 1;
    else await new Promise<void>((resume) => waiting.push(resume));
    let entries;
    try {
      if (signal?.aborted) return { files: [], links: [] };
      entries = await NodeFSP.readdir(dir, { withFileTypes: true });
    } catch {
      failedPaths += 1;
      return { files: [], links: [] };
    } finally {
      // A waiting directory takes over this slot, so the count only drops when none waits.
      const next = waiting.shift();
      if (next === undefined) reading -= 1;
      // Cancelled walkers skip I/O, so a direct handoff would drain the whole queue in microtasks.
      else if (signal?.aborted) setImmediate(next);
      else next();
    }
    signal?.throwIfAborted();
    const found = await Promise.all(
      entries.map(async (entry) => {
        const child = NodePath.join(dir, entry.name);
        if (entry.isDirectory()) return walk(child, NodePath.join(realDir, entry.name));
        if (
          fileName !== undefined
            ? entry.name === fileName
            : entry.name.endsWith(".jsonl") || entry.name.endsWith(".jsonl.zst")
        ) {
          return { files: [child], links: [] };
        }
        if (entry.isSymbolicLink()) {
          try {
            if ((await statFile(child)).isDirectory()) return { files: [], links: [child] };
          } catch (error) {
            if (!isMissing(error)) failedPaths += 1;
          }
        }
        return { files: [], links: [] };
      }),
    );
    return {
      files: found.flatMap((listing) => listing.files),
      links: found.flatMap((listing) => listing.links),
    };
  };
  // Linked directories are walked one at a time after the roots, so which alias
  // of a directory gets read, and the resulting file order, stay the same from scan to scan.
  const candidates: string[] = [];
  const pending = [...roots];
  for (let index = 0; index < pending.length; index += 1) {
    signal?.throwIfAborted();
    const dir = pending[index]!;
    let realDir: string;
    try {
      realDir = await NodeFSP.realpath(dir);
    } catch {
      failedPaths += 1;
      continue;
    }
    const listing = await walk(dir, realDir);
    // A loop, not push(...files): spreading a large tree exceeds the engine's argument limit.
    for (const file of listing.files) candidates.push(file);
    for (const link of listing.links) pending.push(link);
  }

  const found: Array<TranscriptFile | undefined> = Array.from({ length: candidates.length });
  const queue = candidates.entries();
  const statQueued = async (): Promise<void> => {
    for (const [index, path] of queue) {
      if (signal?.aborted) return;
      try {
        const stats = await statFile(path);
        // Opening a FIFO or device for reading can block forever; stat still follows symlinks.
        if (stats.isFile() && stats.mtimeMs >= sinceMs) {
          found[index] = { path, size: stats.size, mtimeMs: stats.mtimeMs };
        }
      } catch (error) {
        if (!isMissing(error)) failedPaths += 1;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(STAT_CONCURRENCY, candidates.length) }, statQueued),
  );
  signal?.throwIfAborted();
  return { files: found.filter((file) => file !== undefined), walked: candidates, failedPaths };
}

export async function readDirectoryVolumeId(path: string): Promise<string> {
  try {
    const stats = await NodeFSP.stat(path);
    return `${stats.dev}:${stats.ino}`;
  } catch {
    return "";
  }
}

/**
 * Set by the desktop app, from a value it persists, on its Windows server and
 * the WSL server it manages, so both can name one Windows directory alike
 * without merging separate machines that share a hostname and path.
 */
export const DESKTOP_HOST_SCOPE_ENV = "SUPATERM_DESKTOP_HOST_SCOPE";

/**
 * drvfs keeps the casing a path was typed with, while Windows reports the
 * on-disk names. Read those names rather than folding case, which would join
 * distinct entries of a case-sensitive directory.
 */
async function onDiskNames(
  mountPoint: string,
  parts: readonly string[],
): Promise<string[] | undefined> {
  const names: string[] = [];
  let current = mountPoint;
  for (const part of parts) {
    let entries: string[];
    try {
      entries = await NodeFSP.readdir(current);
    } catch {
      return undefined;
    }
    const folded = part.toUpperCase();
    const [name, ...others] = entries.includes(part)
      ? [part]
      : entries.filter((entry) => entry.toUpperCase() === folded);
    if (name === undefined || others.length > 0) return undefined;
    names.push(name);
    current = NodePath.posix.join(current, name);
  }
  return names;
}

export function physicalSourceIdOf(scope: string, windowsPath: string): string {
  return NodeCrypto.createHash("sha256")
    .update(`${scope}\0${windowsPath}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Identifies a Windows directory the same way from the Windows server and from
 * a WSL server reading it through drvfs. Directories that are not Windows
 * backed, and servers the desktop app did not start, get none.
 */
export async function readPhysicalSourceId(
  dir: string,
  scope: string | undefined,
  platform: NodeJS.Platform,
  mountInfoPath = "/proc/self/mountinfo",
): Promise<string | undefined> {
  if (scope === undefined || scope.length === 0) return undefined;
  try {
    if (platform === "win32") {
      // The native realpath reports on-disk casing; the JS one keeps the input's.
      return physicalSourceIdOf(scope, normalizeWindowsPath(await NodeFSP.realpath(dir)));
    }
    if (platform !== "linux") return undefined;
    const mount = windowsMountFor(await NodeFSP.readFile(mountInfoPath, "utf8"), dir);
    if (mount === undefined) return undefined;
    const names = await onDiskNames(
      mount.mountPoint,
      dir.slice(mount.mountPoint.length).split("/").filter(Boolean),
    );
    return names === undefined
      ? undefined
      : physicalSourceIdOf(scope, [mount.windowsRoot, ...names].join("\\"));
  } catch {
    return undefined;
  }
}

async function guardMatches(
  handle: NodeFSP.FileHandle,
  position: TranscriptParsePosition,
): Promise<boolean> {
  if (position.guardLength <= 0 || position.guardLength > GUARD_LENGTH) return false;
  try {
    const window = Buffer.alloc(position.guardLength);
    const { bytesRead } = await handle.read(
      window,
      0,
      position.guardLength,
      position.resumeOffset - position.guardLength,
    );
    return bytesRead === position.guardLength && fnv1a(window) === position.guardHash;
  } catch {
    return false;
  }
}

const ZSTD_FRAME_MAGIC = 0xfd2fb528;
const ZSTD_SKIPPABLE_MAGIC = 0x184d2a50;
const ZSTD_DICTIONARY_ID_BYTES = [0, 1, 2, 4] as const;
const ZSTD_HEADER_READ_BYTES = 4 * 1024;
const ZSTD_EMPTY_BLOCKS_BEFORE_SKIP = 1024;

interface ZstdFrame {
  readonly start: number;
  readonly end: number;
}

async function skipEmptyZstdBlocks(
  handle: NodeFSP.FileHandle,
  position: number,
  signal?: AbortSignal,
): Promise<number> {
  const chunk = Buffer.allocUnsafe(READ_CHUNK_BYTES);
  const zeros = Buffer.alloc(READ_CHUNK_BYTES);
  for (;;) {
    signal?.throwIfAborted();
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, position);
    const length = bytesRead - (bytesRead % 3);
    if (length === 0) return position;
    if (chunk.compare(zeros, 0, length, 0, length) !== 0) {
      const nonZero = chunk.findIndex((byte) => byte !== 0);
      return position + nonZero - (nonZero % 3);
    }
    position += length;
  }
}

/**
 * Finds every data frame by walking frame and block headers (RFC 8878), and throws unless the
 * file is a whole number of frames. Older supported Node versions decode a cut-off archive as a
 * clean end and stop after the first frame, so the decoder alone cannot tell a partial archive
 * from a complete one.
 */
async function readZstdFrames(
  handle: NodeFSP.FileHandle,
  size: number,
  signal?: AbortSignal,
): Promise<ZstdFrame[]> {
  if (size === 0) throw new Error("Empty Zstandard archive.");
  const window = Buffer.alloc(ZSTD_HEADER_READ_BYTES);
  let windowStart = 0;
  let windowEnd = 0;
  const read = async (position: number, length: number): Promise<Buffer> => {
    if (position < windowStart || position + length > windowEnd) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(window, 0, window.length, position);
      windowStart = position;
      windowEnd = position + bytesRead;
      if (bytesRead < length) throw new Error("Truncated Zstandard archive.");
    }
    return window.subarray(position - windowStart, position - windowStart + length);
  };
  const frames: ZstdFrame[] = [];
  for (let position = 0; position < size;) {
    const start = position;
    const magic = (await read(position, 4)).readUInt32LE(0);
    if ((magic & 0xfffffff0) >>> 0 === ZSTD_SKIPPABLE_MAGIC) {
      position += 8 + (await read(position + 4, 4)).readUInt32LE(0);
    } else if (magic === ZSTD_FRAME_MAGIC) {
      const descriptor = (await read(position + 4, 1))[0]!;
      const singleSegment = (descriptor & 0x20) !== 0;
      const contentSizeFlag = descriptor >>> 6;
      position +=
        5 +
        (singleSegment ? 0 : 1) +
        ZSTD_DICTIONARY_ID_BYTES[descriptor & 3]! +
        (contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag);
      let emptyBlocks = 0;
      for (let last = false; !last;) {
        const block = (await read(position, 3)).readUIntLE(0, 3);
        const type = (block >>> 1) & 3;
        if (type === 3) throw new Error("Reserved Zstandard block type.");
        last = (block & 1) === 1;
        // A run-length block stores one byte, whatever size it expands to.
        position += 3 + (type === 1 ? 1 : block >>> 3);
        emptyBlocks = block === 0 ? emptyBlocks + 1 : 0;
        if (emptyBlocks === ZSTD_EMPTY_BLOCKS_BEFORE_SKIP) {
          position = await skipEmptyZstdBlocks(handle, position, signal);
          emptyBlocks = 0;
        }
      }
      if ((descriptor & 4) !== 0) position += 4;
      frames.push({ start, end: position });
    } else {
      throw new Error("Unknown Zstandard frame.");
    }
    if (position > size) throw new Error("Truncated Zstandard archive.");
  }
  return frames;
}

/**
 * Yields a frame's bytes in fresh buffers, because the decoder keeps a chunk past the next read.
 * A read stream per frame would leave a close listener on the shared handle for every frame.
 */
async function* readZstdFrame(
  handle: NodeFSP.FileHandle,
  frame: ZstdFrame,
): AsyncGenerator<Buffer> {
  for (let position = frame.start; position < frame.end;) {
    const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, frame.end - position));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
    // The file can shrink between the walk and this read.
    if (bytesRead === 0) throw new Error("Truncated Zstandard archive.");
    position += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

/**
 * Compressed snapshots cache a full parse; decoded byte offsets cannot resume the compressed
 * input. Each frame gets its own awaited pipeline: a composed stream raises a mid-stream decode
 * error outside the iterating loop, where nothing catches it.
 */
async function decodeZstdChunks(
  handle: NodeFSP.FileHandle,
  size: number,
  onChunk: (chunk: Buffer) => void,
  signal?: AbortSignal,
): Promise<void> {
  for (const frame of await readZstdFrames(handle, size, signal)) {
    await NodeStreamPromises.pipeline(
      readZstdFrame(handle, frame),
      NodeZlib.createZstdDecompress(),
      async (chunks: AsyncIterable<Buffer>) => {
        for await (const chunk of chunks) onChunk(chunk);
      },
    );
  }
}

const UNDERSCORE = 0x5f;
const MIN_UNDERSCORE_PROBES = 128;
const MIN_BYTES_PER_PROBE = 48;

type VisitMarker = (at: number) => number;
type MarkerSearch = (region: Buffer, visit: VisitMarker) => void;

function searchExact(needles: readonly Buffer[], region: Buffer, visit: VisitMarker, from: number) {
  if (needles.length === 1) {
    const needle = needles[0]!;
    while (from < region.length) {
      const at = region.indexOf(needle, from);
      if (at === -1) return;
      from = visit(at);
    }
    return;
  }
  const found = needles.map((needle) => region.indexOf(needle, from));
  while (from < region.length) {
    let first = -1;
    for (const at of found) if (at !== -1 && (first === -1 || at < first)) first = at;
    if (first === -1) return;
    from = visit(first);
    for (let index = 0; index < needles.length; index += 1) {
      const at = found[index]!;
      if (at !== -1 && at < from) found[index] = region.indexOf(needles[index]!, from);
    }
  }
}

function createMarkerSearch(markers: readonly [string, ...string[]]): MarkerSearch {
  const needles = markers.map((marker) => Buffer.from(marker));
  const byWord = new Map<number, Array<{ readonly needle: Buffer; readonly underscore: number }>>();
  for (const needle of needles) {
    const underscore = needle.indexOf(UNDERSCORE, 2);
    if (underscore === -1 || underscore + 2 > needle.length)
      return (region, visit) => searchExact(needles, region, visit, 0);
    const word = needle.readInt32LE(underscore - 2);
    byWord.set(word, [...(byWord.get(word) ?? []), { needle, underscore }]);
  }
  return (region, visit) => {
    let probes = 0;
    let from = 0;
    let at = region.indexOf(UNDERSCORE, 2);
    while (at !== -1 && at + 2 <= region.length) {
      probes += 1;
      if (probes >= MIN_UNDERSCORE_PROBES && at < probes * MIN_BYTES_PER_PROBE) {
        return searchExact(needles, region, visit, from);
      }
      let next = at + 1;
      const candidates = byWord.get(region.readInt32LE(at - 2));
      if (candidates !== undefined) {
        for (const { needle, underscore } of candidates) {
          const start = at - underscore;
          const end = start + needle.length;
          if (start < from || end > region.length || needle.compare(region, start, end) !== 0)
            continue;
          from = visit(start);
          next = from + 2;
          break;
        }
      }
      at = region.indexOf(UNDERSCORE, next);
    }
  };
}

interface CompiledFormatHelpers<State = unknown> {
  readonly decodeState: ((input: unknown) => Option.Option<State>) | undefined;
  readonly encodeState: ((input: State) => unknown) | undefined;
  readonly searchMarkers: MarkerSearch;
  readonly selectPath: (path: ReadonlyArray<string | number | null>) => boolean;
}

const formatHelpersCache = new WeakMap<object, CompiledFormatHelpers<never>>();

function formatHelpersFor<State>(
  format: TranscriptUsageFormat<State>,
): CompiledFormatHelpers<State> {
  const cached = formatHelpersCache.get(format) as CompiledFormatHelpers<State> | undefined;
  if (cached !== undefined) return cached;
  const codec = format.state;
  const encodeState = codec === undefined ? undefined : Schema.encodeSync(codec.schema);
  const created: CompiledFormatHelpers<State> = {
    decodeState: codec === undefined ? undefined : Schema.decodeUnknownOption(codec.schema),
    encodeState: encodeState === undefined ? undefined : (value) => encodeState(value),
    searchMarkers: createMarkerSearch(format.usageMarkers),
    selectPath: selectUsageFields(format.selectFields),
  };
  formatHelpersCache.set(format, created as unknown as CompiledFormatHelpers<never>);
  return created;
}

/** Returns null on read failure or abort; caching it as empty would hide usage until size/mtime changes. */
export async function readTranscriptRecords<State>(
  filePath: string,
  format: TranscriptUsageFormat<State>,
  resumeFrom?: TranscriptParsePosition,
  options?: {
    readonly streamingThresholdBytes?: number;
    readonly signal?: AbortSignal;
    readonly bufferPool?: Buffer[];
  },
): Promise<TranscriptParseResult | null> {
  const signal = options?.signal;
  if (signal?.aborted) return null;
  const streamingThresholdBytes = options?.streamingThresholdBytes ?? STREAMING_THRESHOLD_BYTES;
  const compressed = filePath.endsWith(".jsonl.zst");

  let buffer = options?.bufferPool?.pop() ?? Buffer.allocUnsafe(READ_CHUNK_BYTES);
  let handle: NodeFSP.FileHandle | undefined;
  try {
    handle = await NodeFSP.open(filePath, "r");
    const codec = format.state;
    const { decodeState, encodeState, searchMarkers, selectPath } = formatHelpersFor(format);
    let state = codec === undefined ? (undefined as State) : codec.initial();
    const stats = await handle.stat({ bigint: true });
    const fileId = `${stats.dev}:${stats.ino}`;
    let resumed = false;
    let start = 0;
    const savedState =
      resumeFrom === undefined || decodeState === undefined || resumeFrom.state === null
        ? Option.none()
        : (decodeState(resumeFrom.state) as Option.Option<State>);
    if (
      !compressed &&
      resumeFrom !== undefined &&
      resumeFrom.fileId === fileId &&
      resumeFrom.resumeOffset > 0 &&
      (codec === undefined || Option.isSome(savedState)) &&
      (await guardMatches(handle, resumeFrom))
    ) {
      if (Option.isSome(savedState)) state = savedState.value;
      start = resumeFrom.resumeOffset;
      resumed = true;
    }

    const toLineString = (lineBuffer: Buffer): string => {
      const content =
        lineBuffer.length > 0 && lineBuffer[lineBuffer.length - 1] === CARRIAGE_RETURN
          ? lineBuffer.subarray(0, -1)
          : lineBuffer;
      return content.toString("utf8");
    };

    const parseLines = (lines: Buffer, lineState: State, out: UsageRecord[]): void => {
      searchMarkers(lines, (at) => {
        const lineStart = lines.lastIndexOf(NEWLINE, at) + 1;
        const newlineIndex = lines.indexOf(NEWLINE, at);
        const lineEnd = newlineIndex === -1 ? lines.length : newlineIndex;
        const line = toLineString(lines.subarray(lineStart, lineEnd));
        for (const record of format.parseLine(line, lineState)) out.push(record);
        return lineEnd + 1;
      });
    };

    const records: UsageRecord[] = [];
    let resumeOffset = start;
    let scanOffset = start;
    let pendingBytes = 0;
    let streaming: ReturnType<typeof createTranscriptJsonReader> | undefined;
    let decoder: NodeStringDecoder.StringDecoder | undefined;

    const reserve = (bytes: number) => {
      const needed = pendingBytes + bytes;
      if (needed <= buffer.length) return;
      const capacity = Math.min(
        streamingThresholdBytes + READ_CHUNK_BYTES,
        Math.max(needed, buffer.length * 2),
      );
      const larger = Buffer.allocUnsafe(capacity);
      larger.set(buffer.subarray(0, pendingBytes));
      buffer = larger;
    };
    const append = (segment: Buffer) => {
      if (!streaming && pendingBytes + segment.length <= streamingThresholdBytes) {
        reserve(segment.length);
        buffer.set(segment, pendingBytes);
        pendingBytes += segment.length;
        return;
      }
      if (!streaming) {
        // Usage has no import-history budget; retain selected fields regardless of surrounding tool payload size.
        streaming = createTranscriptJsonReader(() => {}, selectPath, { maxDepth: Infinity });
        decoder = new NodeStringDecoder.StringDecoder("utf8");
        for (let offset = 0; offset < pendingBytes; offset += READ_CHUNK_BYTES) {
          const end = Math.min(offset + READ_CHUNK_BYTES, pendingBytes);
          streaming.write(decoder.write(buffer.subarray(offset, end)));
        }
        pendingBytes = 0;
      }
      streaming.write(decoder!.write(segment));
    };
    const finish = (lineState: State, out: UsageRecord[]) => {
      if (streaming) {
        streaming.write(decoder!.end());
        const projected = streaming.finish();
        for (const record of format.parseProjected(projected, lineState)) out.push(record);
      } else if (pendingBytes > 0) {
        parseLines(buffer.subarray(0, pendingBytes), lineState, out);
      }
      pendingBytes = 0;
      streaming = undefined;
      decoder = undefined;
    };
    const consume = (chunk: Buffer) => {
      signal?.throwIfAborted();
      const firstNewline = chunk.indexOf(NEWLINE);
      if (firstNewline === -1) {
        append(chunk);
      } else {
        let linesStart = 0;
        if (streaming || pendingBytes > 0) {
          append(chunk.subarray(0, firstNewline));
          finish(state, records);
          linesStart = firstNewline + 1;
        }
        const linesEnd = chunk.lastIndexOf(NEWLINE) + 1;
        if (linesStart < linesEnd) parseLines(chunk.subarray(linesStart, linesEnd), state, records);
        resumeOffset = scanOffset + linesEnd;
        if (linesEnd < chunk.length) append(chunk.subarray(linesEnd));
      }
      scanOffset += chunk.length;
    };
    if (compressed) {
      await decodeZstdChunks(handle, Number(stats.size), consume, signal);
    } else {
      for (;;) {
        reserve(READ_CHUNK_BYTES);
        const offset = pendingBytes;
        const { bytesRead } = await handle.read(buffer, offset, READ_CHUNK_BYTES, scanOffset);
        if (bytesRead === 0) break;
        consume(buffer.subarray(offset, offset + bytesRead));
      }
    }

    // Parse unfinished tails against copied state so the next scan can replay from resumeOffset.
    const encodedState = encodeState === undefined ? null : encodeState(state);
    const tailRecords: UsageRecord[] = [];
    const tailState =
      decodeState === undefined ? state : (Option.getOrThrow(decodeState(encodedState)) as State);
    finish(tailState, tailRecords);

    const guardLength = compressed ? 0 : Math.min(GUARD_LENGTH, resumeOffset);
    let guardHash = 0;
    if (guardLength > 0) {
      const window = Buffer.alloc(guardLength);
      await handle.read(window, 0, guardLength, resumeOffset - guardLength);
      guardHash = fnv1a(window);
    }

    return {
      records,
      tailRecords,
      malformedRecords: format.readMalformedRecords?.(tailState) ?? [],
      position: {
        fileId,
        resumeOffset: compressed ? 0 : resumeOffset,
        guardLength,
        guardHash,
        state: encodedState,
      },
      resumed,
    };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
    options?.bufferPool?.push(buffer);
  }
}
