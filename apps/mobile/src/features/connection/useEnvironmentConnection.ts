import { useAtomValue } from "@effect/atom-react";
import {
  connectionAddressLabel,
  hasSavedBearerRoute,
  hostFreezeNotice,
} from "@supaterm/client-runtime/connection";
import { isFleetEntry, turnsOnWhenOpened } from "@supaterm/client-runtime/state/fleet";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import { msg, useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import type { MessageResolver } from "../../i18n/messages";
import {
  environmentConnectionDetailsAtom,
  environmentPresentations,
} from "../../state/presentation";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useConnectionDiagnosis } from "./ConnectionDiagnosisDetails";
import { environmentStatusText } from "./environmentStatusText";

// Store captures present remote-looking addresses over loopback fixtures on a busy CI host.
const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";

function connectionStatusLabel(
  environment: ConnectedEnvironmentSummary,
  resolve: MessageResolver,
): string | null {
  if (!environment.isEnabled && environment.connectionState !== "unsupported") {
    return resolve(msg({ context: "environment is switched off" })`Off`);
  }
  return environmentStatusText(
    {
      phase: environment.connectionState,
      error: environment.connectionError,
      ...(environment.i18nConnectionError === undefined
        ? {}
        : { i18nError: environment.i18nConnectionError }),
      traceId: environment.connectionErrorTraceId,
    },
    resolve,
  );
}

/** What an environment's row and its detail page both say about its connection. */
export function useEnvironmentConnection(environment: ConnectedEnvironmentSummary) {
  const m = useMessages();
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environment.environmentId));
  const details = useAtomValue(environmentConnectionDetailsAtom(environment.environmentId));
  const presentation = useAtomValue(
    environmentPresentations.presentationAtom(environment.environmentId),
  );
  const { diagnosis } = useConnectionDiagnosis(environment.environmentId, presentation);
  const unsupported = environment.connectionState === "unsupported";
  const enabled = environment.isEnabled && !unsupported;
  const inFleet = presentation !== null && isFleetEntry(presentation.entry);
  const failed = enabled && (diagnosis?.isError ?? environment.connectionState === "error");
  return {
    serverConfig,
    address:
      (SHOWCASE_ENABLED ? null : details?.address) ??
      connectionAddressLabel(environment.displayUrl),
    relayPath: SHOWCASE_ENABLED ? undefined : details?.relayPath,
    unsupported,
    enabled,
    canRetry: presentation !== null && hasSavedBearerRoute(presentation.entry),
    diagnosis,
    inFleet,
    statusLabel: diagnosis?.isError
      ? diagnosis.headline
      : !unsupported && turnsOnWhenOpened(presentation?.entry)
        ? m(msg("Ready to turn on"))
        : connectionStatusLabel(environment, m),
    statusTraceId: failed && !diagnosis ? environment.connectionErrorTraceId : null,
    failed,
    freeze:
      enabled && !SHOWCASE_ENABLED
        ? hostFreezeNotice(environment.environmentLabel, serverConfig?.lastEventLoopStall, m)
        : null,
    retrying:
      enabled &&
      (environment.connectionState === "connecting" ||
        environment.connectionState === "reconnecting"),
  };
}

/** Renames an environment on its server. `blocked` says why it cannot be renamed from here. */
export function useEnvironmentRename(environment: ConnectedEnvironmentSummary) {
  const gt = useGT();
  const m = useMessages();
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environment.environmentId));
  const canWriteSettings = useEnvironmentScope(environment.environmentId, AuthSettingsWriteScope);
  const renameEnvironment = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const blocked =
    environment.connectionState !== "connected" || serverConfig === null
      ? gt`Connect to this environment to rename it.`
      : serverConfig.environment.capabilities.environmentName !== true
        ? gt`Update Supaterm on this environment to rename it.`
        : !canWriteSettings
          ? gt`Your session on this environment cannot change its settings.`
          : null;
  const failedTitle = gt`Could not rename environment`;
  const failedMessage = gt`The environment could not be renamed.`;
  /** An empty name gives the environment its machine's name. */
  const rename = async (name: string): Promise<boolean> => {
    const renamed = await renameEnvironment({
      environmentId: environment.environmentId,
      input: { patch: { environmentName: name } },
    });
    if (renamed._tag !== "Failure") return true;
    if (isAtomCommandInterrupted(renamed)) return false;
    const error = squashAtomCommandFailure(renamed);
    Dialog.alert(
      failedTitle,
      error instanceof Error ? (errorDisplayMessage(error, m) ?? error.message) : failedMessage,
    );
    return false;
  };
  return { blocked, rename };
}
