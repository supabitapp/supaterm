import {
  structuredPatch as jsStructuredPatch,
  type StructuredPatch,
  type StructuredPatchHunk,
} from "diff";

import { LINE_DIFF_WASM } from "./wasm.generated.ts";

interface LineDiffExports {
  readonly memory: WebAssembly.Memory;
  readonly blood_alloc: (size: number, align: number) => number;
  readonly blood_free: (pointer: number, size: number) => void;
  readonly supaterm_line_diff: (
    oldPointer: number,
    oldLength: number,
    newPointer: number,
    newLength: number,
    context: number,
    outPointer: number,
    outCapacity: number,
  ) => bigint;
}

interface LineDiff {
  readonly edits: number;
  readonly hunks: StructuredPatchHunk[];
}

const RESULT_HEADER_BYTES = 16;
const HUNK_HEADER = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let compiled: WebAssembly.Module | undefined;
// Reused because Node frees discarded WebAssembly memories too slowly: a new one per large diff
// reaches gigabytes.
let instance: LineDiffExports | undefined;

function lineDiffExports(): LineDiffExports {
  compiled ??= new WebAssembly.Module(Buffer.from(LINE_DIFF_WASM, "base64"));
  instance ??= new WebAssembly.Instance(compiled).exports as unknown as LineDiffExports;
  return instance;
}

function parseHunks(patch: string): StructuredPatchHunk[] {
  const lines = patch.split("\n");
  const hunks: StructuredPatchHunk[] = [];
  let at = 0;
  while (at < lines.length - 1) {
    const header = HUNK_HEADER.exec(lines[at] ?? "");
    if (header === null) throw new Error(`Line diff returned an unreadable hunk at line ${at}.`);
    const [oldStart = 0, oldLines = 0, newStart = 0, newLines = 0] = header.slice(1).map(Number);
    const start = ++at;
    let oldLeft = oldLines;
    let newLeft = newLines;
    for (; oldLeft > 0 || newLeft > 0 || lines[at]?.startsWith("\\"); at++) {
      const kind = lines[at]?.[0];
      if (kind === undefined) throw new Error("Line diff returned a short hunk.");
      if (kind === " " || kind === "-") oldLeft--;
      if (kind === " " || kind === "+") newLeft--;
    }
    hunks.push({
      // A patch numbers an empty range from the line before it; the structure does not.
      oldStart: oldLines === 0 ? oldStart + 1 : oldStart,
      oldLines,
      newStart: newLines === 0 ? newStart + 1 : newStart,
      newLines,
      lines: lines.slice(start, at),
    });
  }
  return hunks;
}

function lineDiff(oldText: string, newText: string, context: number): LineDiff {
  const wasm = lineDiffExports();
  const allocated: Array<readonly [pointer: number, size: number]> = [];
  const allocate = (size: number) => {
    const pointer = wasm.blood_alloc(size, 16) >>> 0;
    if (pointer === 0) throw new Error(`Line diff could not allocate ${size} bytes.`);
    allocated.push([pointer, size]);
    return pointer;
  };
  const write = (text: string) => {
    const size = Math.max(1, text.length * 3);
    const pointer = allocate(size);
    const { written } = encoder.encodeInto(text, new Uint8Array(wasm.memory.buffer, pointer, size));
    return [pointer, written] as const;
  };
  const before = write(oldText);
  const after = write(newText);
  const diffInto = (capacity: number) => {
    const pointer = allocate(capacity);
    const length = Number(wasm.supaterm_line_diff(...before, ...after, context, pointer, capacity));
    if (length < RESULT_HEADER_BYTES) throw new Error(`Line diff failed with ${length}.`);
    return [pointer, length] as const;
  };
  const guess = 64 * 1024;
  let [pointer, length] = diffInto(guess);
  if (length > guess) [pointer, length] = diffInto(length);
  const counts = new DataView(wasm.memory.buffer, pointer, RESULT_HEADER_BYTES);
  const patch = decoder.decode(
    new Uint8Array(wasm.memory.buffer, pointer + RESULT_HEADER_BYTES, length - RESULT_HEADER_BYTES),
  );
  const result = {
    edits: counts.getUint32(0, true) + counts.getUint32(4, true),
    hunks: parseHunks(patch),
  };
  for (const [allocation, size] of allocated) wasm.blood_free(allocation, size);
  return result;
}

interface LineDiffLimits {
  readonly context?: number;
  readonly maxEditLength?: number;
  readonly timeout?: number;
}

/** jsdiff's `structuredPatch`. Undefined when the texts differ by more than `maxEditLength` lines. */
export function structuredPatch(
  oldFileName: string,
  newFileName: string,
  oldText: string,
  newText: string,
): StructuredPatch;
export function structuredPatch(
  oldFileName: string,
  newFileName: string,
  oldText: string,
  newText: string,
  limits: LineDiffLimits,
): StructuredPatch | undefined;
export function structuredPatch(
  oldFileName: string,
  newFileName: string,
  oldText: string,
  newText: string,
  limits: LineDiffLimits = {},
): StructuredPatch | undefined {
  const { context = 4, maxEditLength = Number.POSITIVE_INFINITY, timeout } = limits;
  const patch = (hunks: StructuredPatchHunk[]): StructuredPatch => ({
    oldFileName,
    newFileName,
    oldHeader: undefined,
    newHeader: undefined,
    hunks,
  });
  if (oldText === newText) return patch([]);
  // UTF-8 turns every lone surrogate into U+FFFD, which can hide a change.
  if (oldText.isWellFormed() && newText.isWellFormed()) {
    try {
      const { edits, hunks } = lineDiff(oldText, newText, context);
      return edits > maxEditLength ? undefined : patch(hunks);
    } catch {
      // A trap leaves the instance's memory in an unknown state.
      instance = undefined;
    }
  }
  return jsStructuredPatch(oldFileName, newFileName, oldText, newText, undefined, undefined, {
    context,
    maxEditLength,
    ...(timeout === undefined ? {} : { timeout }),
  });
}
