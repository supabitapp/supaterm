import { expect, it } from "@effect/vitest";
import { DEFAULT_IROH_LOOKUP_URL } from "@supaterm/contracts";
import { createIrohHelperClient } from "@supaterm/shared/iroh/helperClient";
import type { IrohCommand } from "@supaterm/shared/iroh/protocol";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ElectronPowerMonitor from "../electron/ElectronPowerMonitor.ts";
import * as DesktopIrohHelper from "./DesktopIrohHelper.ts";

/** Helper processes that start unless told to refuse, recorded in the order they were spawned. */
function processes(options: { readonly refuseFirstStart?: boolean } = {}) {
  const spawned: Array<{ readonly commands: Array<IrohCommand>; readonly exit: () => void }> = [];
  const spawn = () =>
    createIrohHelperClient(
      ({ onEvent, onExit }) => {
        const index = spawned.length;
        const commands: Array<IrohCommand> = [];
        spawned.push({ commands, exit: onExit });
        return {
          send: (command) => {
            commands.push(command);
            if (command.type !== "start") return;
            if (options.refuseFirstStart && index === 0)
              onEvent({ type: "error", command: "start", message: "no network" });
            else onEvent({ type: "ready", endpointId: "ab".repeat(32) });
          },
          close: onExit,
        };
      },
      () => "id",
    );
  return { spawned, spawn };
}

function monitor() {
  const wake: Array<() => void> = [];
  const layer = Layer.mock(ElectronPowerMonitor.ElectronPowerMonitor, {
    onSimpleEvent: (_name, listener) => Effect.sync(() => void wake.push(listener)),
  });
  return { wake, layer };
}
const powerMonitor = monitor().layer;

it.effect("starts the helper on first use, shares it, and replaces it after it exits", () =>
  Effect.gen(function* () {
    const { spawned, spawn } = processes();
    const helper = yield* DesktopIrohHelper.make("/app/iroh/supaterm-iroh", spawn);
    expect([helper.available, spawned.length]).toEqual([true, 0]);
    const first = yield* helper.start(["https://a.example/"]);
    expect(yield* helper.start(["https://b.example/"])).toBe(first);
    spawned[0]!.exit();
    yield* Effect.promise(() => first.exited);
    expect(yield* helper.start(["https://b.example/"])).not.toBe(first);
    expect(spawned.map(({ commands }) => commands)).toEqual([
      [{ type: "start", relayUrls: ["https://a.example/"], lookupUrl: DEFAULT_IROH_LOOKUP_URL }],
      [{ type: "start", relayUrls: ["https://b.example/"], lookupUrl: DEFAULT_IROH_LOOKUP_URL }],
    ]);
  }).pipe(Effect.provide(powerMonitor)),
);

it.effect("stops a helper that cannot start and spawns another on the next use", () =>
  Effect.gen(function* () {
    const { spawned, spawn } = processes({ refuseFirstStart: true });
    const helper = yield* DesktopIrohHelper.make("/app/iroh/supaterm-iroh", spawn);
    const failed = yield* helper.start(["https://a.example/"]).pipe(Effect.flip);
    expect(failed.reason).toBe("helper-failed");
    expect(spawned[0]!.commands.at(-1)).toEqual({ type: "stop" });
    yield* helper.start(["https://a.example/"]);
    expect(spawned).toHaveLength(2);
  }).pipe(Effect.provide(powerMonitor)),
);

it.effect("has no helper to offer when the build ships no binary", () =>
  Effect.gen(function* () {
    const { spawned, spawn } = processes();
    const helper = yield* DesktopIrohHelper.make(undefined, spawn);
    const failed = yield* helper.start(["https://a.example/"]).pipe(Effect.flip);
    expect([helper.available, failed.reason, spawned.length]).toEqual([false, "binary-missing", 0]);
  }).pipe(Effect.provide(powerMonitor)),
);

it.effect("tells a running helper that the machine woke on what may be another network", () => {
  const { wake, layer } = monitor();
  return Effect.gen(function* () {
    const { spawned, spawn } = processes();
    const helper = yield* DesktopIrohHelper.make("/app/iroh/supaterm-iroh", spawn);
    for (const listener of wake) listener();
    yield* helper.start(["https://a.example/"]);
    for (const listener of wake) listener();
    expect(spawned[0]!.commands.map(({ type }) => type)).toEqual(["start", "network.change"]);
  }).pipe(Effect.provide(layer));
});
