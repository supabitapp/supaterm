import { SharedThreadsSettings } from "./SharedThreadsSettings";
import { Link, useNavigate } from "@tanstack/react-router";
import { useAccessEnvironment } from "./useAccessEnvironment";
import {
  connectionStatusTitle,
  localEnvironmentMcpUrl,
  routeHttpBaseUrl,
} from "@supaterm/client-runtime/connection";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import {
  type AccessClientSession,
  connectedPairingEndpoints,
  createRelayPairingEndpoint,
  delegatableScopes,
  type DeviceInvitation,
  endpointDefaultPreferenceKey,
  environmentAccessLists,
  invitationDetails,
  isTailscaleHttpsEndpoint,
  previewTunnelTarget,
  resolvePairingLinkRoutes,
  resolvePairingShareValue,
  resolveShareableOrigin,
  revokedOtherClientsMessage,
  selectPairingEndpoint,
  summarizeAuthorizedClients,
} from "@supaterm/client-runtime/environment-access";
import { SessionPermissions } from "./SessionPermissions";
import { CircleAlertIcon, EllipsisIcon, PencilIcon, PinIcon, PinOffIcon } from "@supaterm/icons";
import { useAtomValue } from "@effect/atom-react";
import { type ReactNode, useRef, useState } from "react";
import {
  AuthSettingsWriteScope,
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  AuthEnvironmentMaintainScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { DesktopServerExposureState, DesktopWslState } from "@supaterm/contracts/ipc";
import type { AdvertisedEndpoint } from "@supaterm/contracts/remoteAccess";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { useUpdateEnvironmentSettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import {
  isPublicRelayActive,
  PublicRelaySettings,
  usePublicRelayStatus,
} from "./PublicRelaySettings";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { useSetEnvironmentPinned } from "../../hooks/useEnvironmentPin";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { PairingLinkCreatedDialog } from "./PairingLinkCreatedDialog";
import {
  applyWslEnableSelection,
  isWslSettingsRowVisible,
  resolveLocalVersionStatusLabel,
  resolveTailscaleHttpsRow,
  isServerNetworkAccessible,
  resolveTailscaleServeBaseUrl,
} from "./ConnectionsSettings.logic";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SettingsSearchTarget,
} from "./settingsLayout";
import { ManagedByOrganization } from "../ManagedPolicy";
import { managedSettingDenial } from "@supaterm/client-runtime/managed-policy";
import { useSearchableSetting } from "./settingsSearch";
import { EnvironmentIconMenu } from "./EnvironmentIconPicker";
import { RenameEnvironmentDialog } from "./RenameEnvironmentDialog";
import { UseInAnotherAppDialog } from "../mcp/UseInAnotherAppDialog";
import { textDirection } from "~/textDirection";
import { cn } from "../../lib/utils";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Spinner } from "../ui/spinner";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SettingsSwitch } from "./SettingsSwitch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Button } from "../ui/button";
import { connectionPhaseDotClassName } from "../ConnectionStatusDot";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { useUiStateStore } from "~/uiStateStore";
import {
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "~/versionSkew";
import { authEnvironment } from "~/state/auth";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionState,
  usePreparedConnection,
} from "~/state/session";
import { useEnvironmentQuery } from "~/state/query";
import {
  desktopNetworkAccessStateAtom,
  refreshDesktopNetworkAccessState,
} from "~/state/desktopNetworkAccess";
import {
  desktopWslAccessStateAtom,
  refreshDesktopWslState,
  setDesktopWslState,
} from "~/state/desktopWslState";
import { useDesktopUpdateState } from "~/state/desktopUpdate";
import {
  type EnvironmentPresentation,
  useEnvironment,
  useEnvironments,
  usePrimaryEnvironment,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "~/state/server";
import { ServerUpdateAction, ServerUpdateProgress } from "../ServerUpdateAction";
import {
  AdvertisedEndpointListRow,
  AddDeviceButton,
  RevokeOtherClientsButton,
  NetworkAccessDescription,
  PairingClientsList,
} from "./AuthorizedClientsSettings";
import { ITEM_ROW_CLASSNAME } from "./itemRows";
import { LocalEnvironmentMcpUrlRow } from "./SavedEnvironmentRows";
import { T, useGT, useMessages, Var } from "gt-react";

const DEFAULT_TAILSCALE_SERVE_PORT = 443;
const EMPTY_ADVERTISED_ENDPOINTS: ReadonlyArray<AdvertisedEndpoint> = [];

// Sentinels for the consolidated WSL backend picker. The colon is
// rejected by DISTRO_NAME_PATTERN (validated on the desktop side) so
// neither can collide with a real distro name.
const BACKEND_VALUE_DEFAULT_WSL = "backend:default-wsl";
const BACKEND_VALUE_WSL_OFF = "backend:wsl-off";

// Subscribes on its own so desktop download progress does not re-render the page.
function LocalVersionStatusLabel() {
  const resolve = useMessages();
  const updateState = useDesktopUpdateState();
  return (
    <span className="text-xs text-muted-foreground">
      {resolveLocalVersionStatusLabel(updateState, resolve)}
    </span>
  );
}

function accessNetworkSettings(
  environment: EnvironmentPresentation | null,
  { isPrimaryAccess, canWriteAccess }: ReturnType<typeof useAccessEnvironment>,
) {
  const config = environment?.serverConfig;
  const capabilities = config?.environment.capabilities;
  const canUseMcp = canWriteAccess && capabilities?.mcpApprovalCodes === true;
  const threadLinksOpenApp =
    config && capabilities?.threadLinksSetting ? config.settings.threadLinksOpenApp : null;
  if (!isPrimaryAccess && threadLinksOpenApp === null && !canUseMcp) return null;
  return {
    mcpUrl: isPrimaryAccess && environment ? localEnvironmentMcpUrl(environment) : null,
    canUseMcp,
    threadLinksOpenApp,
  };
}

export function AccessSettings() {
  const gt = useGT();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const access = useAccessEnvironment(environments, primaryEnvironmentId);
  const { candidates, accessEnvironmentId } = access;
  const m = useMessages();
  const accessSessionState = useEnvironmentSessionState(accessEnvironmentId);
  const clientsUnavailable = accessSessionState.data !== null && !access.canAccessClients;
  const accessEnvironment = useEnvironment(accessEnvironmentId);
  const preview = previewTunnelTarget(accessEnvironment, access.canWriteAccess, m);
  const network = accessNetworkSettings(accessEnvironment, access);
  const picker =
    candidates.length > 1 && accessEnvironmentId !== null ? (
      <Select
        value={accessEnvironmentId}
        onValueChange={(next) => {
          if (next === null) return;
          void navigate({
            replace: true,
            resetScroll: false,
            search: true,
            state: { settingsAccessEnvironmentId: next },
          });
        }}
      >
        <SelectTrigger
          variant="ghost"
          size="sm"
          className="-ms-1.5 w-auto min-w-0 max-w-full"
          aria-label={gt`Environment`}
        >
          <SelectValue>
            {(value: EnvironmentId) => {
              const environment = candidates.find((candidate) => candidate.environmentId === value);
              if (!environment) return null;
              const label = settingsScopeEnvironmentLabel(environment, candidates);
              return <span dir={textDirection(label)}>{label}</span>;
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {candidates.map((environment) => {
            const label = settingsScopeEnvironmentLabel(environment, candidates);
            return (
              <SelectItem
                hideIndicator
                key={environment.environmentId}
                value={environment.environmentId}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <EnvironmentMachineIcon
                    aria-hidden
                    kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                    className="size-3.5 shrink-0"
                  />
                  <span className="min-w-0 truncate" dir={textDirection(label)}>
                    {label}
                  </span>
                  {environment.connection.phase !== "connected" ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      <T>Offline</T>
                    </span>
                  ) : null}
                </span>
              </SelectItem>
            );
          })}
        </SelectPopup>
      </Select>
    ) : null;
  // Keyed so pairing credentials and pending work never carry over to another environment.
  return (
    <SettingsPageContainer
      searchTargetFallbacks={{
        "authorized-clients": clientsUnavailable ? "add-device" : undefined,
        "mcp-url": accessEnvironment && !network?.mcpUrl ? "connections-environment" : undefined,
        "preview-tunnel":
          accessEnvironment?.serverConfig && preview === null
            ? "connections-environment"
            : undefined,
        "thread-links-open-app":
          accessEnvironment?.serverConfig && network?.threadLinksOpenApp == null
            ? "connections-environment"
            : undefined,
        "network-and-server":
          accessEnvironment?.serverConfig && !accessSessionState.isPending && !network
            ? "connections-environment"
            : undefined,
      }}
    >
      <AccessSettingsContent
        key={accessEnvironmentId ?? "none"}
        access={access}
        accessEnvironment={accessEnvironment}
        network={network}
        accessEnvironmentPicker={picker}
        preview={preview}
        accessSessionState={accessSessionState}
      />
    </SettingsPageContainer>
  );
}

function AccessMachineHeader({
  environment,
  picker,
  accessPending,
  canWriteAccess,
  children,
}: {
  readonly environment: EnvironmentPresentation;
  readonly picker: ReactNode;
  readonly accessPending: boolean;
  readonly canWriteAccess: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const setPinned = useSetEnvironmentPinned();
  const [renaming, setRenaming] = useState(false);
  const { environmentId, label, connection, serverConfig, pinned } = environment;
  const connected = connection.phase === "connected";
  return (
    <SettingsSearchTarget id="add-device" className="@container/machine px-3 py-3.5 sm:px-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 @min-[26rem]/machine:flex">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background shadow-xs/10 dark:bg-input/72">
            <EnvironmentMachineIcon
              aria-hidden
              kind={resolveEnvironmentMachineKind(serverConfig)}
              className="size-4.5"
            />
          </span>
          <div className="min-w-0 flex-1">
            {picker ?? (
              <h3 className="text-sm font-semibold wrap-anywhere" dir={textDirection(label)}>
                {label}
              </h3>
            )}
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  connectionPhaseDotClassName(connection.phase),
                )}
              />
              {connectionStatusTitle(connection, m)}
            </p>
          </div>
        </div>
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={gt`More actions for this machine`}
              />
            }
          >
            <EllipsisIcon aria-hidden className="size-4" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => setRenaming(true)}>
              <PencilIcon />
              <T>Rename…</T>
            </MenuItem>
            <MenuItem onClick={() => setPinned(environmentId, !pinned)}>
              {pinned ? <PinOffIcon /> : <PinIcon />}
              {pinned
                ? gt({ context: "verb, unpin an environment" })`Unpin`
                : gt({ context: "verb, pin an environment" })`Pin`}
            </MenuItem>
            <EnvironmentIconMenu environmentId={environmentId} serverConfig={serverConfig} />
          </MenuPopup>
        </Menu>
        {children ? (
          <div className="col-span-full flex @max-[26rem]/machine:*:flex-1">{children}</div>
        ) : null}
      </div>
      {connected && !canWriteAccess ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {accessPending ? gt`Loading…` : gt`This connection cannot grant access to other devices.`}
        </p>
      ) : null}
      <RenameEnvironmentDialog
        open={renaming}
        onOpenChange={setRenaming}
        target={{ environmentId, label, serverConfig: connected ? serverConfig : null }}
      />
    </SettingsSearchTarget>
  );
}

