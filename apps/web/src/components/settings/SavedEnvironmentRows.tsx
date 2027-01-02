import { environmentSession, usePreparedConnection } from "../../state/session";
import { EnvironmentLinkPermissions } from "./EnvironmentLinkPermissions";
import { SessionPermissions } from "./SessionPermissions";
import { ChevronRightIcon, EllipsisIcon, PencilIcon, PinIcon, PinOffIcon } from "@supaterm/icons";
import { useAtomValue } from "@effect/atom-react";
import { type ReactNode, useState } from "react";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import {
  connectionRoutes,
  routeForTarget,
  connectionRouteKind,
  connectionRouteLabelText,
  relayPathLabel,
  type ConnectionRoute,
  hasSavedBearerRoute,
  connectionErrorText,
  connectionStatusText,
  connectionStatusTitle,
  environmentMcpUrl,
} from "@supaterm/client-runtime/connection";
import { isFleetEntry, turnsOnWhenOpened } from "@supaterm/client-runtime/state/fleet";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { cn } from "../../lib/utils";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { EnvironmentIconMenu } from "./EnvironmentIconPicker";
import { RenameEnvironmentDialog } from "./RenameEnvironmentDialog";
import { EnvironmentRoutesList } from "./EnvironmentRoutesList";
import {
  ConnectionDiagnosisPanel,
  ConnectionDetailsToggle,
  useConnectionDiagnosis,
} from "./ConnectionDiagnosisDetails";
import { useSetEnvironmentPinned } from "../../hooks/useEnvironmentPin";
import {
  EnvironmentRow,
  EnvironmentTransportLabel,
  environmentTransportLabel,
} from "./EnvironmentRow";
import { Popover, PopoverCreateHandle, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SettingsSwitch } from "./SettingsSwitch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import {
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "~/versionSkew";
import { environmentCatalog } from "~/connection/catalog";
import { isLoopbackHostname } from "~/environments/primary/target";
import { type EnvironmentPresentation } from "~/state/environments";
import { APP_VERSION } from "~/branding";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "~/state/server";
import {
  OutdatedServerUpdateAction,
  ServerUpdateAction,
  ServerUpdateProgress,
} from "../ServerUpdateAction";
import { useGT, msg, T, useMessages, type Msg } from "gt-react";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";

type SavedBackendListRowProps = {
  environment: EnvironmentPresentation;
  displayLabel: string;
  removingEnvironmentId: EnvironmentId | null;
  onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  onRemove: (environment: EnvironmentPresentation) => void;
  onAddRoute: (environment: EnvironmentPresentation) => void;
};

export function savedBackendStatus(environment: EnvironmentPresentation): {
  readonly text: string | Msg;
  readonly tone: "muted" | "error";
} {
  if (turnsOnWhenOpened(environment.entry)) return { text: msg("Ready to turn on"), tone: "muted" };
  if (!environment.entry.enabled && environment.connection.phase !== "unsupported")
    return { text: msg({ context: "environment switched off" })`Off`, tone: "muted" };
  const { connection } = environment;
  switch (connection.phase) {
    case "connected":
      return { text: msg("Connected"), tone: "muted" };
    case "connecting":
      return { text: msg("Connecting"), tone: "muted" };
    case "reconnecting":
      return { text: msg("Reconnecting"), tone: "muted" };
    case "unsupported":
      return { text: msg("Client not supported"), tone: "muted" };
    case "error":
      return { text: msg("Connection failed"), tone: "error" };
    case "offline":
      return { text: msg("Offline"), tone: "muted" };
    case "available":
      return { text: msg("Not connected"), tone: "muted" };
  }
}

