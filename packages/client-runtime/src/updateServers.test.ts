import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  type ExecutionEnvironmentCapabilities,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts/environment";
import { describe, expect, it } from "vite-plus/test";

import {
  serverUpdatesKey,
  updateServers,
  updateServersResultText,
  type UpdatableMachine,
} from "./updateServers.ts";

function machine(
  id: string,
  serverVersion: string,
  overrides: Partial<UpdatableMachine> & {
    readonly capabilities?: ExecutionEnvironmentCapabilities;
  } = {},
): UpdatableMachine {
  const { capabilities = { serverSelfUpdate: "boot-service" }, ...rest } = overrides;
  const environmentId = EnvironmentId.make(id);
  return {
    environmentId,
    label: id,
    serverConfig: {
      environment: {
        environmentId,
        label: id,
        platform: { os: "linux", arch: "x64" },
        orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
        serverVersion,
        capabilities,
      },
    },
    connected: true,
    canMaintain: true,
    updateState: { status: "idle" },
    ...rest,
  };
}

describe("updateServers", () => {
  it("refreshes the update offer when a machine changes capabilities at the same version", () => {
    const key = (capabilities: ExecutionEnvironmentCapabilities) =>
      serverUpdatesKey([machine("local", "2.0.0", { capabilities })]);
    expect(key({})).not.toBe(key({ serverSelfUpdate: "boot-service" }));
    expect(key({ serverSelfUpdate: "desktop-managed" })).not.toBe(
      key({ serverSelfUpdate: "desktop-managed", desktopAppUpdate: true }),
    );
  });

  it("moves each server along its own channel and reports the ones it could not update", async () => {
    const newest: Record<string, string | null> = {
      "2.0.0": "2.1.0",
      "2.1.0": null,
      "2.2.0-nightly.20261201.1": "2.2.0-nightly.20261202.1",
    };
    const asked: string[][] = [];
    const result = await updateServers(
      [
        machine("stable", "2.0.0"),
        machine("nightly", "2.2.0-nightly.20261201.1"),
        machine("current", "2.1.0"),
        machine("offline", "2.0.0", { connected: false }),
        machine("manual", "2.0.0", { capabilities: {} }),
        machine("viewer", "2.0.0", { canMaintain: false }),
        machine("fails", "2.0.0"),
        machine("raced", "2.0.0"),
      ],
      {
        findUpdate: async (version) => newest[version] ?? null,
        confirm: async (servers) => {
          asked.push(servers.map(({ label, targetVersion }) => `${label} ${targetVersion}`));
          return true;
        },
        runningVersion: (environmentId) => (environmentId === "raced" ? "2.1.0" : "2.0.0"),
        update: async ({ label }) =>
          label === "fails" || label === "raced" ? "not a newer version" : null,
        errorText: String,
      },
    );

    expect(asked.map((servers) => servers.toSorted())).toEqual([
      ["fails 2.1.0", "nightly 2.2.0-nightly.20261202.1", "raced 2.1.0", "stable 2.1.0"],
    ]);
    expect(result?.updated).toBe(2);
    expect(updateServersResultText(result!)).toMatchObject({
      summary: "Updated 2 servers.",
      problem: "3 servers were not updated",
    });
    expect(result?.issues.map(({ label }) => label).toSorted()).toEqual([
      "fails",
      "manual",
      "viewer",
    ]);
  });
});
