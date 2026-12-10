import * as HostProcess from "@supaterm/shared/HostProcess";
import type { IrohRoute } from "@supaterm/shared/iroh/chooser";
import type { IrohDial, IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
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
    /** Opens a loopback doorway to the host with this endpoint id. */
    readonly dial: (
      endpointId: string,
      route: IrohRoute,
    ) => Effect.Effect<IrohDial, IrohUnavailableError>;
  }
>()("supaterm/iroh/IrohHelper") {}

export const make = Effect.fn("IrohHelper.make")(function* (
  spawn: (binaryPath: string) => IrohHelperClient,
) {
  const binary = yield* IrohBinary.IrohBinary;
  const lock = yield* Semaphore.make(1);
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
    const spawned = spawn(resolution.path);
    void spawned.exited.then(() => {
      if (current === spawned) current = undefined;
    });
    current = spawned;
    return spawned;
  }).pipe(lock.withPermit);

  // The dialing endpoint makes its home on the relay of the first host it
  // reaches, so it never talks to a relay nobody here chose.
  const dial: IrohHelper["Service"]["dial"] = Effect.fn("IrohHelper.dial")(
    function* (endpointId, route) {
      const helper = yield* client;
      return yield* Effect.tryPromise({
        try: async () => {
          await helper.start(route.relayUrl);
          return helper.dial({ endpointId, ...route });
        },
        catch: (cause) => new IrohUnavailableError({ reason: "helper-failed", cause }),
      });
    },
  );

  return IrohHelper.of({ client, dial });
});

export const layer = Layer.effect(
  IrohHelper,
  Effect.gen(function* () {
    const environment = yield* HostProcess.Environment;
    const logFilter = environment.SUPATERM_IROH_LOG;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    return yield* make((binaryPath) =>
      spawnIrohHelper({
        binaryPath,
        ...(logFilter === undefined ? {} : { logFilter }),
        log: (line) => runFork(Effect.logDebug("Transport helper", { line })),
      }),
    );
  }),
).pipe(Layer.provide(IrohBinary.layer));