function useCopyMcpUrl() {
  const messages = useMessages();
  const gt = useGT();
  return useCopyToClipboard<{ url: string }>({
    target: {
      target: "MCP URL",
      unavailableMessage: msg("Clipboard API is unavailable while copying MCP URL."),
      failureMessage: msg("Failed to copy MCP URL to the clipboard."),
    },
    onCopy: ({ url }) => {
      toastManager.add({
        type: "success",
        title: gt`MCP URL copied`,
        description: gt`Add it to an agent, e.g. claude mcp add --transport http supaterm ${{ url }}`,
      });
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not copy MCP URL`,
          description: thrownErrorMessage(error, messages),
        }),
      );
    },
  });
}

function RelayPath({
  route,
  tailscaleIps,
  details,
}: {
  readonly route: ConnectionRoute;
  readonly tailscaleIps: ReadonlyArray<string> | undefined;
  readonly details?: boolean;
}) {
  const path = useAtomValue(environmentSession.relayRouteTransportAtom(route));
  const latency = useAtomValue(environmentSession.routeLatencyAtoms(route, true).latencyAtom);
  const label = relayPathLabel(route, path, latency, useMessages(), tailscaleIps);
  if (!details || !path?.peerIp) return label;
  return (
    <>
      {label}
      <span className="block font-mono select-text">{path.peerIp}</span>
    </>
  );
}

export function SavedBackendListRow({
  environment,
  displayLabel,
  removingEnvironmentId,
  onSetEnabled,
  onRemove,
  onAddRoute,
}: SavedBackendListRowProps) {
  const messages = useMessages();
  const gt = useGT();
  const [statusPopover] = useState(PopoverCreateHandle);
  const pin = useEnvironmentPinAction(environment);
  const [routesOpen, setRoutesOpen] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [diagnosisOpen, setDiagnosisOpen] = useState(false);
  const environmentId = environment.environmentId;
  const unsupported = environment.connection.phase === "unsupported";
  const blocked = unsupported && !hasSavedBearerRoute(environment.entry);
  const enabled = environment.entry.enabled && !unsupported;
  const isConnected = environment.connection.phase === "connected";
  const isRemoving = removingEnvironmentId === environmentId;
  const errorTraceId = environment.connection.traceId;
  const { copyToClipboard: copyTraceIdToClipboard } = useCopyToClipboard<{ traceId: string }>({
    target: {
      target: "trace ID",
      unavailableMessage: msg("Clipboard API is unavailable while copying trace ID."),
      failureMessage: msg("Failed to copy trace ID to the clipboard."),
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not copy trace ID`,
          description: thrownErrorMessage(error, messages),
        }),
      );
    },
  });
  const copyTraceId = (traceId: string) => {
    copyTraceIdToClipboard(traceId, { traceId });
  };
  const { copyToClipboard: copyMcpUrl } = useCopyMcpUrl();
  const versionMismatch = resolveServerConfigVersionMismatch(environment.serverConfig);
  const serverUpdateState = useAtomValue(serverEnvironment.updateStateAtom(environmentId));
  const resumingServerUpdate =
    serverUpdateState.status === "running" && serverUpdateState.stage === "resuming";
  const status = savedBackendStatus(environment);
  const serverVersion = environment.serverConfig?.environment.serverVersion ?? null;
  const lastKnownVersion =
    serverVersion === null ? null : gt`Last known host version ${{ version: serverVersion }}`;
  const machineKind = resolveEnvironmentMachineKind(environment.serverConfig);
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const {
    diagnosis: currentDiagnosis,
    state: connectionState,
    relayOnly,
  } = useConnectionDiagnosis(environment);
  const diagnosis = resumingServerUpdate ? null : currentDiagnosis;
  if (isConnected && diagnosisOpen) setDiagnosisOpen(false);
  const prepared = usePreparedConnection(environmentId);
  const connectedTarget =
    enabled && isConnected && prepared._tag === "Some" ? prepared.value.target : null;
  const mcpUrl = environmentMcpUrl({ entry: environment.entry, connectedTarget });
  const activeRoute = routeForTarget(connectionRoutes(environment.entry), connectedTarget);
  const route = activeRoute ?? environment.entry;
  const relay = connectionRouteKind(route) === "relay";
  const transport = relay
    ? connectionRouteLabelText(route, messages)
    : environmentTransportLabel(environment, connectedTarget, messages);

  const showUpdateAction =
    enabled &&
    isConnected &&
    versionMismatch !== null &&
    (serverUpdateState.status === "idle" || serverUpdateState.status === "failed");

  const path =
    relay && activeRoute
      ? { route: activeRoute, tailscaleIps: environment.serverConfig?.irohEndpoints?.tailscaleIps }
      : null;
  const statusTooltip = `${
    unsupported
      ? (connectionErrorText(environment.connection, messages) ??
        connectionStatusText(environment.connection, messages))
      : enabled
        ? connectionStatusText(environment.connection, messages)
        : gt`Switched off`
  }${
    versionMismatch
      ? `\n${isConnected ? gt`Update available: ${{ serverVersion: versionMismatch.serverVersion }} → ${{ clientVersion: versionMismatch.clientVersion }}` : lastKnownVersion}`
      : ""
  }`;

  return (
    <EnvironmentRow
      kind={machineKind}
      label={displayLabel}
      stackOnNarrow
      dimmed={!enabled && !turnsOnWhenOpened(environment.entry)}
      status={
        <>
          {isFleetEntry(environment.entry) ? (
            <Badge variant="outline" size="sm">
              <T context="mark on a computer that is reached through the user's fleet">Fleet</T>
            </Badge>
          ) : null}
          <Popover handle={statusPopover}>
            <PopoverTrigger render={<InlineButton tone="muted" />}>
              <span
                className={cn(
                  "text-xs font-normal",
                  !resumingServerUpdate && status.tone === "error" && "text-destructive",
                )}
              >
                {resumingServerUpdate ? gt`Restarting` : messages(status.text)}
              </span>
            </PopoverTrigger>
            <PopoverPopup side="bottom" align="start">
              <div className="max-w-80 text-xs wrap-anywhere">
                {path ? <RelayPath {...path} details /> : transport}
                <p className="text-muted-foreground whitespace-pre-wrap">{statusTooltip}</p>
              </div>
            </PopoverPopup>
          </Popover>
        </>
      }
      subtitle={
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="min-w-0 truncate">
            {path ? (
              <PopoverTrigger
                handle={statusPopover}
                openOnHover
                tabIndex={-1}
                className="max-w-full"
                render={<InlineButton tone="muted" />}
              >
                <span className="truncate font-normal">
                  <RelayPath {...path} />
                </span>
              </PopoverTrigger>
            ) : (
              transport
            )}
          </span>
          {diagnosis ? (
            <ConnectionDetailsToggle
              expanded={diagnosisOpen}
              onToggle={() => setDiagnosisOpen((open) => !open)}
            />
          ) : null}
          {enabled && versionMismatch ? (
            <span className="max-w-full truncate font-mono text-2xs">
              {isConnected ? serverVersion : lastKnownVersion}
            </span>
          ) : null}
        </span>
      }
      below={
        <>
          {diagnosis?.isError ? (
            <p className="text-xs text-destructive">{diagnosis.headline}</p>
          ) : null}
          {serverUpdateState.status !== "idle" ? (
            <div className="mt-1 max-w-md">
              <ServerUpdateProgress state={serverUpdateState} />
            </div>
          ) : null}
        </>
      }
      detail={
        <>
          {diagnosis && diagnosisOpen ? (
            <ConnectionDiagnosisPanel
              hostLabel={environment.label}
              diagnosis={diagnosis}
              retryAt={connectionState.phase === "backoff" ? connectionState.retryAt : null}
              onRetry={() => void retryNow(environmentId)}
              onAddRoute={relayOnly ? () => onAddRoute(environment) : null}
            />
          ) : null}
          {routesOpen && (
            <div id={`remote-routes-${environmentId}`}>
              <EnvironmentRoutesList
                environment={environment}
                onAddRoute={() => onAddRoute(environment)}
              />
            </div>
          )}
          {permissionsOpen && (
            <div
              id={`remote-permissions-${environmentId}`}
              className="mt-2 border-t border-border/50"
            >
              <SessionPermissions
                environmentId={environmentId}
                connected={isConnected}
                routeContext
              />
              <EnvironmentLinkPermissions target={environment} />
            </div>
          )}
        </>
      }
    >
      <div className="-me-2 flex min-w-0 flex-wrap items-center gap-1 @max-xl/env-row:-ms-2 @max-xl/env-row:flex-1">
        {unsupported &&
        environment.entry.serverUpdateRequired === true &&
        serverUpdateState.status !== "running" ? (
          <OutdatedServerUpdateAction
            environmentId={environmentId}
            serverLabel={`${environment.label} server`}
            fromVersion={serverVersion ?? undefined}
            targetVersion={APP_VERSION}
            switchedOn={environment.entry.enabled}
            label={serverUpdateState.status === "failed" ? gt`Retry update` : gt`Update`}
          />
        ) : null}
        {showUpdateAction ? (
          <ServerUpdateAction
            environmentId={environmentId}
            serverLabel={`${environment.label} server`}
            selfUpdate={resolveServerSelfUpdateCapability(environment.serverConfig)}
            installation={environment.serverConfig?.environment.capabilities.serverInstallation}
            desktopAppUpdate={supportsDesktopAppUpdate(environment.serverConfig)}
            targetVersion={versionMismatch.clientVersion}
            label={serverUpdateState.status === "failed" ? gt`Retry update` : gt`Update`}
            appearance="icon"
          />
        ) : null}
        <Button
          size="compact"
          variant="ghost-muted"
          aria-expanded={routesOpen}
          aria-controls={`remote-routes-${environmentId}`}
          onClick={() => setRoutesOpen((open) => !open)}
        >
          {gt`Routes`}
          <ChevronRightIcon aria-hidden className={cn("size-3", routesOpen && "rotate-90")} />
        </Button>
        <Button
          size="compact"
          variant="ghost-muted"
          aria-expanded={permissionsOpen}
          aria-controls={`remote-permissions-${environmentId}`}
          onClick={() => setPermissionsOpen((open) => !open)}
        >
          <T>Permissions</T>
          <ChevronRightIcon aria-hidden className={cn("size-3", permissionsOpen && "rotate-90")} />
        </Button>
        <div className="ms-auto flex items-center gap-1.5">
          <span className="group/pin inline-flex">
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-lg"
                  disabled={isRemoving}
                  aria-pressed={environment.pinned}
                  aria-label={
                    environment.pinned
                      ? gt`Unpin ${{ label: displayLabel }}`
                      : gt`Pin ${{ label: displayLabel }}`
                  }
                  onClick={pin.toggle}
                />
              }
              label={pin.label}
            >
              {environment.pinned ? (
                <>
                  <PinIcon className="size-4 fill-current text-foreground group-hover/pin:hidden" />
                  <PinOffIcon className="hidden size-4 group-hover/pin:block" />
                </>
              ) : (
                <PinIcon className="size-4 text-muted-foreground/70 group-hover/env-row:text-muted-foreground group-hover/pin:text-foreground" />
              )}
            </SharedTooltipTrigger>
          </span>
          <SharedTooltipTrigger
            render={
              <SettingsSwitch
                checked={enabled}
                disabled={isRemoving || blocked}
                aria-label={
                  enabled
                    ? gt`Switch off ${{ label: displayLabel }}`
                    : gt`Switch on ${{ label: displayLabel }}`
                }
                onCheckedChange={(checked) => onSetEnabled(environmentId, checked)}
              />
            }
            label={blocked ? gt`Client not supported` : enabled ? gt`Switch off` : gt`Switch on`}
          />
          <EnvironmentActionsMenu
            environment={environment}
            size="icon-lg"
            disabled={isRemoving}
            ariaLabel={gt`More actions for ${{ label: displayLabel }}`}
          >
            {mcpUrl ? (
              <MenuItem onClick={() => copyMcpUrl(mcpUrl, { url: mcpUrl })}>
                <T>Copy MCP URL</T>
              </MenuItem>
            ) : null}
            {errorTraceId ? (
              <MenuItem onClick={() => copyTraceId(errorTraceId)}>
                <T>Copy trace ID</T>
              </MenuItem>
            ) : null}
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={() => onRemove(environment)}>
              {isRemoving ? gt`Removing…` : gt`Remove from this device…`}
            </MenuItem>
          </EnvironmentActionsMenu>
        </div>
      </div>
    </EnvironmentRow>
  );
}

