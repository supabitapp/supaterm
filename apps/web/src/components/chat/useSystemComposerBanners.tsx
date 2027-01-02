import { useOwnerWindow } from "../../lib/ownerWindow";
import { useStableCallback } from "../../hooks/useStableCallback";
import * as Schema from "effect/Schema";
import { MAC_SERVICE_DISK_ACCESS_URL } from "@supaterm/contracts/environment";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { openExternalLink } from "../../lib/openExternalLink";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  connectionStatusTitle,
  macServiceDiskAccessNotice,
  type EnvironmentConnectionPresentation,
} from "@supaterm/client-runtime/connection";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { CloudOffIcon, TriangleAlertIcon } from "@supaterm/icons";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { environmentCatalog } from "../../connection/catalog";
import { ConnectionDiagnosisHeadline } from "../settings/ConnectionDiagnosisDetails";
import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import {
  useEnvironmentDisconnectDelay,
  useEnvironmentStateHeldFor,
} from "../../hooks/useEnvironmentDisconnectDelay";
import { serverEnvironment } from "../../state/server";
import { type EnvironmentPresentation } from "../../state/environments";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { ENVIRONMENT_RECONNECT_WARNING_GRACE_MS } from "../ChatView.logic";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { isElectron } from "../../env";
import {
  refusedUpdateReason,
  serverUpdateFailureText,
} from "@supaterm/client-runtime/state/server";
import {
  ServerUpdateAction,
  ServerUpdateErrorText,
  serverUpdateStageLabel,
} from "../ServerUpdateAction";
import { useAutoBalanceUpdateBanner } from "./useAutoBalanceUpdateBanner";
import { ComposerServerUpdateIcon } from "./ComposerServerUpdateStatus";
import {
  dismissServerUpdateFailure,
  isServerUpdateFailureDismissed,
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "../../versionSkew";
import { T, useGT, msg, useMessages } from "gt-react";

const DismissedMacServices = Schema.Array(EnvironmentId);

export type EnvironmentUnavailableState = {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: EnvironmentConnectionPresentation;
};

interface SystemComposerBannersInput {
  readonly activeEnvironment: EnvironmentPresentation | null;
  readonly activeEnvironmentUnavailable: boolean;
  readonly activeEnvironmentUnavailableState: EnvironmentUnavailableState | null;
  readonly activeThreadEnvironmentId: EnvironmentId | null;
  readonly serverConfig: EnvironmentPresentation["serverConfig"] | null;
  readonly hasMultipleRegisteredEnvironments: boolean;
  readonly automaticEnvironment: boolean;
  readonly autoUpdateEnvironments: ReadonlyArray<EnvironmentPresentation>;
}

/**
 * The composer banners about the machine itself: offline or reconnecting,
 * a server update, and auto-balanced machines that need one.
 */
export function useSystemComposerBanners(input: SystemComposerBannersInput) {
  const messages = useMessages();
  const gt = useGT();
  const {
    activeEnvironment,
    activeEnvironmentUnavailable,
    activeEnvironmentUnavailableState,
    activeThreadEnvironmentId,
    serverConfig,
    hasMultipleRegisteredEnvironments,
    automaticEnvironment,
    autoUpdateEnvironments,
  } = input;
  const navigate = useNavigate();
  const router = useRouter();
  const onRoute = useOwnerWindow() === window;
  const retryEnvironment = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const setEnvironmentEnabled = useAtomCommand(environmentCatalog.setEnabled, {
    reportFailure: false,
  });
  const activeEnvironmentConnectionPhase = activeEnvironment?.connection.phase ?? "available";
  const activeReconnectingEnvironmentId =
    activeEnvironmentConnectionPhase === "connecting" ||
    activeEnvironmentConnectionPhase === "reconnecting"
      ? (activeEnvironment?.environmentId ?? null)
      : null;
  // Each reconnect attempt gets its own grace period, including a later one to
  // the same environment.
  const reconnectWarningGraceElapsed = useEnvironmentStateHeldFor(
    activeReconnectingEnvironmentId,
    ENVIRONMENT_RECONNECT_WARNING_GRACE_MS,
  );
  const handleReconnectActiveEnvironment = async (environmentId: EnvironmentId) => {
    // A retry does nothing while the environment is switched off.
    const result =
      activeEnvironment?.entry.enabled === false
        ? await setEnvironmentEnabled({ environmentId, enabled: true })
        : await retryEnvironment(environmentId);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: messages(msg("Could not reconnect environment")),
          description:
            error instanceof Error ? error.message : messages(msg("Failed to reconnect.")),
        }),
      );
    }
  };
  const handleReconnectActiveEnvironmentStable = useStableCallback(
    handleReconnectActiveEnvironment,
  );
  const disconnectDelayElapsed = useEnvironmentDisconnectDelay(
    activeEnvironmentUnavailable && activeEnvironment ? activeEnvironment.environmentId : null,
  );
  const canDisconnectActiveEnvironment =
    disconnectDelayElapsed &&
    activeEnvironment !== null &&
    activeEnvironment.entry.target._tag !== "PrimaryConnectionTarget" &&
    !isDesktopLocalConnectionTarget(activeEnvironment.entry.target);
  const [disconnectingEnvironment, setDisconnectingEnvironment] = useState(false);
  const handleDisconnectActiveEnvironment = async (environmentId: EnvironmentId) => {
    setDisconnectingEnvironment(true);
    const pathname = router.latestLocation.pathname;
    const result = await setEnvironmentEnabled({ environmentId, enabled: false });
    setDisconnectingEnvironment(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: messages(msg("Could not disconnect server")),
            description:
              error instanceof Error ? error.message : messages(msg("Failed to disconnect.")),
          }),
        );
      }
      return;
    }
    // The disconnect can outlast the user's stay on this thread; leave wherever they went since.
    if (!onRoute || router.latestLocation.pathname !== pathname) return;
    void navigate({ to: "/", replace: true });
  };
  const handleDisconnectActiveEnvironmentStable = useStableCallback(
    handleDisconnectActiveEnvironment,
  );
  const autoBalanceUpdateBanner = useAutoBalanceUpdateBanner(autoUpdateEnvironments);
  const [dismissedMacs, setDismissedMacs] = useLocalStorage(
    "supaterm:mac-service-disk-access-dismissals",
    [],
    DismissedMacServices,
    { keepRejected: true },
  );
  const diskAccess = macServiceDiskAccessNotice(
    automaticEnvironment ? autoUpdateEnvironments : activeEnvironment ? [activeEnvironment] : [],
    dismissedMacs,
  );
  const versionMismatch = resolveServerConfigVersionMismatch(serverConfig);
  const versionMismatchServerName =
    hasMultipleRegisteredEnvironments && activeThreadEnvironmentId !== null
      ? (activeEnvironment?.label ?? serverConfig?.environment.label ?? activeThreadEnvironmentId)
      : null;
  const versionMismatchServerLabel =
    versionMismatchServerName !== null
      ? gt`${{ environment: versionMismatchServerName }} server`
      : gt({ context: "noun, the Supaterm server" })`server`;
  const serverUpdateEnvironmentId = activeThreadEnvironmentId;
  const versionMismatchSelfUpdate = resolveServerSelfUpdateCapability(serverConfig);
  const versionMismatchInstallation = serverConfig?.environment.capabilities.serverInstallation;
  const versionMismatchDesktopAppUpdate = supportsDesktopAppUpdate(serverConfig);
  const serverUpdateState = useAtomValue(
    serverEnvironment.updateStateAtom(serverUpdateEnvironmentId),
  );
  const [dismissedServerUpdateState, setDismissedServerUpdateState] = useState<
    typeof serverUpdateState | null
  >(null);
  const serverUpdateFailureDismissed =
    serverUpdateState === dismissedServerUpdateState ||
    isServerUpdateFailureDismissed(serverUpdateState);
  return ((): ComposerBannerStackItem[] => {
    const items: ComposerBannerStackItem[] = [];
    const updateRunning = serverUpdateState.status === "running";
    const unavailableConnection = activeEnvironmentUnavailableState?.connection ?? null;
    const disconnectAction =
      canDisconnectActiveEnvironment && activeEnvironmentUnavailableState ? (
        <Button
          size="xs"
          variant="ghost"
          disabled={disconnectingEnvironment}
          title={gt`Hide this server's threads. Switch it on again in Environments.`}
          onClick={() =>
            void handleDisconnectActiveEnvironmentStable(
              activeEnvironmentUnavailableState.environmentId,
            )
          }
        >
          <T>Disconnect server</T>
        </Button>
      ) : undefined;
    const environmentReconnecting =
      unavailableConnection !== null &&
      (unavailableConnection.phase === "connecting" ||
        unavailableConnection.phase === "reconnecting");
    const suppressUnavailableBanner =
      environmentReconnecting && (updateRunning || !reconnectWarningGraceElapsed);
    if (
      activeEnvironmentUnavailableState &&
      !suppressUnavailableBanner &&
      isElectron &&
      unavailableConnection?.phase === "connecting" &&
      activeEnvironment?.entry.target._tag === "PrimaryConnectionTarget"
    ) {
      // The desktop's own server on its first connect is still starting.
      items.push({
        id: `environment-unavailable:${activeEnvironmentUnavailableState.environmentId}`,
        variant: "default",
        group: "environment",
        icon: <Spinner size="sm" />,
        title: gt`Connecting to ${{ label: activeEnvironmentUnavailableState.label }}…`,
      });
    } else if (
      activeEnvironmentUnavailableState &&
      unavailableConnection &&
      !suppressUnavailableBanner
    ) {
      const unsupported = unavailableConnection.phase === "unsupported";
      items.push({
        id: `environment-unavailable:${activeEnvironmentUnavailableState.environmentId}`,
        variant: unsupported ? "warning" : unavailableConnection.isError ? "error" : "default",
        group: "environment",
        icon: <CloudOffIcon />,
        title:
          unsupported || unavailableConnection.phase === "error"
            ? connectionStatusTitle(unavailableConnection, messages)
            : environmentReconnecting
              ? gt`${{ environment: activeEnvironmentUnavailableState.label }} is reconnecting`
              : gt`${{ environment: activeEnvironmentUnavailableState.label }} is offline`,
        description: unsupported ? (
          gt`Update the client and server to compatible versions.`
        ) : activeEnvironment ? (
          <ConnectionDiagnosisHeadline environment={activeEnvironment} />
        ) : undefined,
        actions: (
          <>
            {disconnectAction}
            <Button
              size="xs"
              variant="ghost"
              disabled={unavailableConnection.phase === "connecting"}
              onClick={() =>
                void handleReconnectActiveEnvironmentStable(
                  activeEnvironmentUnavailableState.environmentId,
                )
              }
            >
              {environmentReconnecting ? gt`Retry now` : gt`Reconnect`}
            </Button>
          </>
        ),
      });
    }
    // An available update is offered by the sidebar's update capsule; the composer only shows one
    // that is running or failed, since either explains what this thread's server is doing.
    if (
      !automaticEnvironment &&
      serverUpdateEnvironmentId &&
      serverUpdateState.status !== "idle" &&
      !serverUpdateFailureDismissed
    ) {
      const updateFailed = serverUpdateState.status === "failed";
      items.push({
        id: `server-version:${serverUpdateEnvironmentId}`,
        variant: updateFailed ? "error" : "default",
        group: "environment",
        icon: <ComposerServerUpdateIcon status={serverUpdateState.status} />,
        title:
          versionMismatchServerName !== null
            ? updateFailed
              ? gt`Could not update ${{ environment: versionMismatchServerName }} server`
              : gt`Updating ${{ environment: versionMismatchServerName }} server`
            : updateFailed
              ? gt`Could not update server`
              : gt`Updating server`,
        description:
          serverUpdateState.status === "failed" ? (
            <ServerUpdateErrorText message={serverUpdateFailureText(serverUpdateState, messages)} />
          ) : (
            serverUpdateStageLabel(serverUpdateState.stage, messages)
          ),
        actions: !updateFailed ? (
          disconnectAction
        ) : !versionMismatch ||
          refusedUpdateReason(serverConfig, versionMismatch.clientVersion) !== null ||
          (versionMismatchSelfUpdate === "desktop-managed" &&
            !versionMismatchDesktopAppUpdate) ? undefined : (
          <ServerUpdateAction
            environmentId={serverUpdateEnvironmentId}
            serverLabel={versionMismatchServerLabel}
            selfUpdate={versionMismatchSelfUpdate}
            installation={versionMismatchInstallation}
            desktopAppUpdate={versionMismatchDesktopAppUpdate}
            targetVersion={versionMismatch.clientVersion}
            label={gt({ context: "verb, retries the server update" })`Retry`}
            variant="ghost"
          />
        ),
        ...(updateFailed
          ? {
              dismissLabel: gt`Dismiss update notice`,
              onDismiss: () => {
                dismissServerUpdateFailure(serverUpdateState);
                setDismissedServerUpdateState(serverUpdateState);
              },
            }
          : {}),
      });
    }
    if (diskAccess) {
      items.push({
        id: `mac-service-disk-access:${diskAccess.environmentId}`,
        variant: "warning",
        group: "environment",
        icon: <TriangleAlertIcon />,
        title: messages(diskAccess.title),
        description: messages(diskAccess.description),
        actions: (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => openExternalLink(MAC_SERVICE_DISK_ACCESS_URL)}
          >
            {messages(diskAccess.action)}
          </Button>
        ),
        onDismiss: () => setDismissedMacs((ids) => [...ids, diskAccess.environmentId]),
      });
    }
    if (autoBalanceUpdateBanner) items.push(autoBalanceUpdateBanner);
    return items;
  })();
}
