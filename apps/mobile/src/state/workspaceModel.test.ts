import { type EnvironmentShellSummary } from "@supaterm/client-runtime/state/shell";
import {
  BearerConnectionProfile,
  BearerConnectionTarget,
} from "@supaterm/client-runtime/connection";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { projectWorkspaceState } from "./workspaceModel";
import { projectEnvironmentConnectionSummary as projectWorkspaceEnvironment } from "@supaterm/client-runtime/state/presentation";
import type { EnvironmentPresentation } from "./environments";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");

function environment(
  phase: EnvironmentPresentation["connection"]["phase"],
  error: string | null = null,
) {
  const connectionId = `bearer:${ENVIRONMENT_ID}`;
  const presentation: EnvironmentPresentation = {
    environmentId: ENVIRONMENT_ID,
    label: "Julius's MacBook Pro",
    displayUrl: "https://environment.example.test",
    pinned: false,
    entry: {
      target: new BearerConnectionTarget({
        environmentId: ENVIRONMENT_ID,
        label: "Julius's MacBook Pro",
        connectionId,
      }),
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId,
          environmentId: ENVIRONMENT_ID,
          label: "Julius's MacBook Pro",
          httpBaseUrl: "https://environment.example.test",
          wsBaseUrl: "wss://environment.example.test",
        }),
      ),
      enabled: true,
    },
    connection: {
      phase,
      error,
      traceId: error === null ? null : "trace-1",
    },
    serverConfig: null,
    refusedRouteIds: [],
  };
  return projectWorkspaceEnvironment(ENVIRONMENT_ID, presentation);
}

const EMPTY_SHELL_SUMMARY: EnvironmentShellSummary = {
  hasSnapshot: false,
  hasSynchronizingShell: false,
  firstError: null,
};

const LOADING_SHELL_SUMMARY: EnvironmentShellSummary = {
  ...EMPTY_SHELL_SUMMARY,
  hasSynchronizingShell: true,
};

const CACHED_SHELL_SUMMARY: EnvironmentShellSummary = {
  ...LOADING_SHELL_SUMMARY,
  hasSnapshot: true,
};

const READY = {
  isReady: true,
  networkStatus: "online",
  shellSummary: EMPTY_SHELL_SUMMARY,
  hasSyncingConnectedEnvironment: false,
} as const;

const reconnecting = environment("reconnecting");
const failing = environment("reconnecting", "Could not reach the environment.");

const laptop = {
  ...reconnecting,
  environmentId: EnvironmentId.make("laptop"),
  isExpectedOffline: true,
};

describe("mobile workspace projection", () => {
  it.each([
    {
      name: "settles without a sleeping laptop while another machine is connected",
      input: { ...READY, environments: [laptop, environment("connected")] },
      phase: { type: "connected", shell: "none" },
      connectionState: "connected",
      catalogPending: false,
      awaitingProjects: false,
      shellsSettled: true,
    },
    {
      name: "keeps waiting for the laptop if the only other machine is blocked",
      input: { ...READY, environments: [laptop, environment("unsupported", "Update the app.")] },
      phase: { type: "connecting", environments: [laptop], shell: "none" },
      connectionState: "reconnecting",
      catalogPending: true,
      awaitingProjects: false,
      shellsSettled: false,
    },
    {
      name: "waits for the saved environments before reading anything else",
      input: { ...READY, isReady: false, environments: [] },
      phase: { type: "loading-catalog", offline: false },
      connectionState: "available",
      catalogPending: false,
      awaitingProjects: true,
      shellsSettled: false,
    },
    {
      name: "reports a device without environments, online or not",
      input: { ...READY, networkStatus: "offline", environments: [] },
      phase: { type: "no-environments", offline: true },
      connectionState: "available",
      catalogPending: false,
      awaitingProjects: false,
      shellsSettled: true,
    },
    {
      name: "reports offline before stale connected presentations",
      input: { ...READY, networkStatus: "offline", environments: [environment("connected")] },
      phase: { type: "unavailable", reason: "offline", error: null, shell: "none" },
      connectionState: "offline",
      catalogPending: false,
      awaitingProjects: false,
      shellsSettled: true,
    },
    {
      name: "still awaits projects offline while an environment is trying unfailed",
      input: { ...READY, networkStatus: "offline", environments: [reconnecting] },
      phase: { type: "unavailable", reason: "offline", error: null, shell: "none" },
      connectionState: "offline",
      catalogPending: false,
      awaitingProjects: true,
      shellsSettled: false,
    },
    {
      name: "carries the failure of an environment that cannot be used",
      input: { ...READY, environments: [environment("unsupported", "Update the app.")] },
      phase: {
        type: "unavailable",
        reason: "unsupported",
        error: "Update the app.",
        shell: "none",
      },
      connectionState: "unsupported",
      catalogPending: false,
      awaitingProjects: false,
      shellsSettled: true,
    },
    {
      name: "keeps retained snapshots visible while reconnecting without claiming readiness",
      input: { ...READY, environments: [reconnecting], shellSummary: CACHED_SHELL_SUMMARY },
      phase: { type: "connecting", environments: [reconnecting], shell: "syncing" },
      connectionState: "reconnecting",
      catalogPending: true,
      awaitingProjects: false,
      shellsSettled: false,
    },
    {
      name: "keeps connecting while an environment without a snapshot retries after a failure",
      input: { ...READY, environments: [failing] },
      phase: {
        type: "connecting",
        environments: [failing],
        shell: "none",
      },
      connectionState: "reconnecting",
      catalogPending: true,
      awaitingProjects: false,
      shellsSettled: true,
    },
    {
      name: "awaits projects while an environment without a snapshot connects unfailed",
      input: { ...READY, environments: [reconnecting], shellSummary: LOADING_SHELL_SUMMARY },
      phase: { type: "connecting", environments: [reconnecting], shell: "loading" },
      connectionState: "reconnecting",
      catalogPending: true,
      awaitingProjects: true,
      shellsSettled: false,
    },
    {
      name: "loads the first shell snapshot of a connected environment",
      input: {
        ...READY,
        environments: [environment("connected")],
        shellSummary: LOADING_SHELL_SUMMARY,
        hasSyncingConnectedEnvironment: true,
      },
      phase: { type: "connected", shell: "loading" },
      connectionState: "connected",
      catalogPending: true,
      awaitingProjects: true,
      shellsSettled: false,
    },
    {
      name: "awaits projects of an environment still connecting beside a connected one",
      input: { ...READY, environments: [environment("connected"), reconnecting] },
      phase: { type: "connected", shell: "none" },
      connectionState: "connected",
      catalogPending: true,
      awaitingProjects: true,
      shellsSettled: false,
    },
    {
      name: "ignores another environment's shell sync once one is connected",
      input: {
        ...READY,
        environments: [environment("connected"), failing],
        shellSummary: CACHED_SHELL_SUMMARY,
      },
      phase: { type: "connected", shell: "loaded" },
      connectionState: "connected",
      catalogPending: true,
      awaitingProjects: false,
      shellsSettled: false,
    },
  ] as const)(
    "$name",
    ({ input, phase, connectionState, catalogPending, awaitingProjects, shellsSettled }) => {
      const state = projectWorkspaceState(input);

      expect(state.phase).toEqual(phase);
      expect(state.connectionState).toBe(connectionState);
      expect(state.catalogPending).toBe(catalogPending);
      expect(state.awaitingProjects).toBe(awaitingProjects);
      expect(state.shellsSettled).toBe(shellsSettled);
    },
  );
});
