import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId, ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { ServerConfig, ServerProvider } from "@supaterm/contracts/server";
import { describe, expect, it } from "@effect/vitest";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createThreadListEnvironmentsAtom } from "./thread-list-environments";

const ID = EnvironmentId.make("one");
const OTHER_ID = EnvironmentId.make("two");
const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-09-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};
const config = {
  providers: [provider],
  environment: { capabilities: {}, platform: { machine: "laptop" } },
  settings: {},
} as unknown as ServerConfig;

function harness() {
  const registry = AtomRegistry.make();
  const configs = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
    new Map([
      [ID, config],
      [OTHER_ID, config],
    ]),
  );
  const list = createThreadListEnvironmentsAtom(configs, Atom.make([ID, OTHER_ID]));
  let sourceNotifications = 0;
  let listNotifications = 0;
  registry.subscribe(configs, () => sourceNotifications++);
  registry.subscribe(list, () => listNotifications++);
  registry.get(list);
  sourceNotifications = 0;
  listNotifications = 0;
  return {
    registry,
    configs,
    list,
    read: () => registry.get(list),
    write: (next: ServerConfig) =>
      registry.set(
        configs,
        new Map([
          [ID, next],
          [OTHER_ID, config],
        ]),
      ),
    notifications: () => ({ source: sourceNotifications, list: listNotifications }),
  };
}

describe("thread list environment projection", () => {
  it("tracks loaded environments for thread actions", () => {
    const h = harness();
    try {
      expect([...h.read().loadedEnvironmentIds]).toEqual([ID, OTHER_ID]);
      h.registry.set(h.configs, new Map([[ID, config]]));
      expect([...h.read().loadedEnvironmentIds]).toEqual([ID]);
      h.registry.set(h.configs, new Map());
      expect(h.read().loadedEnvironmentIds.size).toBe(0);
    } finally {
      h.registry.dispose();
    }
  });
  it("keeps unaffected collections stable as 12 hosts connect one at a time", () => {
    const hostIds = Array.from({ length: 12 }, (_, index) =>
      EnvironmentId.make(`host-${String(index + 1).padStart(2, "0")}`),
    );
    const configFor = (index: number, checkedAt = "2026-01-01T00:00:00.000Z") =>
      ({
        providers: [{ ...provider, displayName: `Codex ${index + 1}`, checkedAt }],
        environment: {
          capabilities: {},
          platform: { machine: index % 3 === 0 ? "desktop" : "laptop" },
        },
        settings: { snoozePresets: [{ kind: "after", minutes: 60 }] },
      }) as unknown as ServerConfig;
    const configs = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
      new Map(hostIds.map((id, index) => [id, configFor(index)])),
    );
    const connected = Atom.make<ReadonlyArray<EnvironmentId>>([]);
    const list = createThreadListEnvironmentsAtom(configs, connected);
    const registry = AtomRegistry.make();
    registry.mount(list);
    try {
      const initial = registry.get(list);
      expect(initial.reorderEnvironmentIds.size).toBe(0);
      let previous = initial;
      for (let index = 0; index < hostIds.length; index += 1) {
        const hostId = hostIds[index]!;
        if (index >= 6) {
          const refreshed = new Map(registry.get(configs));
          refreshed.set(
            hostId,
            configFor(index, `2026-01-01T00:00:${String(index).padStart(2, "0")}.000Z`),
          );
          registry.set(configs, refreshed);
        }
        registry.set(connected, hostIds.slice(0, index + 1));

        const current = registry.get(list);
        expect(current.providersByEnvironmentId).toBe(initial.providersByEnvironmentId);
        expect(current.machineByEnvironmentId).toBe(initial.machineByEnvironmentId);
        expect(current.loadedEnvironmentIds).toBe(initial.loadedEnvironmentIds);
        expect(current.snoozePresetsByEnvironmentId).toBe(initial.snoozePresetsByEnvironmentId);
        expect(current.reorderEnvironmentIds).not.toBe(previous.reorderEnvironmentIds);
        expect(current.reorderEnvironmentIds.size).toBe(index + 1);
        previous = current;
      }

      // Connecting an environment without a loaded config or pushing volatile-only fields is a no-op.
      registry.set(connected, [...hostIds, EnvironmentId.make("host-unknown")]);
      expect(registry.get(list)).toBe(previous);
      const volatileConfigs = new Map(registry.get(configs));
      volatileConfigs.set(hostIds[0]!, configFor(0, "2026-01-01T00:05:00.000Z"));
      registry.set(configs, volatileConfigs);
      expect(registry.get(list)).toBe(previous);
    } finally {
      registry.dispose();
    }
  });
});
