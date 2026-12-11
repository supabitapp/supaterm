import type { IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import { spawnIrohHelper } from "@supaterm/shared/iroh/helperProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as IrohBinary from "./IrohBinary.ts";

export class IrohUnavailableError extends Schema.TaggedError<IrohUnavailableError>()(
  "IrohUnavailableError",
  {
    reason: Schema.Literals(["binary-missing", "unsupported-platform", "helper-failed"]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "binary-missing":
        return "The transport helper is not installed.";
      case "unsupported-platform":
        return "The transport helper does not run on this platform.";
      case "helper-failed":
        return "The transport helper stopped or did not answer.";
    }
  }
}

export class IrohHelper extends Context.Service<
  IrohHelper,
  {
    /** The running helper. It starts on first use and is replaced after it exits. */
    readonly client: Effect.Effect<IrohHelperClient, IrohUnavailableError>;
  }
>()("supaterm/iroh/IrohHelper") {}

export const layer = Layer.effect(
  IrohHelper,
  Effect.gen(function* () {
    const binary = yield* IrohBinary.IrohBinary;
    const lock = yield* Semaphore.make(1);
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    let current: IrohHelperClient | undefined;
    yield* Effect.addFinalizer(() => Effect.sync(() => current?.stop()));

    const client = Effect.gen(function* () {
      if (current !== undefined) return current;
      const resolution = yield* binary.resolve;
      if (resolution._tag !== "Found") {
        return yield* new IrohUnavailableError({
          reason: resolution._tag === "Missing" ? "binary-missing" : "unsupported-platform",
        });
      }
      const spawned = spawnIrohHelper({
        binaryPath: resolution.path,
        log: (line) => runFork(Effect.logDebug("Transport helper", { line })),
      });
      void spawned.exited.then(() => {
        if (current === spawned) current = undefined;
      });
      current = spawned;
      return spawned;
    }).pipe(lock.withPermit);

    return IrohHelper.of({ client });
  }),
).pipe(Layer.provide(IrohBinary.layer));
