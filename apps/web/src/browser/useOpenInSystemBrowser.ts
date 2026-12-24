import { AuthTerminalOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { msg, useMessages } from "gt-react";

import { recordVisitForThread } from "~/browserHistoryStore";
import { isElectron } from "~/env";

import { readLocalApi } from "~/localApi";
import { readEnvironmentSupportsServerBrowser } from "~/state/entities";
import { readEnvironment } from "~/state/environments";
import {
  canForwardPorts,
  forwardedUrl,
  forwardPort,
  isForwardOnSameMachineError,
} from "~/state/portForwards";
import { previewEnvironment } from "~/state/preview";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  isRelayLoopbackLink,
  loopbackWebPort,
  RelayHostBrowserUnavailableError,
  resolveReachableExternalServerUrl,
  tunnelsEnvironmentLoopback,
} from "./browserTargetResolver";
import { openUrlInPreview } from "./openFileInPreview";

export function useOpenInSystemBrowser(onPreviewOpened?: () => void) {
  const m = useMessages();
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  return async (
    url: string,
    threadRef: ScopedThreadRef | undefined | null,
    explicitEnvironmentId?: EnvironmentId | null,
  ) => {
    const environmentId = threadRef?.environmentId ?? explicitEnvironmentId ?? null;
    const port = loopbackWebPort(url);
    if (environmentId !== null && isRelayLoopbackLink(environmentId, url)) {
      if (!threadRef || !readEnvironmentSupportsServerBrowser(environmentId))
        throw new RelayHostBrowserUnavailableError();
      const result = await openUrlInPreview({ url, threadRef, openPreview });
      if (isAtomCommandInterrupted(result)) return;
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      recordVisitForThread(threadRef, url);
      onPreviewOpened?.();
      return;
    }

    const api = readLocalApi();
    if (!api) throw new Error(m(msg("Link opening is unavailable.")));
    if (environmentId === null || port === null) return api.shell.openExternal(url);
    const unreachable = () =>
      new Error(
        m(
          msg`localhost:${{ port }} runs on another machine, and port forwarding isn't available for it right now.`,
        ),
      );
    if (!isElectron) {
      let reachable: string;
      try {
        reachable = resolveReachableExternalServerUrl(environmentId, url);
      } catch {
        throw unreachable();
      }
      return api.shell.openExternal(reachable);
    }
    const environment = readEnvironment(environmentId);
    if (!tunnelsEnvironmentLoopback(environment?.entry.target)) return api.shell.openExternal(url);
    if (
      environment?.connection.phase !== "connected" ||
      !canForwardPorts(environment, readEnvironmentScope(environmentId, AuthTerminalOperateScope))
    ) {
      throw unreachable();
    }
    let forward;
    try {
      forward = await forwardPort(environmentId, port, m);
    } catch (cause) {
      if (isForwardOnSameMachineError(cause)) return api.shell.openExternal(url);
      throw cause;
    }
    return api.shell.openExternal(forwardedUrl(forward, url));
  };
}
