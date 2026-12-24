import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { projectWorkspaceState, type WorkspaceEnvironment } from "../../state/workspaceModel";
import { workspaceConnectionStatusPresentation } from "./workspace-connection-status";

function workspace(input: {
  readonly connectionState: WorkspaceEnvironment["connectionState"];
  readonly synchronizing?: boolean;
  readonly offline?: boolean;
}) {
  const synchronizing = input.synchronizing ?? false;
  return projectWorkspaceState({
    isReady: true,
    networkStatus: input.offline ? "offline" : "online",
    environments: [
      {
        environmentId: EnvironmentId.make("environment-1"),
        environmentLabel: "Laptop",
        displayUrl: "",
        isEnabled: true,
        isPinned: false,
        connectionState: input.connectionState,
        connectionError: null,
        connectionErrorTraceId: null,
      },
    ],
    shellSummary: { hasSnapshot: true, hasSynchronizingShell: synchronizing, firstError: null },
    hasSyncingConnectedEnvironment: synchronizing && input.connectionState === "connected",
  });
}

describe("workspaceConnectionStatusPresentation", () => {
  it.each([
    ["a quiet connected list", workspace({ connectionState: "connected" }), false, null],
    [
      "rows checking in on a quiet connected list",
      workspace({ connectionState: "connected" }),
      true,
      { label: "Syncing threads...", syncing: true },
    ],
    [
      "rows checking in while the shell syncs",
      workspace({ connectionState: "connected", synchronizing: true }),
      true,
      { label: "Syncing threads...", syncing: true },
    ],
    [
      "a first connect as connecting, not reconnecting",
      workspace({ connectionState: "connecting" }),
      false,
      { label: "Connecting to Laptop", syncing: false },
    ],
    [
      "a reconnect over rows checking in",
      workspace({ connectionState: "reconnecting" }),
      true,
      { label: "Reconnecting to Laptop", syncing: false },
    ],
    [
      "offline over rows checking in",
      workspace({ connectionState: "connected", offline: true }),
      true,
      { label: "You are offline", syncing: false },
    ],
  ])("shows %s", (_name, state, syncingRows, expected) => {
    expect(workspaceConnectionStatusPresentation(state, undefined, syncingRows)).toEqual(expected);
  });
});
