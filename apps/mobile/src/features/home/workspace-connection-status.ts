import { connectionErrorText } from "@supaterm/client-runtime/connection";
import type {
  WorkspacePhase,
  WorkspaceShellStatus,
  WorkspaceState,
} from "../../state/workspaceModel";
import { msg, plural, part, mSource } from "gt-react-native";

import { type MessageResolver } from "../../i18n/messages";

export interface WorkspaceConnectionStatusPresentation {
  readonly label: string;
  /** Listed rows are checking in: a status that clears by itself, not a link to settings. */
  readonly syncing: boolean;
}

function shellSyncLabel(shell: WorkspaceShellStatus, resolve: MessageResolver): string | null {
  switch (shell) {
    case "loading":
      return resolve(msg("Loading threads..."));
    case "syncing":
      return resolve(msg("Syncing threads..."));
    case "none":
    case "loaded":
      return null;
  }
}

function workspaceConnectionStatusLabel(
  phase: WorkspacePhase,
  resolve: MessageResolver,
): string | null {
  switch (phase.type) {
    case "loading-catalog":
    case "no-environments":
      return phase.offline ? resolve(msg("You are offline")) : null;
    case "unavailable":
      if (phase.reason === "offline") return resolve(msg("You are offline"));
      return (
        connectionErrorText(phase, resolve) ??
        shellSyncLabel(phase.shell, resolve) ??
        (phase.shell === "loaded" ? resolve(msg("Not connected")) : null)
      );
    case "connecting": {
      const [environment, ...others] = phase.environments;
      const count = phase.environments.length;
      const firstAttempt = phase.environments.every(
        (candidate) => candidate.connectionState === "connecting",
      );
      if (others.length === 0) {
        return firstAttempt
          ? resolve(msg`Connecting to ${{ environment: environment.environmentLabel }}`)
          : resolve(msg`Reconnecting to ${{ environment: environment.environmentLabel }}`);
      }
      return firstAttempt
        ? resolve(
            msg`${plural({ count }, { one: part`Connecting ${{ count }} environment`, other: part`Connecting ${{ count }} environments` })}`,
          )
        : resolve(
            msg`${plural({ count }, { one: part`Reconnecting ${{ count }} environment`, other: part`Reconnecting ${{ count }} environments` })}`,
          );
    }
    case "connected":
      return shellSyncLabel(phase.shell, resolve);
  }
}

/**
 * `syncingRows`: listed rows are checking in (`syncingThreadsEnvironmentIdsAtom` is not empty).
 * That replaces the plain sync status, and offline, reconnect and error statuses keep their place.
 */
export function workspaceConnectionStatusPresentation(
  state: WorkspaceState,
  resolve: MessageResolver = mSource,
  syncingRows = false,
  quietSync = false,
): WorkspaceConnectionStatusPresentation | null {
  if (quietSync && state.phase.type === "connected" && state.phase.shell === "syncing") return null;
  const label = workspaceConnectionStatusLabel(state.phase, resolve);
  if (
    syncingRows &&
    !quietSync &&
    (label === null || (state.phase.type === "connected" && state.phase.shell === "syncing"))
  ) {
    return { label: resolve(msg("Syncing threads...")), syncing: true };
  }
  return label === null ? null : { label, syncing: false };
}
