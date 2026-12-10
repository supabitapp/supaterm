import type { IrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import { spawnIrohHelper } from "@supaterm/shared/iroh/helperProcess";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";

export class DesktopIrohHelperError extends Schema.TaggedError<DesktopIrohHelperError>()(
  "DesktopIrohHelperError",
  {
    reason: Schema.Literals(["binary-missing", "helper-failed"]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "binary-missing"
      ? "The transport helper is not installed."
      : "The transport helper stopped or did not answer.";
  }
}

export class DesktopIrohHelper extends Context.Service<
  DesktopIrohHelper,
  {
    /** False when this build ships no helper, so relay routes stay on the legacy transport. */
    readonly available: boolean;
    /**
     * The running helper. It starts on first use, with `relayUrl` as its own
     * relay, and is replaced after it exits.
     */
    readonly start: (relayUrl: string) => Effect.Effect<IrohHelperClient, DesktopIrohHelperError>;
  }
>()("@supaterm/desktop/relay/DesktopIrohHelper") {}

export const make = Effect.fn("DesktopIrohHelper.make")(function* (
  binaryPath: string | undefined,
  spawn: (binaryPath: string) => IrohHelperClient,
) {
  const lock = yield* Semaphore.make(1);
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  let current: IrohHelperClient | undefined;
  yield* Effect.addFinalizer(() => Effect.sync(() => current?.stop()));
  // Sleep can hide a network change, and the helper's sockets belong to the old network.
  yield* powerMonitor.onSimpleEvent("resume", () => current?.networkChanged());

  const start = Effect.fn("DesktopIrohHelper.start")(function* (relayUrl: string) {
    if (current !== undefined) return current;
    if (binaryPath === undefined)
      return yield* new DesktopIrohHelperError({ reason: "binary-missing" });
    const spawned = spawn(binaryPath);
    void spawned.exited.then(() => {
      if (current === spawned) current = undefined;
    });
    yield* Effect.tryPromise({
      try: () => spawned.start(relayUrl),
      catch: (cause) => new DesktopIrohHelperError({ reason: "helper-failed", cause }),
    }).pipe(Effect.tapError(() => Effect.sync(() => spawned.stop())));
    current = spawned;
    return spawned;
  }, lock.withPermit);

  return DesktopIrohHelper.of({ available: binaryPath !== undefined, start });
});

export const layer = Layer.effect(
  DesktopIrohHelper,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const fileSystem = yield* FileSystem.FileSystem;
    const logFilter = (yield* HostProcess.Environment).SUPATERM_IROH_LOG;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const name = environment.platform === "win32" ? "supaterm-iroh.exe" : "supaterm-iroh";
    const bundled = environment.isPackaged
      ? environment.path.join(environment.resourcesPath, "iroh", name)
      : environment.path.join(environment.rootDir, "native", "iroh", "target", "release", name);
    const exists = yield* fileSystem.exists(bundled).pipe(Effect.orElseSucceed(() => false));
    return yield* make(exists ? bundled : undefined, (binaryPath) =>
      spawnIrohHelper({
        binaryPath,
        ...(logFilter === undefined ? {} : { logFilter }),
        log: (line) => runFork(Effect.logDebug("Transport helper", { line })),
      }),
    );
  }),
);