function useEnvironmentPinAction({ environmentId, pinned }: EnvironmentPresentation) {
  const gt = useGT();
  const setPinned = useSetEnvironmentPinned();
  return {
    toggle: () => setPinned(environmentId, !pinned),
    label: pinned
      ? gt({ context: "verb, unpin an environment" })`Unpin`
      : gt({ context: "verb, pin an environment" })`Pin`,
  };
}

export function EnvironmentActionsMenu({
  environment,
  size,
  disabled = false,
  ariaLabel,
  children,
}: {
  readonly environment: EnvironmentPresentation;
  readonly size: "icon-sm" | "icon-lg";
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const pin = useEnvironmentPinAction(environment);
  const [renameOpen, setRenameOpen] = useState(false);
  const { connection, environmentId, label, pinned, serverConfig } = environment;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              type="button"
              variant="ghost-muted"
              size={size}
              disabled={disabled}
              aria-label={ariaLabel ?? gt`More actions for this machine`}
            />
          }
        >
          <EllipsisIcon aria-hidden className="size-4" />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setRenameOpen(true)}>
            <PencilIcon />
            <T>Rename…</T>
          </MenuItem>
          <MenuItem onClick={pin.toggle}>
            {pinned ? <PinOffIcon /> : <PinIcon />}
            {pin.label}
          </MenuItem>
          <EnvironmentIconMenu environmentId={environmentId} serverConfig={serverConfig} />
          {children}
        </MenuPopup>
      </Menu>
      <RenameEnvironmentDialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        target={{
          environmentId,
          label,
          serverConfig: connection.phase === "connected" ? serverConfig : null,
        }}
      />
    </>
  );
}

