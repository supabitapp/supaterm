import { usePreparedConnection } from "../../state/session";
import { EnvironmentLinkPermissions } from "./EnvironmentLinkPermissions";
import { SessionPermissions } from "./SessionPermissions";
import {
  ChevronRightIcon,
  ChevronsLeftRightIcon,
  EllipsisIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  RouteIcon,
} from "@supaterm/icons";
import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { type EnvironmentId, resolveEnvironmentMachineKind } from "@supaterm/contracts";
import {
  connectionRoutes,
  hasSavedBearerRoute,
  connectionErrorText,
  connectionStatusText,
  environmentMcpUrl,
  localEnvironmentMcpUrl,
  type ConnectionCatalogEntry,
} from "@supaterm/client-runtime/connection";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { cn } from "../../lib/utils";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { EnvironmentIconMenu } from "./EnvironmentIconPicker";
import { RenameEnvironmentDialog } from "./RenameEnvironmentDialog";
import { EnvironmentRoutesList } from "./EnvironmentRoutesList";
import {
  ConnectionDiagnosisPanel,
  ConnectionDiagnosisSummary,
  useConnectionDiagnosis,
} from "./ConnectionDiagnosisDetails";
import { EnvironmentRow, environmentTransportLabel } from "./EnvironmentRow";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button, InlineButton } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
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
import { useGT, msg, T, useMessages, plural, part, type Msg } from "gt-react";

type SavedBackendListRowProps = {
  readonly initialRoutesOpen?: boolean;
  environment: EnvironmentPresentation;
  removingEnvironmentId: EnvironmentId | null;
  onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  onSetPinned: (environmentId: EnvironmentId, pinned: boolean) => void;
  onRemove: (environment: EnvironmentPresentation) => void;
  onAddRoute: (environment: EnvironmentPresentation) => void;
};

export function savedBackendStatus(environment: EnvironmentPresentation): {
  readonly text: string | Msg;
  readonly tone: "muted" | "warning" | "error";
} {
  if (!environment.entry.enabled && environment.connection.phase !== "unsupported")
    return { text: msg({ context: "environment switched off" })`Off`, tone: "muted" };
  const { connection } = environment;
  switch (connection.phase) {
    case "connected":
      return { text: msg("Connected"), tone: "muted" };
    case "connecting":
      return { text: msg("Connecting"), tone: "warning" };
    case "reconnecting":
      return { text: msg("Reconnecting"), tone: "warning" };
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
          description: error.message,
        }),
      );
    },
  });
}

