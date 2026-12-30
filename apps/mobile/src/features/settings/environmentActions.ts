import { useAtomValue } from "@effect/atom-react";
import { environmentDraftAtom } from "@supaterm/client-runtime/environment-editing";
import {
  connectionDiagnosisText,
  type EnvironmentPresentation,
  hasSavedBearerRoute,
} from "@supaterm/client-runtime/connection";
import {
  environmentIconLock,
  environmentRenameLock,
} from "@supaterm/client-runtime/environment-identity";
import {
  activeConnectionRoute,
  type EnvironmentAction,
} from "@supaterm/client-runtime/environment-page";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerSettingsPatch } from "@supaterm/contracts/settings";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";

import { environmentCatalog } from "../../connection/catalog";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { environmentSession, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import type { useConnectionDiagnosis } from "../connection/ConnectionDiagnosisDetails";
import { useReasonAlert } from "./components/ProblemRow";

type Diagnosis = ReturnType<typeof useConnectionDiagnosis>["diagnosis"];

export function startRenaming(environmentId: EnvironmentId): void {
  const entry = appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries.get(environmentId);
  const draft = environmentDraftAtom(environmentId, "name");
  if (entry !== undefined && appAtomRegistry.get(draft) === null) {
    appAtomRegistry.set(draft, entry.target.label);
  }
}

export function useEnvironmentActions() {
  const connections = useRemoteConnections();
  const run = (
    action: EnvironmentAction,
    environmentId: EnvironmentId,
    page: {
      readonly mcpUrl?: string | null;
      readonly diagnosis?: Diagnosis;
      readonly label?: string;
      readonly onRename?: () => void;
      readonly onRemoved?: () => void;
    } = {},
  ): void => {
    switch (action) {
      case "pin":
      case "unpin":
        void connections.onSetEnvironmentPinned(environmentId, action === "pin");
        return;
      case "turn-on":
      case "turn-off":
        void connections.onSetEnvironmentEnabled(environmentId, action === "turn-on");
        return;
      case "reconnect":
        connections.onReconnectEnvironment(environmentId);
        return;
      case "rename":
        startRenaming(environmentId);
        page.onRename?.();
        return;
      case "copy-mcp-url":
        if (page.mcpUrl != null) void tryCopyTextWithHaptic(page.mcpUrl, { target: "MCP URL" });
        return;
      case "copy-diagnostics":
        if (page.diagnosis) {
          void tryCopyTextWithHaptic(connectionDiagnosisText(page.label ?? "", page.diagnosis), {
            target: "connection-diagnostics",
          });
        }
        return;
      case "remove":
        connections.onRemoveEnvironmentPress(environmentId, page.onRemoved);
    }
  };
  return { run, connections };
}

export function useSaveEnvironmentIdentity() {
  const gt = useGT();
  const m = useMessages();
  const showReason = useReasonAlert();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  return async (
    environmentId: EnvironmentId,
    patch: ServerSettingsPatch,
    title: string,
  ): Promise<boolean> => {
    const result = await updateSettings({ environmentId, input: { patch } });
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      showReason(
        title,
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`The action could not be completed. Try again.`,
      );
    }
    return false;
  };
}

export function useEnvironmentAccess(
  environmentId: EnvironmentId,
  presentation: EnvironmentPresentation | null,
) {
  const m = useMessages();
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const prepared = useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId));
  const enabled = presentation?.entry.enabled === true;
  const phase = presentation?.connection.phase;
  const connected = enabled && phase === "connected";
  const unsupported = phase === "unsupported";
  const access = {
    environment: connected ? (presentation?.serverConfig?.environment ?? null) : null,
    canWriteSettings,
  };
  return {
    connected,
    canRename: environmentRenameLock(access, m) === null,
    canChangeIcon: environmentIconLock(access, m) === null,
    route:
      presentation === null
        ? null
        : activeConnectionRoute(
            presentation.entry,
            connected,
            Option.isSome(prepared) ? prepared.value.target : null,
          ),
    actions: {
      enabled: enabled && !unsupported,
      pinned: presentation?.entry.pinned === true,
      canSwitch: !unsupported || (presentation !== null && hasSavedBearerRoute(presentation.entry)),
    },
  };
}
