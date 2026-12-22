import * as NodeModule from "node:module";

// malloc.h parameter numbers.
const M_TRIM_THRESHOLD = -1;
const M_MMAP_THRESHOLD = -3;
const M_ARENA_MAX = -8;
const THRESHOLD_BYTES = 128 * 1024;

// A single-executable server resolves packages on disk only through `require`.
const requireForFfi = NodeModule.createRequire(import.meta.url);

/**
 * glibc gives each thread its own arena and stops returning large freed blocks once it has seen
 * one, so V8's and SQLite's threads keep their peak. Call before other threads start: glibc fixes
 * its arena limit at the ninth arena and ignores later changes. Set in-process because agents
 * would inherit the MALLOC_* variables. Allocators without mallopt keep their defaults.
 */
export function limitMallocRetention(): void {
  try {
    const { DataType, load, open } = requireForFfi("ffi-rs") as typeof import("ffi-rs");
    const library = "supaterm-libc";
    open({ library, path: "libc.so.6" });
    for (const setting of [
      [M_ARENA_MAX, 2],
      [M_MMAP_THRESHOLD, THRESHOLD_BYTES],
      [M_TRIM_THRESHOLD, THRESHOLD_BYTES],
    ]) {
      load({
        library,
        funcName: "mallopt",
        retType: DataType.I32,
        paramsType: [DataType.I32, DataType.I32],
        paramsValue: setting,
      });
    }
  } catch {}
}
