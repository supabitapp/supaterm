import type { ServerConfig } from "@supaterm/contracts/server";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import {
  environmentListLine,
  environmentPageLine,
  environmentUpdateView,
} from "./environmentPage.ts";

it("keeps ordinary retries quiet without hiding a server error during the same retry phase", () => {
  const entry = { enabled: true };
  const connection = { phase: "reconnecting", error: "Socket closed" } as const;
  const retrying = { entry, connection };
  const offline = { text: "Reconnecting", tone: "muted" };
  expect(environmentListLine(retrying, null)).toEqual(offline);
  expect(environmentPageLine(retrying, null, 15)).toEqual(offline);

  const failed = {
    entry,
    connection: { ...connection, error: "Server error", isError: true as const },
  };
  expect(environmentListLine(failed, null).tone).toBe("danger");
  expect(environmentPageLine(failed, null, 15).tone).toBe("danger");
});

const view = (over: Partial<Parameters<typeof environmentUpdateView>[0]>, refused = false) =>
  environmentUpdateView({
    config: {
      environment: { serverVersion: "0.1.17", capabilities: { serverSelfUpdate: "boot-service" } },
      ...(refused
        ? { refusedUpdates: [{ targetVersion: "0.1.19", reason: "Its disk is full." }] }
        : {}),
    } as unknown as ServerConfig,
    connected: true,
    outdated: false,
    check: { fromVersion: "0.1.17", targetVersion: "0.1.19" },
    checking: false,
    checkError: null,
    update: { status: "idle" },
    accessNote: null,
    ...over,
  });

it("offers an update only where the server can take it, and always asks for one when it must", () => {
  expect(view({}).offer).toMatchObject({ kind: "install", targetVersion: "0.1.19" });
  expect(view({}, true).offer).toMatchObject({ kind: "blocked", problem: "Its disk is full." });
  expect(view({ check: { fromVersion: "0.1.16", targetVersion: "0.1.17" } }).offer).toBeNull();
  expect(view({ connected: false }).offer).toBeNull();
  expect(
    view({
      config: {
        environment: {
          serverVersion: "0.1.17",
          capabilities: { serverSelfUpdate: "boot-service" },
        },
        managedPolicy: { organization: "Acme", limits: { updates: { allowNightly: false } } },
      } as unknown as ServerConfig,
      check: { fromVersion: "0.1.17", targetVersion: "0.1.19-nightly.20261229.1" },
    }).offer?.kind,
  ).toBe("blocked");
  const nightly = view({
    config: {
      environment: {
        serverVersion: "0.1.19-nightly.20261228.3",
        capabilities: { serverSelfUpdate: "boot-service" },
      },
    } as unknown as ServerConfig,
    check: {
      fromVersion: "0.1.19-nightly.20261228.3",
      targetVersion: "0.1.19-nightly.20261229.6",
    },
  });
  expect(nightly).toMatchObject({
    version: "0.1.19 nightly",
    note: { text: "0.1.19-nightly.20261228.3" },
    offer: { title: "Update to 0.1.19 nightly", line: "A newer build of this version" },
  });
  expect(view({ accessNote: "No permission." }).offer?.kind).toBe("blocked");
  expect(
    view({
      config: {
        environment: {
          serverVersion: "0.1.17",
          capabilities: { serverSelfUpdate: "boot-service" },
        },
        managedPolicy: { organization: "Acme", limits: { updates: { mode: "off" } } },
      } as unknown as ServerConfig,
      connected: false,
      outdated: true,
    }).offer,
  ).toBeNull();
  expect(view({ config: null, connected: false, outdated: true, check: null }).offer?.kind).toBe(
    "required",
  );
  expect(view({ config: null, connected: false, outdated: true }).offer?.kind).toBe("install");
});

it("calls the tunnel of a machine on the LAN ready only once Supaterm Connect says so", () => {
  const environmentId = EnvironmentId.make("machine");
  const routeTo = (target: ConnectionTarget) => ({ target, profile: Option.none() });
  const tunnel = routeTo(new RelayConnectionTarget({ environmentId, label: "Machine" }));
  const lan = (connectionId: string) =>
    routeTo(new BearerConnectionTarget({ environmentId, label: "Machine", connectionId }));
  const status = (
    route: ReturnType<typeof routeTo>,
    relayStatus: "online" | "offline" | null,
    active = lan("lan"),
  ) =>
    connectionRouteStatus(route, {
      enabled: true,
      connected: true,
      active,
      refusedRouteIds: [],
      failure: null,
      relayStatus,
    })?.text ?? null;
  expect(status(tunnel, null)).toBeNull();
  expect(status(tunnel, "offline")).toBe("Offline");
  expect(status(tunnel, "online")).toBe("Ready");
  // Its own connection says enough, and another address is not Supaterm Connect's to judge.
  expect(status(tunnel, null, tunnel)).toBe("In use");
  expect(status(lan("other"), null)).toBe("Ready");

  // A page asks about the tunnel only then.
  const saved = { ...lan("lan"), enabled: true, alternateRoutes: [tunnel] };
  expect(isReachedPastTunnel(saved, lan("lan"))).toBe(true);
  expect(isReachedPastTunnel(saved, tunnel)).toBe(false);
  expect(isReachedPastTunnel(saved, null)).toBe(false);
  expect(isReachedPastTunnel({ ...lan("lan"), enabled: true }, lan("lan"))).toBe(false);
});
