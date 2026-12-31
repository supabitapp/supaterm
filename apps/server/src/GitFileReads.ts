import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

const poolSize = Number(HostProcess.Environment.defaultValue().UV_THREADPOOL_SIZE ?? 4);
const slots = Semaphore.makeUnsafe(Number.isInteger(poolSize) ? Math.max(1, poolSize - 1) : 3);

export const layer = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const readGitFile = Effect.fnUntraced(
      function* (file: string) {
        const handle = yield* fs.open(file);
        return yield* Stream.fromEffectRepeat(
          Effect.uninterruptible(handle.readAlloc(64 * 1024)),
        ).pipe(
          Stream.takeWhile(Option.isSome),
          Stream.map((chunk) => chunk.value),
          Stream.mkUint8Array,
        );
      },
      Effect.scoped,
      slots.withPermit,
    );
    return FileSystem.make({
      ...fs,
      readFile: (file) => {
        if (path.basename(file) !== ".git") return fs.readFile(file);
        return Effect.acquireUseRelease(
          Effect.forkDetach(readGitFile(file), { startImmediately: true }),
          Fiber.join,
          (fiber) => Effect.sync(() => fiber.interruptUnsafe()),
        );
      },
    });
  }),
);