function AccessSettingsContent({
  access,
  accessEnvironment,
  network,
  accessEnvironmentPicker,
  preview,
  accessSessionState,
}: {
  readonly access: ReturnType<typeof useAccessEnvironment>;
  readonly accessEnvironment: EnvironmentPresentation | null;
  readonly network: ReturnType<typeof accessNetworkSettings>;
  readonly accessEnvironmentPicker: ReactNode;
  readonly preview: ReturnType<typeof previewTunnelTarget>;
  readonly accessSessionState: ReturnType<typeof useEnvironmentSessionState>;
}) {
  const { accessEnvironmentId, isPrimaryAccess, canReadAccess, canWriteAccess, canAccessClients } =
    access;
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const desktopBridge = window.desktopBridge;
  const { environments } = useEnvironments();
  const primaryEnvironment = usePrimaryEnvironment();
  const primaryEnvironmentId = primaryEnvironment?.environmentId ?? null;
  const currentAuthPolicy = desktopBridge ? null : (accessSessionState.data?.auth.policy ?? null);
  const [desktopServerExposureMutationError, setDesktopServerExposureMutationError] = useState<
    string | null
  >(null);
  const [desktopAccessManagementMutationError, setDesktopAccessManagementMutationError] = useState<
    string | null
  >(null);
  const [invitations, setInvitations] = useState<ReadonlyMap<string, DeviceInvitation>>(
    () => new Map(),
  );
  const [invitationId, setInvitationId] = useState<string | null>(null);
  const invitation = invitationId === null ? undefined : invitations.get(invitationId);
  const pairingLinkTriggerRef = useRef<HTMLButtonElement | null>(null);
  const handleCreated = (created: DeviceInvitation) => {
    setInvitations((current) => new Map(current).set(created.id, created));
    setInvitationId(created.id);
  };
  const [revokingDesktopPairingLinkId, setRevokingDesktopPairingLinkId] = useState<string | null>(
    null,
  );
  const [revokingDesktopClientSessionId, setRevokingDesktopClientSessionId] = useState<
    string | null
  >(null);
  const [isRevokingOtherDesktopClients, setIsRevokingOtherDesktopClients] = useState(false);
  const [isUpdatingDesktopServerExposure, setIsUpdatingDesktopServerExposure] = useState(false);
  const [isUpdatingTailscaleServe, setIsUpdatingTailscaleServe] = useState(false);
  const [isUpdatingWslBackend, setIsUpdatingWslBackend] = useState(false);
  const [desktopWslMutationError, setDesktopWslMutationError] = useState<string | null>(null);
  type PendingWslChange =
    | { readonly kind: "disable"; readonly wasWslOnly: boolean }
    | { readonly kind: "distro"; readonly nextDistro: string | null }
    | { readonly kind: "enable"; readonly nextDistro: string | null }
    | { readonly kind: "wsl-only"; readonly nextValue: boolean };
  const [pendingWslChange, setPendingWslChange] = useState<PendingWslChange | null>(null);
  const isWslConfirmDialogOpen = pendingWslChange !== null;
  const [isTailscaleServeSetupOpen, setIsTailscaleServeSetupOpen] = useState(false);
  const [disableTailscaleServeDialogOpen, setDisableTailscaleServeDialogOpen] = useState(false);
  const [tailscaleServePortInput, setTailscaleServePortInput] = useState(
    String(DEFAULT_TAILSCALE_SERVE_PORT),
  );
  const [tailscaleServePortInUse, setTailscaleServePortInUse] = useState<number | null>(null);
  const tailscaleServePortInputRef = useRef<HTMLInputElement>(null);
  const [pendingDesktopServerExposureMode, setPendingDesktopServerExposureMode] = useState<
    DesktopServerExposureState["mode"] | null
  >(null);
  const primaryServerConfig = primaryEnvironment?.serverConfig ?? null;
  const primaryVersionMismatch = resolveServerConfigVersionMismatch(primaryServerConfig);
  const primaryServerUpdateState = useAtomValue(
    serverEnvironment.updateStateAtom(primaryEnvironmentId),
  );
  const [isAdvertisedEndpointListExpanded, setIsAdvertisedEndpointListExpanded] = useState(false);
  const defaultAdvertisedEndpointKey = useUiStateStore(
    (state) => state.defaultAdvertisedEndpointKey,
  );
  const setDefaultAdvertisedEndpointKey = useUiStateStore(
    (state) => state.setDefaultAdvertisedEndpointKey,
  );
  const accessPreparedConnection = Option.getOrNull(
    usePreparedConnection(isPrimaryAccess ? null : accessEnvironmentId),
  );
  const updateAccessSettings = useUpdateEnvironmentSettings(accessEnvironmentId);
  const canListShares = useEnvironmentScope(accessEnvironmentId, AuthOrchestrationReadScope);
  const canWriteAccessSettings = useEnvironmentScope(accessEnvironmentId, AuthSettingsWriteScope);
  const canMaintain = useEnvironmentScope(accessEnvironmentId, AuthEnvironmentMaintainScope);
  const canManageLocalBackend = isPrimaryAccess && !isLocalEnvironmentDisabled() && canMaintain;
  const updatePrimarySettings = useUpdatePrimarySettings();
  const canWriteSettings = useEnvironmentScope(primaryEnvironmentId, AuthSettingsWriteScope);
  const authAccessChanges = useEnvironmentQuery(
    canReadAccess && accessEnvironmentId !== null
      ? authEnvironment.accessChanges({
          environmentId: accessEnvironmentId,
          input: null,
        })
      : null,
    m,
  );
  const revokePairingLink = useAtomCommand(authEnvironment.revokePairingLink, {
    reportFailure: false,
  });
  const revokeClient = useAtomCommand(authEnvironment.revokeClient, { reportFailure: false });
  const revokeOtherClients = useAtomCommand(authEnvironment.revokeOtherClients, {
    reportFailure: false,
  });
  const desktopNetworkAccess = useEnvironmentQuery(
    canManageLocalBackend && desktopBridge ? desktopNetworkAccessStateAtom : null,
    m,
  );
  const desktopWsl = useEnvironmentQuery(
    canManageLocalBackend && desktopBridge ? desktopWslAccessStateAtom : null,
    m,
  );
  const desktopWslState = desktopWsl.data;
  const desktopWslError = desktopWslMutationError ?? desktopWsl.error;
  const isLoadingWslState = desktopWsl.isPending && desktopWsl.data === null;
  const desktopServerExposureState = desktopNetworkAccess.data?.serverExposureState ?? null;
  const desktopAdvertisedEndpoints =
    desktopNetworkAccess.data?.advertisedEndpoints ?? EMPTY_ADVERTISED_ENDPOINTS;
  const tailscaleHttpsEndpoint = desktopAdvertisedEndpoints.find(isTailscaleHttpsEndpoint) ?? null;
  const desktopServerExposureError =
    desktopServerExposureMutationError ?? desktopNetworkAccess.error;
  const desktopAccessManagementError =
    desktopAccessManagementMutationError ?? authAccessChanges.error;
  const isLoadingDesktopAccessManagement =
    authAccessChanges.isPending && authAccessChanges.data === null;
  const accessLists =
    authAccessChanges.data?.type === "snapshot"
      ? environmentAccessLists(authAccessChanges.data.payload)
      : null;
  const visibleDesktopPairingLinks = accessLists?.pairingLinks ?? [];
  const desktopClientSessions = accessLists?.clientSessions ?? [];
  const isLocalBackendNetworkAccessible = desktopBridge
    ? desktopServerExposureState?.mode === "network-accessible"
    : isServerNetworkAccessible({
        authPolicy: currentAuthPolicy,
        directEndpoints: accessEnvironment?.serverConfig?.directEndpoints,
      });
  const networkStatusKnown = desktopBridge
    ? desktopServerExposureState !== null
    : currentAuthPolicy === "loopback-browser" || currentAuthPolicy === "remote-reachable";
  const trimmedTailscaleServePortInput = tailscaleServePortInput.trim();
  const parsedTailscaleServePort = Number(trimmedTailscaleServePortInput);
  const isTailscaleServePortValid =
    /^\d+$/u.test(trimmedTailscaleServePortInput) &&
    Number.isInteger(parsedTailscaleServePort) &&
    parsedTailscaleServePort >= 1 &&
    parsedTailscaleServePort <= 65_535;

  const tailscaleServePortError =
    trimmedTailscaleServePortInput !== "" && !isTailscaleServePortValid
      ? gt`Enter a port from 1 to 65535.`
      : tailscaleServePortInUse === parsedTailscaleServePort
        ? gt`Port ${{ port: tailscaleServePortInUse }} on Tailscale already serves another app. Pick another HTTPS port.`
        : null;
  const pendingTailscaleServeBaseUrl = resolveTailscaleServeBaseUrl(
    tailscaleHttpsEndpoint,
    parsedTailscaleServePort,
    isTailscaleServePortValid,
  );

  const handleDesktopServerExposureChange = async (checked: boolean) => {
    if (
      !desktopBridge ||
      primaryEnvironmentId === null ||
      !readEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope)
    )
      return;
    setIsUpdatingDesktopServerExposure(true);
    setDesktopServerExposureMutationError(null);
    try {
      await desktopBridge.setServerExposureMode(checked ? "network-accessible" : "local-only");
      refreshDesktopNetworkAccessState();
      setPendingDesktopServerExposureMode(null);
      setIsUpdatingDesktopServerExposure(false);
    } catch (error) {
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to update network exposure.`;
      setPendingDesktopServerExposureMode(null);
      setDesktopServerExposureMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not update network access`,
          description: message,
        }),
      );
      setIsUpdatingDesktopServerExposure(false);
    }
  };

  const handleConfirmDesktopServerExposureChange = () => {
    if (pendingDesktopServerExposureMode === null) return;
    const checked = pendingDesktopServerExposureMode === "network-accessible";
    void handleDesktopServerExposureChange(checked);
  };

  const handleConfirmTailscaleServeSetup = async () => {
    if (
      !desktopBridge ||
      primaryEnvironmentId === null ||
      !readEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope)
    )
      return;
    if (!isTailscaleServePortValid) return;
    setIsUpdatingTailscaleServe(true);
    setDesktopServerExposureMutationError(null);
    const settled = await settlePromise(async () => {
      await desktopBridge.setTailscaleServeEnabled({
        enabled: true,
        port: parsedTailscaleServePort,
      });
      refreshDesktopNetworkAccessState();
      setIsTailscaleServeSetupOpen(false);
    });
    if (settled._tag === "Failure") {
      const error = Cause.squash(settled.cause);
      if (error instanceof Error && error.message.includes("DesktopTailscaleServePortInUseError")) {
        setTailscaleServePortInUse(parsedTailscaleServePort);
        setIsUpdatingTailscaleServe(false);
        return;
      }
      const message =
        error instanceof Error ? error.message : gt`Failed to configure Tailscale HTTPS.`;
      setDesktopServerExposureMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not set up Tailscale HTTPS`,
          description: message,
        }),
      );
    }
    setIsUpdatingTailscaleServe(false);
  };

  const handleStartTailscaleServeSetup = () => {
    setTailscaleServePortInput(
      String(desktopServerExposureState?.tailscaleServePort ?? DEFAULT_TAILSCALE_SERVE_PORT),
    );
    setTailscaleServePortInUse(null);
    setIsTailscaleServeSetupOpen(true);
  };

  const enabledTailscaleServePort = desktopServerExposureState?.tailscaleServePort;
  const handleConfirmTailscaleServeDisable = async () => {
    if (
      !desktopBridge ||
      primaryEnvironmentId === null ||
      !readEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope)
    )
      return;
    setIsUpdatingTailscaleServe(true);
    setDesktopServerExposureMutationError(null);
    const settled = await settlePromise(async () => {
      await desktopBridge.setTailscaleServeEnabled({
        enabled: false,
        port: enabledTailscaleServePort ?? DEFAULT_TAILSCALE_SERVE_PORT,
      });
      refreshDesktopNetworkAccessState();
      setDisableTailscaleServeDialogOpen(false);
    });
    if (settled._tag === "Failure") {
      const error = Cause.squash(settled.cause);
      const message =
        error instanceof Error ? error.message : gt`Failed to disable Tailscale HTTPS.`;
      setDesktopServerExposureMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not disable Tailscale HTTPS`,
          description: message,
        }),
      );
    }
    setIsUpdatingTailscaleServe(false);
  };

  const handleStartTailscaleServeDisable = () => {
    setDisableTailscaleServeDialogOpen(true);
  };

  const handleRevokeDesktopPairingLink = async (id: string) => {
    if (
      accessEnvironmentId === null ||
      !readEnvironmentScope(accessEnvironmentId, AuthAccessWriteScope)
    )
      return;
    setRevokingDesktopPairingLinkId(id);
    setDesktopAccessManagementMutationError(null);
    const result = await revokePairingLink({ environmentId: accessEnvironmentId, input: { id } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to revoke pairing link.`;
      setDesktopAccessManagementMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not revoke pairing link`,
          description: message,
        }),
      );
    }
    setRevokingDesktopPairingLinkId(null);
  };

  const handleRevokeDesktopClientSession = async (sessionId: AccessClientSession["sessionId"]) => {
    if (
      accessEnvironmentId === null ||
      !readEnvironmentScope(accessEnvironmentId, AuthAccessWriteScope)
    )
      return;
    setRevokingDesktopClientSessionId(sessionId);
    setDesktopAccessManagementMutationError(null);
    const result = await revokeClient({ environmentId: accessEnvironmentId, input: { sessionId } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to revoke client access.`;
      setDesktopAccessManagementMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not revoke client access`,
          description: message,
        }),
      );
    }
    setRevokingDesktopClientSessionId(null);
  };

  const handleRevokeOtherDesktopClients = async () => {
    if (
      accessEnvironmentId === null ||
      !readEnvironmentScope(accessEnvironmentId, AuthAccessWriteScope)
    )
      return;
    setIsRevokingOtherDesktopClients(true);
    setDesktopAccessManagementMutationError(null);
    const result = await revokeOtherClients({ environmentId: accessEnvironmentId, input: null });
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: revokedOtherClientsMessage(result.value, m),
        description: gt`Other paired clients will need a new pairing link before reconnecting.`,
      });
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to revoke other clients.`;
      setDesktopAccessManagementMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not revoke other clients`,
          description: message,
        }),
      );
    }
    setIsRevokingOtherDesktopClients(false);
  };

  const visibleDesktopNetworkAdvertisedEndpoints = isLocalBackendNetworkAccessible
    ? desktopAdvertisedEndpoints.filter((endpoint) => !isTailscaleHttpsEndpoint(endpoint))
    : [];
  const accessServerConfig = accessEnvironment?.serverConfig ?? null;
  const accessPolicy = accessServerConfig?.managedPolicy;
  // Turning remote access off stays possible; only the way in is managed.
  const remoteClientsDenial = managedCapabilityDenial(accessPolicy, "remoteClients", m);
  const relayActive = isPublicRelayActive(accessServerConfig?.settings, accessPolicy);
  const threadLinksDenial = managedSettingDenial([accessPolicy], ["threadLinksOpenApp"], m);
  const relayStatus = usePublicRelayStatus(accessEnvironmentId);
  const relayEndpointUrl =
    relayStatus?.state === "registered" ? relayStatus.relayEndpoint : undefined;
  const relayEndpoint = relayEndpointUrl ? createRelayPairingEndpoint(relayEndpointUrl) : null;
  // The desktop's addresses are only this machine's.
  const connectedEndpoints =
    isPrimaryAccess || !accessEnvironment
      ? EMPTY_ADVERTISED_ENDPOINTS
      : connectedPairingEndpoints(
          {
            entry: accessEnvironment.entry,
            directEndpoints: accessServerConfig?.directEndpoints,
            prepared: accessPreparedConnection,
            hostOnlyHttpBaseUrl: isDesktopLocalConnectionTarget(accessEnvironment.entry.target)
              ? routeHttpBaseUrl(accessEnvironment.entry)
              : null,
          },
          m,
        ).filter((endpoint) => endpoint.id !== relayEndpoint?.id);
  const pairingEndpoints = [
    ...visibleDesktopNetworkAdvertisedEndpoints,
    ...(tailscaleHttpsEndpoint ? [tailscaleHttpsEndpoint] : []),
    ...connectedEndpoints,
    ...(relayEndpoint ? [relayEndpoint] : []),
  ];
  const pairingHints = {
    environmentId: accessServerConfig?.environment.environmentId,
    irohRelayUrls: relayStatus?.irohRelayUrls,
    routes: [
      ...pairingEndpoints.flatMap((endpoint) =>
        endpoint.status === "unavailable" || endpoint.id === "public-relay"
          ? []
          : [endpoint.httpBaseUrl],
      ),
      // A connected environment's endpoints already list these, without addresses only this machine can open.
      ...(isPrimaryAccess ? (accessServerConfig?.directEndpoints ?? []) : []).map(
        (endpoint) => endpoint.httpBaseUrl,
      ),
    ],
  };
  const defaultDesktopNetworkAdvertisedEndpoint = selectPairingEndpoint(
    visibleDesktopNetworkAdvertisedEndpoints,
    defaultAdvertisedEndpointKey,
  );
  const defaultDesktopAdvertisedEndpoint =
    defaultDesktopNetworkAdvertisedEndpoint ??
    selectPairingEndpoint(
      [
        ...(tailscaleHttpsEndpoint ? [tailscaleHttpsEndpoint] : []),
        ...connectedEndpoints,
        ...(relayEndpoint ? [relayEndpoint] : []),
      ],
      defaultAdvertisedEndpointKey,
    );
  const defaultDesktopAdvertisedEndpointKey = defaultDesktopAdvertisedEndpoint
    ? endpointDefaultPreferenceKey(defaultDesktopAdvertisedEndpoint)
    : null;
  const createdPairing =
    invitation &&
    invitationDetails(invitation, authAccessChanges, ({ credential, relay }) => {
      const routes = resolvePairingLinkRoutes(
        pairingEndpoints,
        pairingHints,
        relay,
        accessServerConfig?.settings,
      );
      const endpoint = selectPairingEndpoint(routes.endpoints, defaultDesktopAdvertisedEndpointKey);
      const endpointUrl =
        endpoint?.httpBaseUrl ??
        desktopServerExposureState?.endpointUrl ??
        (isPrimaryAccess ? resolveShareableOrigin(window.location.href) : null);
      return resolvePairingShareValue(credential, endpointUrl, routes.pairingHints);
    });
  const handleSetDefaultAdvertisedEndpoint = (endpoint: AdvertisedEndpoint) => {
    setDefaultAdvertisedEndpointKey(endpointDefaultPreferenceKey(endpoint));
  };
  const renderNetworkAccessToggle = () => (
    <SettingsSwitch
      checked={desktopServerExposureState?.mode === "network-accessible"}
      disabled={!desktopServerExposureState || isUpdatingDesktopServerExposure}
      onCheckedChange={(checked) => {
        setPendingDesktopServerExposureMode(checked ? "network-accessible" : "local-only");
      }}
      aria-label={gt`Enable network access`}
    />
  );
  const renderEndpointRows = () =>
    isAdvertisedEndpointListExpanded
      ? visibleDesktopNetworkAdvertisedEndpoints.map((endpoint) => {
          const endpointKey = endpointDefaultPreferenceKey(endpoint);
          return (
            <AdvertisedEndpointListRow
              key={endpoint.id}
              endpoint={endpoint}
              isDefault={endpointKey === defaultDesktopAdvertisedEndpointKey}
              onSetDefault={handleSetDefaultAdvertisedEndpoint}
              onSetupTailscaleServe={handleStartTailscaleServeSetup}
              onDisableTailscaleServe={handleStartTailscaleServeDisable}
              isUpdatingTailscaleServe={isUpdatingTailscaleServe}
            />
          );
        })
      : null;
  const applyWslSettingChange = async (apply: () => Promise<DesktopWslState>) => {
    if (
      !desktopBridge ||
      primaryEnvironmentId === null ||
      !readEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope)
    )
      return;
    setIsUpdatingWslBackend(true);
    setDesktopWslMutationError(null);
    const settled = await settlePromise(apply);
    if (settled._tag === "Success") {
      setDesktopWslState(settled.value);
    } else {
      const error = Cause.squash(settled.cause);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to update WSL backend.`;
      setDesktopWslMutationError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not change WSL backend`,
          description: message,
        }),
      );
      refreshDesktopWslState();
    }
    setIsUpdatingWslBackend(false);
  };

  const loadWslState = () => {
    setDesktopWslMutationError(null);
    refreshDesktopWslState();
  };

  const hasWslRegistrationToLose = (() => {
    return environments.some((environment) =>
      isDesktopLocalConnectionTarget(environment.entry.target),
    );
  })();

  const handleSelectWslMode = (value: string) => {
    if (!desktopBridge || !desktopWslState) return;
    const defaultDistroName =
      desktopWslState.distros.find((distro) => distro.isDefault)?.name ?? null;
    if (value === BACKEND_VALUE_WSL_OFF) {
      // Match the recovery row's visibility (`enabled || wslOnly`): when WSL
      // went unavailable while wsl-only was persisted, `enabled` can be false
      // while `wslOnly` is true, and the "Switch to Windows" button must
      // still clear that state instead of silently no-op'ing.
      if (!desktopWslState.enabled && !desktopWslState.wslOnly) return;
      const wasWslOnly = desktopWslState.wslOnly;
      if (hasWslRegistrationToLose || wasWslOnly) {
        setPendingWslChange({ kind: "disable", wasWslOnly });
        return;
      }
      void applyWslSettingChange(() => desktopBridge.setWslBackendEnabled(false));
      return;
    }
    const nextDistro = value === BACKEND_VALUE_DEFAULT_WSL ? null : value;
    const resolvedNext = nextDistro ?? defaultDistroName;
    if (!desktopWslState.enabled) {
      setPendingWslChange({ kind: "enable", nextDistro });
      return;
    }
    const resolvedCurrent = desktopWslState.distro ?? defaultDistroName;
    if (resolvedCurrent === resolvedNext) return;
    if (hasWslRegistrationToLose || desktopWslState.wslOnly) {
      setPendingWslChange({ kind: "distro", nextDistro });
      return;
    }
    void applyWslSettingChange(() => desktopBridge.setWslDistro(nextDistro));
  };

  const handleConfirmEnableWsl = (mode: "both" | "wsl-only") => {
    if (!desktopBridge || !pendingWslChange || pendingWslChange.kind !== "enable") return;
    const nextDistro = pendingWslChange.nextDistro;
    setPendingWslChange(null);
    const persistedDistro = desktopWslState?.distro ?? null;
    void applyWslSettingChange(() =>
      applyWslEnableSelection({
        bridge: desktopBridge,
        mode,
        nextDistro,
        persistedDistro,
      }),
    );
  };

  const handleToggleWslOnly = (enabled: boolean) => {
    if (!desktopBridge || !desktopWslState || desktopWslState.wslOnly === enabled) return;
    setPendingWslChange({ kind: "wsl-only", nextValue: enabled });
  };

  const handleConfirmWslChange = () => {
    if (!desktopBridge || !pendingWslChange) return;
    const change = pendingWslChange;
    if (change.kind === "enable") return;
    setPendingWslChange(null);
    if (change.kind === "disable") {
      void applyWslSettingChange(async () => {
        const next = await desktopBridge.setWslBackendEnabled(false);
        if (next.wslOnly) {
          return await desktopBridge.setWslOnly(false);
        }
        return next;
      });
      return;
    }
    if (change.kind === "distro") {
      void applyWslSettingChange(() => desktopBridge.setWslDistro(change.nextDistro));
      return;
    }
    void applyWslSettingChange(() => desktopBridge.setWslOnly(change.nextValue));
  };

  const renderWslRow = () => {
    if (!desktopWslState) {
      if (
        isWslSettingsRowVisible({ state: null, error: desktopWslError }) &&
        canManageLocalBackend
      ) {
        return (
          <SettingsRow
            {...searchableSetting("wsl-backend")}
            description={gt`Couldn't load the WSL backend state.`}
            status={<span className="block text-destructive">{desktopWslError}</span>}
            control={
              <Button
                size="sm"
                variant="outline"
                onClick={loadWslState}
                disabled={isLoadingWslState}
              >
                {isLoadingWslState ? gt`Retrying…` : gt`Retry`}
              </Button>
            }
          />
        );
      }
      return null;
    }
    if (!isWslSettingsRowVisible({ state: desktopWslState, error: desktopWslError })) {
      return null;
    }
    if (!desktopWslState.available) {
      return (
        <SettingsRow
          {...searchableSetting("wsl-backend")}
          description={
            desktopWslState.managedPolicyReason ??
            gt`WSL is unavailable, so Windows is running instead. Turn WSL off to clear this preference.`
          }
          status={
            desktopWslError ? (
              <span className="block text-destructive">{desktopWslError}</span>
            ) : null
          }
          control={
            desktopWslState.enabled || desktopWslState.wslOnly ? (
              <Button
                size="sm"
                variant="outline"
                disabled={isUpdatingWslBackend}
                onClick={() => handleSelectWslMode(BACKEND_VALUE_WSL_OFF)}
              >
                <T>Switch to Windows</T>
              </Button>
            ) : null
          }
        />
      );
    }
    const defaultDistroName =
      desktopWslState.distros.find((distro) => distro.isDefault)?.name ?? null;
    const selectValue = !desktopWslState.enabled
      ? BACKEND_VALUE_WSL_OFF
      : (desktopWslState.distro ?? defaultDistroName ?? BACKEND_VALUE_DEFAULT_WSL);
    const selectLabel =
      selectValue === BACKEND_VALUE_WSL_OFF
        ? gt({ context: "WSL backend is off" })`Off`
        : selectValue === BACKEND_VALUE_DEFAULT_WSL
          ? gt`Default distro`
          : selectValue;
    return (
      <>
        <SettingsRow
          {...searchableSetting("wsl-backend")}
          description={gt`Run the selected WSL distro alongside Windows. Projects remain on their current filesystem.`}
          status={
            desktopWslError ? (
              <span className="block text-destructive">{desktopWslError}</span>
            ) : desktopWslState.preflightError ? (
              <span className="block text-destructive">
                <T>
                  WSL backend couldn't start: <Var>{desktopWslState.preflightError}</Var>
                </T>
              </span>
            ) : null
          }
          control={
            <Select
              value={selectValue}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                handleSelectWslMode(value);
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={gt`WSL backend`}
                disabled={isUpdatingWslBackend}
              >
                <SelectValue>{selectLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value={BACKEND_VALUE_WSL_OFF}>
                  {gt({ context: "WSL backend is off" })`Off`}
                </SelectItem>
                {desktopWslState.distros.length === 0 ? (
                  <SelectItem hideIndicator value={BACKEND_VALUE_DEFAULT_WSL}>
                    <T>Default distro</T>
                  </SelectItem>
                ) : (
                  desktopWslState.distros.map((distro) => (
                    <SelectItem hideIndicator key={distro.name} value={distro.name}>
                      {distro.name}
                      {distro.isDefault ? ` ${gt`(default)`}` : ""}
                    </SelectItem>
                  ))
                )}
              </SelectPopup>
            </Select>
          }
        />
        {desktopWslState.enabled ? (
          <SettingsRow
            title={gt`WSL only`}
            description={gt`Run only the WSL backend. Supaterm restarts when this changes.`}
            className="bg-muted/20 pl-7 sm:pl-8"
            control={
              <SettingsSwitch
                checked={desktopWslState.wslOnly}
                disabled={isUpdatingWslBackend}
                onCheckedChange={(checked) => handleToggleWslOnly(checked)}
                aria-label={gt`Run WSL only`}
              />
            }
          />
        ) : null}
      </>
    );
  };

  const renderTailscaleRow = () => {
    const serveEnabled = desktopServerExposureState?.tailscaleServeEnabled === true;
    const row = resolveTailscaleHttpsRow(
      {
        endpoint: tailscaleHttpsEndpoint,
        serveEnabled,
        error: desktopServerExposureState?.tailscaleError ?? null,
      },
      m,
    );
    return (
      <SettingsRow
        {...searchableSetting("tailscale-https")}
        description={row.description}
        status={row.status ? <span className="block text-destructive">{row.status}</span> : null}
        control={
          <SettingsSwitch
            checked={serveEnabled}
            disabled={!desktopServerExposureState || isUpdatingTailscaleServe}
            onCheckedChange={(checked) => {
              if (checked) {
                handleStartTailscaleServeSetup();
                return;
              }
              handleStartTailscaleServeDisable();
            }}
            aria-label={gt`Enable Tailscale HTTPS`}
          />
        }
        managed={serveEnabled ? undefined : remoteClientsDenial}
      />
    );
  };
  const renderAuthorizedClients = () => (
    <>
      {desktopAccessManagementError ? (
        <div className={ITEM_ROW_CLASSNAME}>
          <p className="text-xs text-destructive">{desktopAccessManagementError}</p>
        </div>
      ) : null}
      <PairingClientsList
        canEnableNetworkAccess={
          canManageLocalBackend &&
          !remoteClientsDenial &&
          desktopServerExposureState?.mode === "local-only"
        }
        environmentId={accessEnvironmentId}
        relaySettings={accessServerConfig?.settings}
        pairingHints={pairingHints}
        servedByEnvironment={isPrimaryAccess}
        endpointUrl={desktopServerExposureState?.endpointUrl}
        endpoints={pairingEndpoints}
        defaultEndpointKey={defaultDesktopAdvertisedEndpointKey}
        isLoading={isLoadingDesktopAccessManagement}
        mayBeUsed={
          !canReadAccess ||
          accessEnvironment?.connection.phase !== "connected" ||
          authAccessChanges.error !== null
        }
        pairingLinks={visibleDesktopPairingLinks}
        invitations={invitations}
        onShowInvitation={setInvitationId}
        clientSessions={desktopClientSessions}
        revokingPairingLinkId={revokingDesktopPairingLinkId}
        revokingClientSessionId={revokingDesktopClientSessionId}
        onRevokePairingLink={handleRevokeDesktopPairingLink}
        onRevokeClientSession={handleRevokeDesktopClientSession}
        canRevoke={canWriteAccess}
      />
    </>
  );
  const renderNetworkAccessRow = () => (
    <SettingsRow
      {...searchableSetting("network-access")}
      description={
        isLocalBackendNetworkAccessible ? (
          <NetworkAccessDescription
            endpoint={defaultDesktopNetworkAdvertisedEndpoint}
            hiddenEndpointCount={Math.max(visibleDesktopNetworkAdvertisedEndpoints.length - 1, 0)}
            expanded={isAdvertisedEndpointListExpanded}
            onToggleExpanded={() => setIsAdvertisedEndpointListExpanded((expanded) => !expanded)}
            fallback={
              desktopServerExposureState?.endpointUrl
                ? gt`Reachable at ${{ url: desktopServerExposureState.endpointUrl }}`
                : desktopServerExposureState?.advertisedHost
                  ? gt`Exposed on all interfaces. Pairing links use ${{ host: desktopServerExposureState.advertisedHost }}.`
                  : gt`Exposed on all interfaces.`
            }
          />
        ) : desktopServerExposureState ? (
          gt`Limited to this machine.`
        ) : (
          gt`Loading…`
        )
      }
      status={
        desktopServerExposureError ? (
          <span className="block text-destructive">{desktopServerExposureError}</span>
        ) : null
      }
      control={renderNetworkAccessToggle()}
      managed={isLocalBackendNetworkAccessible ? undefined : remoteClientsDenial}
    />
  );
  const renderDisabledNetworkAccessRow = () => (
    <SettingsRow
      {...searchableSetting("network-access")}
      description={
        desktopBridge
          ? gt`This connection cannot view or change network exposure.`
          : isLocalBackendNetworkAccessible
            ? gt`Remote access is already configured. Change network exposure where the server starts.`
            : currentAuthPolicy === "loopback-browser"
              ? gt`Only this machine can connect. Restart with a non-loopback host for remote pairing.`
              : gt`Network exposure information is unavailable.`
      }
      control={
        !desktopBridge &&
        (currentAuthPolicy === "remote-reachable" || currentAuthPolicy === "loopback-browser") ? (
          <SettingsSwitch
            checked={isLocalBackendNetworkAccessible}
            disabled
            aria-label={gt`Enable network access`}
            render={(props) => (
              <SharedTooltipTrigger
                render={<span {...props} />}
                label={
                  <T>
                    Network exposure changes restart the backend and must be controlled where the
                    server process is launched.
                  </T>
                }
              />
            )}
          />
        ) : undefined
      }
    />
  );

  return (
    <>
      {accessEnvironmentId !== null && accessEnvironment ? (
        <>
          <SettingsSection {...searchableSetting("connections-environment")} hideTitle>
            <AccessMachineHeader
              environment={accessEnvironment}
              picker={accessEnvironmentPicker}
              accessPending={accessSessionState.isPending}
              canWriteAccess={canWriteAccess}
            >
              {canWriteAccess && accessEnvironment.connection.phase === "connected" ? (
                <AddDeviceButton
                  environmentId={accessEnvironmentId}
                  triggerRef={pairingLinkTriggerRef}
                  mode={relayActive ? "words" : "direct"}
                  delegatableScopes={delegatableScopes(accessSessionState.data)}
                  onCreated={handleCreated}
                />
              ) : null}
            </AccessMachineHeader>
            {preview ? (
              <SettingsRow
                {...searchableSetting("preview-tunnel")}
                description={gt`Lets other devices open this machine's local servers: browser tabs loaded on the device, Open on this device, and port forwarding. Off: browser tabs stream from this machine.`}
                status={preview.blocked.on === null ? null : m(preview.blocked.on)}
                control={
                  <SettingsSwitch
                    checked={preview.on}
                    disabled={preview.blocked.on !== null}
                    aria-label={gt`Allow the preview tunnel`}
                    onCheckedChange={(enablePreviewTunnel) =>
                      updateAccessSettings({ enablePreviewTunnel })
                    }
                  />
                }
              />
            ) : null}
            {accessPolicy ? (
              <div className="px-3 py-2 sm:px-4">
                <ManagedByOrganization policy={accessPolicy} />
              </div>
            ) : null}

            {canAccessClients ? (
              <SettingsDisclosure
                {...searchableSetting("authorized-clients")}
                summary={
                  desktopAccessManagementError ? (
                    <span className="text-destructive">{desktopAccessManagementError}</span>
                  ) : isLoadingDesktopAccessManagement ? (
                    gt`Loading…`
                  ) : canReadAccess && authAccessChanges.data?.type === "snapshot" ? (
                    summarizeAuthorizedClients(
                      { sessions: desktopClientSessions, links: visibleDesktopPairingLinks },
                      false,
                      m,
                    )
                  ) : null
                }
              >
                <ScrollArea
                  scrollFade
                  chainVerticalScroll
                  className="max-h-[22.5rem]"
                  data-testid="authorized-clients-scroll-area"
                >
                  {canReadAccess ? (
                    renderAuthorizedClients()
                  ) : (
                    <p className="px-4 py-3 text-xs text-muted-foreground">
                      <T>
                        This connection can create access links but cannot view authorized clients.
                      </T>
                    </p>
                  )}
                </ScrollArea>

                {canWriteAccess ? (
                  <RevokeOtherClientsButton
                    clientSessions={
                      canReadAccess &&
                      authAccessChanges.error === null &&
                      authAccessChanges.data?.type === "snapshot"
                        ? desktopClientSessions
                        : null
                    }
                    isRevokingOtherClients={isRevokingOtherDesktopClients}
                    onRevokeOtherClients={handleRevokeOtherDesktopClients}
                  />
                ) : null}
              </SettingsDisclosure>
            ) : null}
            {canManageLocalBackend ? (
              <PublicRelaySettings
                status={relayStatus}
                settings={primaryServerConfig?.settings}
                policy={primaryServerConfig?.managedPolicy}
                disabled={!canWriteSettings}
                update={updatePrimarySettings}
              />
            ) : null}
            <SettingsDisclosure {...searchableSetting("connection-permissions")}>
              <div className="px-3 sm:px-4">
                <SessionPermissions
                  environmentId={accessEnvironment.environmentId}
                  connected={accessEnvironment.connection.phase === "connected"}
                />
              </div>
            </SettingsDisclosure>

            {canListShares ? <SharedThreadsSettings environmentId={accessEnvironmentId} /> : null}
            {network ? (
              <SettingsDisclosure
                {...searchableSetting("network-and-server")}
                targetIds={[
                  "network-access",
                  "tailscale-https",
                  "wsl-backend",
                  "mcp-url",
                  "thread-links-open-app",
                ]}
                summary={
                  canManageLocalBackend ? (
                    desktopServerExposureError || desktopWslError ? (
                      <span className="text-destructive">
                        {desktopServerExposureError ?? desktopWslError}
                      </span>
                    ) : !networkStatusKnown ? null : isLocalBackendNetworkAccessible ? (
                      gt`Network access on`
                    ) : (
                      gt`Network access off`
                    )
                  ) : null
                }
              >
                {canManageLocalBackend && desktopBridge ? (
                  <>
                    {renderNetworkAccessRow()}
                    {renderEndpointRows()}
                    {renderTailscaleRow()}
                    {renderWslRow()}
                  </>
                ) : canManageLocalBackend ? (
                  renderDisabledNetworkAccessRow()
                ) : null}
                {canManageLocalBackend ? (
                  <SettingsRow
                    title={gt`Version`}
                    description={
                      primaryServerUpdateState.status !== "idle" ? (
                        <ServerUpdateProgress state={primaryServerUpdateState} />
                      ) : (
                        [
                          primaryServerConfig === null
                            ? null
                            : primaryEnvironment?.connection.phase === "connected"
                              ? primaryServerConfig.environment.serverVersion
                              : gt`Last known host version ${{ version: primaryServerConfig.environment.serverVersion }}`,
                          primaryEnvironment?.displayUrl ?? null,
                        ]
                          .filter((value): value is string => value !== null)
                          .join(" · ") || gt`Loading…`
                      )
                    }
                    control={
                      primaryVersionMismatch &&
                      primaryEnvironmentId !== null &&
                      primaryServerUpdateState.status !== "running" ? (
                        <ServerUpdateAction
                          size="sm"
                          environmentId={primaryEnvironmentId}
                          serverLabel={
                            primaryEnvironment
                              ? gt`${{ environment: primaryEnvironment.label }} server`
                              : gt`server`
                          }
                          selfUpdate={resolveServerSelfUpdateCapability(primaryServerConfig)}
                          installation={
                            primaryServerConfig?.environment.capabilities.serverInstallation
                          }
                          desktopAppUpdate={supportsDesktopAppUpdate(primaryServerConfig)}
                          targetVersion={primaryVersionMismatch.clientVersion}
                          label={
                            primaryServerUpdateState.status === "failed"
                              ? gt`Retry update`
                              : gt`Update to ${{ version: primaryVersionMismatch.clientVersion }}`
                          }
                        />
                      ) : primaryServerUpdateState.status === "idle" && primaryServerConfig ? (
                        <LocalVersionStatusLabel />
                      ) : undefined
                    }
                  />
                ) : null}
                {network.mcpUrl ? <LocalEnvironmentMcpUrlRow mcpUrl={network.mcpUrl} /> : null}
                {network.canUseMcp ? (
                  <SettingsRow
                    title={gt`MCP access`}
                    control={<UseInAnotherAppDialog environment={accessEnvironment} />}
                  />
                ) : null}
                {network.threadLinksOpenApp !== null ? (
                  <SettingsRow
                    {...searchableSetting("thread-links-open-app")}
                    description={gt`Links that outside agents get for threads go through app.supaterm.com, which opens Supaterm where it is installed. Turn off to use this environment's web address.`}
                    managed={threadLinksDenial}
                    control={
                      <SettingsSwitch
                        checked={network.threadLinksOpenApp}
                        disabled={!canWriteAccessSettings}
                        aria-label={gt`Open thread links in the app`}
                        onCheckedChange={(enabled) =>
                          void updateAccessSettings({ threadLinksOpenApp: enabled })
                        }
                      />
                    }
                  />
                ) : null}
              </SettingsDisclosure>
            ) : null}
          </SettingsSection>
          {invitation && createdPairing ? (
            <PairingLinkCreatedDialog
              key={invitation.id}
              {...createdPairing}
              finalFocus={pairingLinkTriggerRef}
              onClose={() => setInvitationId(null)}
            />
          ) : null}
          <AlertDialog
            open={pendingDesktopServerExposureMode !== null && canManageLocalBackend}
            onOpenChange={(open) => {
              if (!open && !isUpdatingDesktopServerExposure)
                setPendingDesktopServerExposureMode(null);
            }}
          >
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {pendingDesktopServerExposureMode === "network-accessible"
                    ? gt`Enable network access?`
                    : gt`Disable network access?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {pendingDesktopServerExposureMode === "network-accessible" ? (
                    <T>
                      Let your other devices connect to Supaterm over the network.
                      <br />
                      Pair devices to give them access.
                      <br />
                      ⚠️ Do not enable if you ever connect to public networks or public Wi-Fi.
                      <br />
                      Supaterm will restart.
                    </T>
                  ) : (
                    gt`Devices connected over your local network will disconnect. Existing tunnels, such as Tailscale HTTPS, keep working. Supaterm will restart.`
                  )}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose
                  disabled={isUpdatingDesktopServerExposure}
                  render={<Button variant="outline" disabled={isUpdatingDesktopServerExposure} />}
                >
                  <span className="[text-box:trim-both_cap_alphabetic]">
                    <T>Cancel</T>
                  </span>
                </AlertDialogClose>
                <Button
                  variant="default"
                  onClick={handleConfirmDesktopServerExposureChange}
                  disabled={
                    !canManageLocalBackend ||
                    pendingDesktopServerExposureMode === null ||
                    isUpdatingDesktopServerExposure
                  }
                >
                  {isUpdatingDesktopServerExposure && <Spinner size="sm" />}
                  <span className="[text-box:trim-both_cap_alphabetic]">
                    {isUpdatingDesktopServerExposure
                      ? gt`Restarting…`
                      : pendingDesktopServerExposureMode === "network-accessible"
                        ? gt`Restart and enable`
                        : gt`Restart and disable`}
                  </span>
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
          <AlertDialog
            open={isWslConfirmDialogOpen && canManageLocalBackend}
            onOpenChange={(open) => {
              if (isUpdatingWslBackend) return;
              if (!open) setPendingWslChange(null);
            }}
          >
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {pendingWslChange?.kind === "disable"
                    ? pendingWslChange.wasWslOnly
                      ? gt`Turn off WSL and switch back to Windows?`
                      : gt`Disable WSL backend?`
                    : pendingWslChange?.kind === "distro"
                      ? gt`Switch WSL distro?`
                      : pendingWslChange?.kind === "enable"
                        ? gt`Start the WSL backend`
                        : pendingWslChange?.nextValue
                          ? gt`Run only the WSL backend?`
                          : gt`Re-enable the Windows backend?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {pendingWslChange?.kind === "disable"
                    ? pendingWslChange.wasWslOnly
                      ? gt`Supaterm will restart on the Windows backend. Threads and projects opened against WSL stay safe inside the distro and become available again when you re-enable WSL.`
                      : gt`The WSL backend will stop. Threads and projects opened against WSL stay safe inside the distro, but they'll be unavailable in Supaterm until you re-enable WSL.`
                    : pendingWslChange?.kind === "distro"
                      ? gt`Supaterm will restart the WSL backend on the new distro. Sessions still running on the current distro will be interrupted.`
                      : pendingWslChange?.kind === "enable"
                        ? gt`Run the WSL backend alongside the Windows one, or stop the Windows backend and use only WSL? You can change this later from Settings.`
                        : pendingWslChange?.nextValue
                          ? gt`Supaterm will restart and start only the WSL backend. Your Windows-side projects won't be accessible until you turn this off again.`
                          : gt`Supaterm will restart and bring the Windows backend back up alongside WSL.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose
                  disabled={isUpdatingWslBackend}
                  render={<Button variant="outline" disabled={isUpdatingWslBackend} />}
                >
                  <T>Cancel</T>
                </AlertDialogClose>
                {pendingWslChange?.kind === "enable" ? (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => handleConfirmEnableWsl("wsl-only")}
                      disabled={isUpdatingWslBackend || !canManageLocalBackend}
                    >
                      {isUpdatingWslBackend ? (
                        <>
                          <Spinner size="sm" />
                          <T>Applying…</T>
                        </>
                      ) : (
                        gt`Use only WSL`
                      )}
                    </Button>
                    <Button
                      variant="default"
                      onClick={() => handleConfirmEnableWsl("both")}
                      disabled={isUpdatingWslBackend || !canManageLocalBackend}
                    >
                      {isUpdatingWslBackend ? (
                        <>
                          <Spinner size="sm" />
                          <T>Applying…</T>
                        </>
                      ) : (
                        gt`Run both backends`
                      )}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant={
                      pendingWslChange?.kind === "disable" ||
                      (pendingWslChange?.kind === "wsl-only" && pendingWslChange.nextValue)
                        ? "destructive"
                        : "default"
                    }
                    onClick={handleConfirmWslChange}
                    disabled={isUpdatingWslBackend || !canManageLocalBackend}
                  >
                    {isUpdatingWslBackend ? (
                      <>
                        <Spinner size="sm" />
                        <T>Applying…</T>
                      </>
                    ) : pendingWslChange?.kind === "disable" ? (
                      pendingWslChange.wasWslOnly ? (
                        gt`Switch to Windows`
                      ) : (
                        gt`Disable WSL`
                      )
                    ) : pendingWslChange?.kind === "distro" ? (
                      gt`Switch distro`
                    ) : pendingWslChange?.nextValue ? (
                      gt`Restart and enable`
                    ) : (
                      gt`Restart and disable`
                    )}
                  </Button>
                )}
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
          <AlertDialog
            open={disableTailscaleServeDialogOpen && canManageLocalBackend}
            onOpenChange={(open) => {
              if (isUpdatingTailscaleServe) return;
              setDisableTailscaleServeDialogOpen(open);
            }}
          >
            <AlertDialogPopup>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  <T>Disable Tailscale HTTPS?</T>
                </AlertDialogTitle>
                <AlertDialogDescription>
                  <T>Supaterm will restart the local backend without Tailscale Serve.</T>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose
                  disabled={isUpdatingTailscaleServe}
                  render={<Button variant="outline" disabled={isUpdatingTailscaleServe} />}
                >
                  <T>Cancel</T>
                </AlertDialogClose>
                <Button
                  variant="destructive"
                  onClick={() => void handleConfirmTailscaleServeDisable()}
                  disabled={isUpdatingTailscaleServe || !canManageLocalBackend}
                >
                  {isUpdatingTailscaleServe ? (
                    <>
                      <Spinner size="sm" />
                      <T>Restarting…</T>
                    </>
                  ) : (
                    gt`Restart and disable`
                  )}
                </Button>
              </AlertDialogFooter>
            </AlertDialogPopup>
          </AlertDialog>
          <Dialog
            open={isTailscaleServeSetupOpen && canManageLocalBackend}
            onOpenChange={(open) => {
              if (isUpdatingTailscaleServe) return;
              setIsTailscaleServeSetupOpen(open);
            }}
          >
            <DialogPopup className="max-w-md" initialFocus={tailscaleServePortInputRef}>
              <DialogHeader>
                <DialogTitle>
                  <T>Enable Tailscale HTTPS</T>
                </DialogTitle>
                <DialogDescription>
                  <T>
                    Devices on your tailnet can reach this computer over HTTPS. Supaterm restarts to
                    apply this.
                  </T>
                </DialogDescription>
              </DialogHeader>
              <DialogPanel>
                <form
                  id="tailscale-serve-setup"
                  className="grid gap-2"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && event.repeat) event.preventDefault();
                  }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void handleConfirmTailscaleServeSetup();
                  }}
                >
                  <Label htmlFor="tailscale-serve-port">
                    <T>HTTPS port</T>
                  </Label>
                  <Input
                    ref={tailscaleServePortInputRef}
                    id="tailscale-serve-port"
                    inputMode="numeric"
                    autoComplete="off"
                    value={tailscaleServePortInput}
                    onChange={(event) => setTailscaleServePortInput(event.target.value)}
                    onFocus={(event) => event.currentTarget.select()}
                    aria-invalid={tailscaleServePortError !== null}
                    aria-describedby="tailscale-serve-port-hint"
                    readOnly={isUpdatingTailscaleServe}
                  />
                  <p
                    id="tailscale-serve-port-hint"
                    className={cn(
                      "flex min-w-0 items-start gap-1.5 text-xs",
                      tailscaleServePortError === null
                        ? "text-muted-foreground"
                        : "text-destructive-foreground",
                    )}
                  >
                    {tailscaleServePortError === null ? (
                      pendingTailscaleServeBaseUrl === null ? (
                        <T>Choose an available HTTPS port. 443 gives the shortest address.</T>
                      ) : (
                        <SharedTooltipTrigger
                          render={<span className="truncate" />}
                          label={pendingTailscaleServeBaseUrl}
                        >
                          {pendingTailscaleServeBaseUrl}
                        </SharedTooltipTrigger>
                      )
                    ) : (
                      <>
                        <CircleAlertIcon aria-hidden className="mt-px size-3.5 shrink-0" />
                        {tailscaleServePortError}
                      </>
                    )}
                  </p>
                </form>
              </DialogPanel>
              <DialogFooter>
                <DialogClose
                  disabled={isUpdatingTailscaleServe}
                  render={<Button variant="outline" disabled={isUpdatingTailscaleServe} />}
                >
                  <T>Cancel</T>
                </DialogClose>
                <Button
                  type="submit"
                  form="tailscale-serve-setup"
                  disabled={isUpdatingTailscaleServe || !isTailscaleServePortValid}
                >
                  {isUpdatingTailscaleServe ? (
                    <>
                      <Spinner size="sm" />
                      <T>Enabling…</T>
                    </>
                  ) : (
                    gt`Enable and restart`
                  )}
                </Button>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
        </>
      ) : (
        <SettingsSection {...searchableSetting("connections-environment")} hideTitle>
          <SettingsRow
            title={gt`No environment selected`}
            description={gt`Connect an environment to view its settings and access.`}
            control={
              <Button render={<Link to="/settings/connections" />} size="sm">
                <T>Open Environments</T>
              </Button>
            }
          />
        </SettingsSection>
      )}
    </>
  );
}
