import * as NodeModule from "node:module";

import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

class MallocLimitsError extends Schema.TaggedError<MallocLimitsError>()("MallocLimitsError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Could not limit the memory malloc retains.";
  }
}

// malloc.h parameter numbers.
const M_TRIM_THRESHOLD = -1;
const M_MMAP_THRESHOLD = -3;
const M_ARENA_MAX = -8;
const THRESHOLD_BYTES = 128 * 1024;

// A single-executable server resolves packages on disk only through `require`.
const requireForFfi = NodeModule.createRequire(import.meta.url);

/**
 * glibc gives each thread its own arena and stops returning large freed blocks once it has seen
 * one, so V8's and SQLite's threads keep their peak. Set in-process because agents would inherit
 * the MALLOC_* variables. Other allocators have no mallopt and keep their defaults.
 */
export const limitMallocRetention = Effect.gen(function* () {
  if ((yield* HostProcess.Platform) !== "linux") return;
  yield* Effect.try({
    try: () => {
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
    },
    catch: (cause) => new MallocLimitsError({ cause }),
  }).pipe(Effect.catch((error) => Effect.logDebug(error.message, { cause: error.cause })));
});
