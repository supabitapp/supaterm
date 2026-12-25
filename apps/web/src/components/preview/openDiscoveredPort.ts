import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { DiscoveredLocalServer } from "@supaterm/contracts/preview";
import {
  mapAtomCommandResult,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";

import {
  isRelayHostBrowserUnavailableError,
  RelayHostBrowserUnavailableError,
  resolveDiscoveredServerUrl,
} from "~/browser/browserTargetResolver";
import type { BrowserSettingsReadError, OpenPreviewMutation } from "~/browser/openFileInPreview";
import { recordVisitForThread } from "~/browserHistoryStore";
import { startPanelOpen, useRightPanelStore } from "~/rightPanelStore";
import { openPreviewSession } from "./openPreviewSession";
import { previewRuntimeFor } from "~/browser/previewRuntime";

export async function openDiscoveredPort<E>(input: {
  readonly threadRef: ScopedThreadRef;
  readonly port: DiscoveredLocalServer;
  readonly openPreview: OpenPreviewMutation<E>;
}): Promise<
  AtomCommandResult<void, E | BrowserSettingsReadError | RelayHostBrowserUnavailableError>
> {
  let resolvedUrl: string;
  try {
    resolvedUrl =
      previewRuntimeFor(input.threadRef.environmentId) === "server"
        ? input.port.url
        : resolveDiscoveredServerUrl(input.threadRef.environmentId, input.port.url, {
            requireReachable: true,
          });
  } catch (error) {
    if (isRelayHostBrowserUnavailableError(error)) return AsyncResult.failure(Cause.fail(error));
    throw error;
  }
  const openPanel = startPanelOpen();
  const result = await openPreviewSession({
    openPreview: input.openPreview,
    threadRef: input.threadRef,
    url: resolvedUrl,
  });
  return mapAtomCommandResult(result, (snapshot) => {
    recordVisitForThread(input.threadRef, input.port.url);
    openPanel(() => useRightPanelStore.getState().openBrowser(input.threadRef, snapshot.tabId));
  });
}