export function LocalEnvironmentRow({
  environment,
}: {
  readonly environment: EnvironmentPresentation;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <EnvironmentRow
      kind={resolveEnvironmentMachineKind(environment.serverConfig)}
      label={environment.label}
      subtitle={
        <>
          <EnvironmentTransportLabel environment={environment} />
          {" · "}
          {connectionStatusTitle(environment.connection, m)}
          {environment.serverConfig
            ? ` · ${
                environment.connection.phase === "connected"
                  ? environment.serverConfig.environment.serverVersion
                  : gt`Last known host version ${{ version: environment.serverConfig.environment.serverVersion }}`
              }`
            : ""}
        </>
      }
    >
      {environment.entry.target._tag === "PrimaryConnectionTarget" ? (
        <EnvironmentActionsMenu environment={environment} size="icon-lg" />
      ) : null}
    </EnvironmentRow>
  );
}

export function LocalEnvironmentMcpUrlRow({ mcpUrl }: { readonly mcpUrl: string }) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const { copyToClipboard: copyMcpUrl } = useCopyMcpUrl();
  const loopback = isLoopbackHostname(new URL(mcpUrl).hostname);
  return (
    <SettingsRow
      {...setting("mcp-url")}
      description={
        loopback
          ? gt`Give this URL to an agent running on this machine: ${{ url: mcpUrl }}`
          : gt`Give this URL to an agent that can reach this environment: ${{ url: mcpUrl }}`
      }
      control={
        <Button size="sm" variant="outline" onClick={() => copyMcpUrl(mcpUrl, { url: mcpUrl })}>
          <T>Copy</T>
        </Button>
      }
    />
  );
}