export function SavedBackendListRow({
  initialRoutesOpen = false,
  environment,
  removingEnvironmentId,
  onSetEnabled,
  onSetPinned,
  onRemove,
  onAddRoute,
}: SavedBackendListRowProps) {
  const messages = useMessages();
  const gt = useGT();
  const m = useMessages();
  const [renameOpen, setRenameOpen] = useState(false);
  const [routesOpen, setRoutesOpen] = useState(initialRoutesOpen);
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
          description: error.message,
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
  const machineKind = resolveEnvironmentMachineKind(environment.serverConfig);
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const {
    diagnosis: currentDiagnosis,
    state: connectionState,
    relayOnly,
  } = useConnectionDiagnosis(environment);
  const diagnosis = resumingServerUpdate ? null : currentDiagnosis;
  const prepared = usePreparedConnection(environmentId);
  const connectedTarget = isConnected && prepared._tag === "Some" ? prepared.value.target : null;
  const mcpUrl = environmentMcpUrl({ entry: environment.entry, connectedTarget });
  const routeCount = connectionRoutes(environment.entry).length;
  const subtitleText = [
    environmentTransportLabel(environment, undefined, m),
    // The headline below names the failure in full.
    diagnosis ? null : resumingServerUpdate ? gt`Restarting` : m(status.text),
    enabled && versionMismatch ? serverVersion : null,
  ]
    .filter((value): value is string => value !== null)
    .join(" · ");

  const showUpdateAction =
    enabled &&
    isConnected &&
    versionMismatch !== null &&
    (serverUpdateState.status === "idle" || serverUpdateState.status === "failed");

  const statusTooltip = `${environmentTransportLabel(environment, undefined, m)}\n${
    unsupported
      ? (connectionErrorText(environment.connection, messages) ??
        connectionStatusText(environment.connection, messages))
      : enabled
        ? connectionStatusText(environment.connection, messages)
        : gt`Switched off`
  }${
    versionMismatch
      ? `\n${gt`Update available: ${{ serverVersion: versionMismatch.serverVersion }} → ${{ clientVersion: versionMismatch.clientVersion }}`}`
      : ""
  }`;

  return (
    <EnvironmentRow
      kind={machineKind}
      label={environment.label}
      dimmed={!enabled}
      status={
        <Popover>
          <PopoverTrigger render={<InlineButton tone="muted" />}>
            <span
              className={cn(
                "text-xs font-normal",
                !resumingServerUpdate && status.tone === "error" && "text-destructive",
                !resumingServerUpdate && status.tone === "warning" && "text-warning-foreground",
              )}
            >
              {resumingServerUpdate ? gt`Restarting` : m(status.text)}
            </span>
          </PopoverTrigger>
          <PopoverPopup side="bottom" align="start">
            <p className="max-w-80 text-xs wrap-anywhere whitespace-pre-wrap">{statusTooltip}</p>
          </PopoverPopup>
        </Popover>
      }
      subtitle={
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <Tooltip>
            {/* The status can change while the tooltip is open, and base-ui only
                re-measures the popup when the trigger's payload changes. */}
            <TooltipTrigger
              payload={statusTooltip}
              render={
                <span
                  className={cn(
                    "min-w-0 truncate",
                    enabled &&
                      status.tone === "error" &&
                      !resumingServerUpdate &&
                      !diagnosis &&
                      "text-destructive",
                  )}
                />
              }
            >
              {subtitleText}
            </TooltipTrigger>
            <TooltipPopup side="top">{statusTooltip}</TooltipPopup>
          </Tooltip>
          {enabled && versionMismatch ? (
            <span className="max-w-full truncate font-mono text-2xs">{serverVersion}</span>
          ) : null}
        </span>
      }
      below={
        <>
          {diagnosis ? (
            <ConnectionDiagnosisSummary
              diagnosis={diagnosis}
              retryAt={connectionState.phase === "backoff" ? connectionState.retryAt : null}
              attempt={connectionState.attempt}
              expanded={diagnosisOpen}
              onToggle={() => setDiagnosisOpen((open) => !open)}
            />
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
          {renameOpen && (
            <RenameEnvironmentDialog
              open
              onOpenChange={setRenameOpen}
              target={{
                environmentId,
                label: environment.label,
                serverConfig: isConnected ? environment.serverConfig : null,
              }}
            />
          )}
          {diagnosis && diagnosisOpen ? (
            <ConnectionDiagnosisPanel
              hostLabel={environment.label}
              diagnosis={diagnosis}
              onRetry={() => void retryNow(environmentId)}
              onAddRoute={relayOnly ? () => onAddRoute(environment) : null}
            />
          ) : null}
          {routesOpen && (
            <EnvironmentRoutesList
              environment={environment}
              onAddRoute={() => onAddRoute(environment)}
            />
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
      <div className="flex flex-col items-end gap-4 sm:flex-row sm:items-center sm:gap-1">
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
        <div className="flex items-center gap-1">
          <Button
            size="micro"
            variant="ghost-muted"
            aria-expanded={routesOpen}
            onClick={() => setRoutesOpen((open) => !open)}
          >
            {routeCount === 1
              ? gt`Routes`
              : gt`${plural(
                  { count: routeCount },
                  {
                    one: part`${{ count: routeCount }} route`,
                    other: part`${{ count: routeCount }} routes`,
                  },
                )}`}
            <ChevronRightIcon aria-hidden className={cn("size-3", routesOpen && "rotate-90")} />
          </Button>
          <Button
            size="micro"
            variant="ghost-muted"
            aria-expanded={permissionsOpen}
            aria-controls={`remote-permissions-${environmentId}`}
            onClick={() => setPermissionsOpen((open) => !open)}
          >
            <T>Permissions</T>
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3", permissionsOpen && "rotate-90")}
            />
          </Button>
          <span className="group/pin inline-flex">
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  disabled={isRemoving}
                  aria-pressed={environment.pinned}
                  aria-label={
                    environment.pinned
                      ? gt`Unpin ${{ label: environment.label }}`
                      : gt`Pin ${{ label: environment.label }}`
                  }
                  onClick={() => onSetPinned(environmentId, !environment.pinned)}
                />
              }
              label={
                environment.pinned
                  ? gt({ context: "verb, unpin an environment" })`Unpin`
                  : gt({ context: "verb, pin an environment" })`Pin`
              }
            >
              {environment.pinned ? (
                <>
                  <PinIcon className="size-3.5 fill-current text-foreground group-hover/pin:hidden" />
                  <PinOffIcon className="hidden size-3.5 group-hover/pin:block" />
                </>
              ) : (
                <PinIcon className="size-3.5 text-muted-foreground/55 group-hover/env-row:text-muted-foreground group-hover/pin:text-foreground" />
              )}
            </SharedTooltipTrigger>
          </span>
          <SharedTooltipTrigger
            render={
              <Switch
                size="sm"
                checked={enabled}
                disabled={isRemoving || blocked}
                aria-label={
                  enabled
                    ? gt`Switch off ${{ label: environment.label }}`
                    : gt`Switch on ${{ label: environment.label }}`
                }
                onCheckedChange={(checked) => onSetEnabled(environmentId, checked)}
              />
            }
            label={blocked ? gt`Client not supported` : enabled ? gt`Switch off` : gt`Switch on`}
          />
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  disabled={isRemoving}
                  aria-label={gt`More actions for ${{ label: environment.label }}`}
                />
              }
            >
              <EllipsisIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => setRenameOpen(true)}>
                <PencilIcon />
                <T>Rename…</T>
              </MenuItem>
              <MenuItem onClick={() => onSetPinned(environmentId, !environment.pinned)}>
                {environment.pinned ? <PinOffIcon /> : <PinIcon />}
                {environment.pinned
                  ? gt({ context: "verb, unpin an environment" })`Unpin`
                  : gt({ context: "verb, pin an environment" })`Pin`}
              </MenuItem>
              <EnvironmentIconMenu
                environmentId={environmentId}
                serverConfig={environment.serverConfig}
              />
              <MenuItem onClick={() => setRoutesOpen((open) => !open)}>
                <RouteIcon />
                {routesOpen ? gt`Hide routes` : gt`Routes`}
              </MenuItem>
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
            </MenuPopup>
          </Menu>
        </div>
      </div>
    </EnvironmentRow>
  );
}

export function LocalEnvironmentMcpUrlRow({ entry }: { readonly entry: ConnectionCatalogEntry }) {
  const setting = useSearchableSetting();
  const gt = useGT();
  const { copyToClipboard: copyMcpUrl } = useCopyMcpUrl();
  const mcpUrl = localEnvironmentMcpUrl({ entry });
  if (mcpUrl === null) return null;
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

export function EmptyRemoteEnvironments() {
  const gt = useGT();
  return (
    <Empty className="min-h-52">
      <EmptyMedia variant="icon">
        <ChevronsLeftRightIcon />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          <T>No saved remote environments</T>
        </EmptyTitle>
        <EmptyDescription>
          {gt`Click “Add environment” to pair another environment.`}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
