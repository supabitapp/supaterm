import { distinctRelayLabels } from "@supaterm/client-runtime/connection";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { EnvironmentsMap } from "./EnvironmentsMap";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { SessionPermissions } from "./SessionPermissions";
import { CircleAlertIcon, EllipsisIcon, PencilIcon, PinIcon, PinOffIcon } from "@supaterm/icons";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { Fragment, type ReactNode, useRef, useState } from "react";
import {
  AuthAccessReadScope,
  AuthSettingsWriteScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  type AuthClientSession,
  type AuthPairingLink,
  type AdvertisedEndpoint,
  type DesktopServerExposureState,
  type DesktopWslState,
  type EnvironmentId,
  allowsPreviewTunnel,
  resolveEnvironmentMachineKind,
} from "@supaterm/contracts";
import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import { orderPinnedEnvironmentsFirst } from "@supaterm/client-runtime/state/presentation";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { useUpdateEnvironmentSettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import {
  isPublicRelayActive,
  PublicRelaySettings,
  usePublicRelayStatus,
} from "./PublicRelaySettings";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { isPinnedSectionBoundary, useSetEnvironmentPinned } from "../../hooks/useEnvironmentPin";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import {
  invitationDetails,
  pairingMode,
  resolvePairingShareValue,
  type DeviceInvitation,
} from "./pairingUrls";
import { PairingLinkCreatedDialog } from "./PairingLinkCreatedDialog";
import {
  applyWslEnableSelection,
  isWslSettingsRowVisible,
  type AccessReachability,
  canRevokeOtherClients,
  resolveAccessEnvironmentId,
  resolveAccessReachability,
  resolveLocalVersionStatusLabel,
  createRelayPairingEndpoint,
  resolvePairingLinkRoutes,
  resolveTailscaleHttpsRow,
  sortDesktopPairingLinks,
  sortDesktopClientSessions,
  toDesktopPairingLinkRecord,
  toDesktopClientSessionRecord,
  selectPairingEndpoint,
  isServerNetworkAccessible,
  isTailscaleHttpsEndpoint,
  endpointDefaultPreferenceKey,
  resolveTailscaleServeBaseUrl,
} from "./ConnectionsSettings.logic";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { ManagedByOrganization } from "../ManagedPolicy";
import { managedSettingDenial } from "@supaterm/client-runtime/managed-policy";
import { LocalEnvironmentSetting } from "./LocalEnvironmentSetting";
import { useSearchableSetting } from "./settingsSearch";
import { EnvironmentIconMenu } from "./EnvironmentIconPicker";
import { RenameEnvironmentDialog } from "./RenameEnvironmentDialog";
import { ConnectionsViewSwitch } from "./ConnectionsViewSwitch";
import { LinkedEnvironmentsSections } from "./LinkedEnvironmentsSettings";
import { textDirection } from "~/textDirection";
import { LoadBalancingSettings } from "./LoadBalancingSettings";
import { PullRequestRoutingSettings } from "./PullRequestRoutingSettings";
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
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { isLoopbackHostname, type ServerClientSessionRecord } from "~/environments/primary";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { useUiStateStore } from "~/uiStateStore";
import {
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "~/versionSkew";
import { authEnvironment } from "~/state/auth";
import { environmentCatalog } from "~/connection/catalog";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionState,
} from "~/state/session";
import { useEnvironmentQuery } from "~/state/query";
import { type AddEnvironmentPrefill, addEnvironmentPrefillAtom } from "~/state/linkedThreadView";
import {
  desktopNetworkAccessStateAtom,
  refreshDesktopNetworkAccessState,
} from "~/state/desktopNetworkAccess";
import { desktopWslAccessStateAtom, refreshDesktopWslState } from "~/state/desktopWslState";
import { useDesktopUpdateState } from "~/state/desktopUpdate";
import {
  type EnvironmentPresentation,
  useEnvironment,
  useEnvironments,
  usePrimaryEnvironment,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { requestConfirmDialog } from "~/confirmDialog";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { environmentUpdateStatesAtom, serverEnvironment } from "~/state/server";
import {
  ServerUpdateAction,
  ServerUpdateProgress,
  ServerUpdatesAction,
  type ServerUpdateTarget,
} from "../ServerUpdateAction";
import {
  AddDeviceAction,
  AdvertisedEndpointListRow,
  NetworkAccessDescription,
  PairingClientsList,
  RevokeOtherClientsRow,
} from "./AuthorizedClientsSettings";
import { ITEM_ROW_CLASSNAME } from "./itemRows";
import {
  EmptyRemoteEnvironments,
  LocalEnvironmentMcpUrlRow,
  SavedBackendListRow,
} from "./SavedEnvironmentRows";
import { AddEnvironmentDialog } from "./AddEnvironmentDialog";
import { UseInAnotherAppDialog } from "../mcp/UseInAnotherAppDialog";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react";

const DEFAULT_TAILSCALE_SERVE_PORT = 443;

const ACCESS_REACHABILITY_LABELS: Record<AccessReachability, string> = {
  offline: msg("Offline"),
  anywhere: msg("Reachable from anywhere"),
  network: msg("Reachable on your network"),
  "this-machine": msg("Reachable from this machine only"),
  connected: msg("Connected"),
};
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

/** Environments lists the machines this app connects to; access covers who may reach one of them. */
export function ConnectionsSettings({ view }: { readonly view: "environments" | "access" }) {
  return view === "access" ? (
    <AccessSettings />
  ) : (
    <ConnectionsSettingsContent view="environments" accessEnvironmentId={null} />
  );
}

function AccessSettings() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const candidates = environments.filter(
    (environment) =>
      environment.environmentId === primaryEnvironmentId || environment.entry.enabled,
  );
  const accessEnvironmentId = resolveAccessEnvironmentId({
    primaryEnvironmentId,
    environments: candidates.map((environment) => ({
      environmentId: environment.environmentId,
      connected: environment.connection.phase === "connected",
    })),
    selected: selectedEnvironmentId,
  });
  const picker =
    candidates.length > 1 && accessEnvironmentId !== null ? (
      <Select
        value={accessEnvironmentId}
        onValueChange={(next) => {
          if (next !== null) setSelectedEnvironmentId(next);
        }}
      >
        <SelectTrigger
          variant="ghost"
          size="sm"
          className="-mx-2.5 w-auto max-w-full"
          aria-label={gt`Environment`}
        >
          <SelectValue>
            {(value: EnvironmentId) => {
              const environment = candidates.find((candidate) => candidate.environmentId === value);
              if (!environment) return null;
              const label = settingsScopeEnvironmentLabel(environment, candidates);
              return (
                <span className="truncate font-semibold text-foreground" dir={textDirection(label)}>
                  {label}
                </span>
              );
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
    <ConnectionsSettingsContent
      key={accessEnvironmentId ?? "none"}
      view="access"
      accessEnvironmentId={accessEnvironmentId}
      accessEnvironmentPicker={picker}
    />
  );
}

function ConnectionsSettingsContent({
  view,
  accessEnvironmentId,
  accessEnvironmentPicker = null,
}: {
  readonly view: "environments" | "access";
  readonly accessEnvironmentId: EnvironmentId | null;
  readonly accessEnvironmentPicker?: ReactNode;
}) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const desktopBridge = window.desktopBridge;
  const { environments } = useEnvironments();
  const primaryEnvironment = usePrimaryEnvironment();
  const removeEnvironment = useAtomCommand(environmentCatalog.remove, { reportFailure: false });
  const setEnvironmentEnabled = useAtomCommand(environmentCatalog.setEnabled, {
    reportFailure: false,
  });
  const handleSetEnvironmentPinned = useSetEnvironmentPinned();
  const primaryEnvironmentId = primaryEnvironment?.environmentId ?? null;
  const accessEnvironment = useEnvironment(accessEnvironmentId);
  // Pinned when the dialog opens, so a change of selection never renames another server.
  const [renameEnvironmentId, setRenameEnvironmentId] = useState<EnvironmentId | null>(null);
  const renameEnvironment = useEnvironment(renameEnvironmentId);
  // Desktop network, Tailscale, and WSL controls change the backend this app spawned.
  const isPrimaryAccess =
    accessEnvironmentId !== null && accessEnvironmentId === primaryEnvironmentId;
  const accessSessionState = useEnvironmentSessionState(accessEnvironmentId);
  const currentSessionScopes = accessSessionState.data?.authenticated
    ? (accessSessionState.data.scopes ?? null)
    : null;
  const currentAuthPolicy = desktopBridge ? null : (accessSessionState.data?.auth.policy ?? null);
  const savedEnvironments = environments.filter(
    (environment) => environment.entry.target._tag !== "PrimaryConnectionTarget",
  );
  const relayLabels = distinctRelayLabels(savedEnvironments.map((item) => item.entry));
  const listedEnvironments = savedEnvironments.filter(
    (environment) => !isDesktopLocalConnectionTarget(environment.entry.target),
  );
  const hasPinnedListedEnvironments = listedEnvironments.some((environment) => environment.pinned);
  const savedUpdateStates = useAtomValue(
    environmentUpdateStatesAtom(
      environmentIdsKey(savedEnvironments.map(({ environmentId }) => environmentId)),
    ),
  );
  const savedServerUpdateStates = savedEnvironments.map((environment, index) => ({
    environment,
    updateStatus: savedUpdateStates[index]!.status,
  }));
  const savedServerUpdateTargets = savedServerUpdateStates.flatMap(
    ({ environment, updateStatus }): ServerUpdateTarget[] => {
      const mismatch = resolveServerConfigVersionMismatch(environment.serverConfig);
      const selfUpdate = resolveServerSelfUpdateCapability(environment.serverConfig);
      const desktopAppUpdate = supportsDesktopAppUpdate(environment.serverConfig);
      if (
        !mismatch ||
        updateStatus === "running" ||
        !environment.entry.enabled ||
        environment.connection.phase !== "connected" ||
        isDesktopLocalConnectionTarget(environment.entry.target) ||
        selfUpdate === null ||
        (selfUpdate === "desktop-managed" && !desktopAppUpdate)
      ) {
        return [];
      }
      return [
        {
          environmentId: environment.environmentId,
          serverLabel: environment.label,
          selfUpdate,
          installation: environment.serverConfig?.environment.capabilities.serverInstallation,
          desktopAppUpdate,
          targetVersion: mismatch.clientVersion,
        },
      ];
    },
  );
  const loadBalancingEnvironments = orderPinnedEnvironmentsFirst(
    [
      ...(primaryEnvironment ? [primaryEnvironment] : []),
      ...savedEnvironments.filter((environment) => environment.entry.enabled),
    ].filter((environment) => environment.connection.phase !== "unsupported"),
    (environment) => environment.pinned,
  );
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
  const [addBackendDialogOpen, setAddBackendDialogOpen] = useState(false);
  const [routeTarget, setRouteTarget] = useState<EnvironmentPresentation | null>(null);
  const [savedBackendError, setSavedBackendError] = useState<string | null>(null);
  // Set by a read-only linked thread whose machine this client is about to pair with.
  const [addPrefill, setAddPrefill] = useAtom(addEnvironmentPrefillAtom);
  const handleAddBackendDialogOpenChange = (open: boolean) => {
    setAddBackendDialogOpen(open);
    if (!open) {
      setSavedBackendError(null);
      setRouteTarget(null);
      setAddPrefill(null);
    }
  };
  const roomForMap = useMediaQuery("md");
  const [pickedEnvironmentsView, setPickedEnvironmentsView] = useState<"map" | "list">("map");
  const environmentsView = roomForMap ? pickedEnvironmentsView : "list";
  // A machine the map knows only through a link is paired as that machine, at its address.
  const openAddEnvironment = (target: AddEnvironmentPrefill) => {
    setRouteTarget(null);
    setSavedBackendError(null);
    setAddPrefill(target);
  };
  const [removingSavedEnvironmentId, setRemovingSavedEnvironmentId] =
    useState<EnvironmentId | null>(null);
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
  const canReadAccess = useEnvironmentScope(accessEnvironmentId, AuthAccessReadScope);
  const canWriteAccess = useEnvironmentScope(accessEnvironmentId, AuthAccessWriteScope);
  const updateAccessSettings = useUpdateEnvironmentSettings(accessEnvironmentId);
  const canMaintain = useEnvironmentScope(accessEnvironmentId, AuthEnvironmentMaintainScope);
  const canManageLocalBackend = isPrimaryAccess && !isLocalEnvironmentDisabled() && canMaintain;
  const updatePrimarySettings = useUpdatePrimarySettings();
  const canWriteSettings = useEnvironmentScope(primaryEnvironmentId, AuthSettingsWriteScope);
  const showsAccess = view === "access";
  const authAccessChanges = useEnvironmentQuery(
    showsAccess && canReadAccess && accessEnvironmentId !== null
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
    showsAccess && canManageLocalBackend && desktopBridge ? desktopNetworkAccessStateAtom : null,
    m,
  );
  const desktopWsl = useEnvironmentQuery(
    showsAccess && canManageLocalBackend && desktopBridge ? desktopWslAccessStateAtom : null,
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
  const desktopPairingLinks = (() => {
    const event = authAccessChanges.data;
    if (event?.type !== "snapshot") return [];
    return sortDesktopPairingLinks(
      event.payload.pairingLinks.map((pairingLink: AuthPairingLink) =>
        toDesktopPairingLinkRecord(pairingLink),
      ),
    );
  })();
  const desktopClientSessions = (() => {
    const event = authAccessChanges.data;
    if (event?.type !== "snapshot") return [];
    return sortDesktopClientSessions(
      event.payload.clientSessions.map((clientSession: AuthClientSession) =>
        toDesktopClientSessionRecord(clientSession),
      ),
    );
  })();
  const isLocalBackendNetworkAccessible = desktopBridge
    ? desktopServerExposureState?.mode === "network-accessible"
    : isServerNetworkAccessible({
        authPolicy: currentAuthPolicy,
        directEndpoints: accessEnvironment?.serverConfig?.directEndpoints,
      });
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

  const handleRevokeDesktopClientSession = async (
    sessionId: ServerClientSessionRecord["sessionId"],
  ) => {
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
        title:
          result.value === 1
            ? gt`Revoked 1 other client`
            : gt`${plural({ count: result.value }, { other: part`Revoked ${{ count: result.value }} clients` })}`,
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

  const handleSetSavedBackendEnabled = async (environmentId: EnvironmentId, enabled: boolean) => {
    setSavedBackendError(null);
    const result = await setEnvironmentEnabled({ environmentId, enabled });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : enabled
            ? gt`Failed to switch the backend on.`
            : gt`Failed to switch the backend off.`;
      setSavedBackendError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: enabled ? gt`Could not switch backend on` : gt`Could not switch backend off`,
          description: message,
        }),
      );
    }
  };

  const removeSavedBackend = async (environment: EnvironmentPresentation) => {
    const environmentId = environment.environmentId;
    setRemovingSavedEnvironmentId(environmentId);
    setSavedBackendError(null);
    const result = await removeEnvironment(environmentId);
    setRemovingSavedEnvironmentId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      const message =
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : gt`Failed to remove backend.`;
      setSavedBackendError(message);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not remove backend`,
          description: message,
        }),
      );
    }
  };

  const handleRemoveSavedBackend = async (environment: EnvironmentPresentation) => {
    const confirmed = await requestConfirmDialog(
      gt`Remove ${{ environment: relayLabels.get(environment.environmentId) ?? environment.label }} from this device?
This forgets its pairing, credentials, and cached threads here. Switch it off instead to keep it saved.`,
      { variant: "destructive" },
    );
    if (confirmed === true) await removeSavedBackend(environment);
  };

  const visibleDesktopPairingLinks = desktopPairingLinks;
  const visibleDesktopNetworkAdvertisedEndpoints = isLocalBackendNetworkAccessible
    ? desktopAdvertisedEndpoints.filter((endpoint) => !isTailscaleHttpsEndpoint(endpoint))
    : [];
  const accessServerConfig = accessEnvironment?.serverConfig ?? null;
  const accessPolicy = accessServerConfig?.managedPolicy;
  // Turning remote access off stays possible; only the way in is managed.
  const remoteClientsDenial = managedCapabilityDenial(accessPolicy, "remoteClients", m);
  const relayActive = isPublicRelayActive(accessServerConfig?.settings, accessPolicy);
  const previewTunnelDenial =
    managedCapabilityDenial(accessPolicy, "previewTunnel", m) ??
    managedSettingDenial([accessPolicy], ["enablePreviewTunnel"], m);
  const relayStatus = usePublicRelayStatus(accessEnvironmentId);
  const relayEndpointUrl =
    relayStatus?.state === "registered" ? relayStatus.relayEndpoint : undefined;
  const relayEndpoint = relayEndpointUrl ? createRelayPairingEndpoint(relayEndpointUrl) : null;
  const visibleDesktopAdvertisedEndpoints = [
    ...visibleDesktopNetworkAdvertisedEndpoints,
    ...(tailscaleHttpsEndpoint ? [tailscaleHttpsEndpoint] : []),
    ...(relayEndpoint ? [relayEndpoint] : []),
  ];
  const pairingHints = {
    environmentId: accessServerConfig?.environment.environmentId,
    relayUrl: relayStatus?.relayUrl,
    irohRelayUrls: relayStatus?.irohRelayUrls,
    routes: [
      ...visibleDesktopAdvertisedEndpoints.flatMap((endpoint) =>
        endpoint.status === "unavailable" || endpoint.id === "public-relay"
          ? []
          : [endpoint.httpBaseUrl],
      ),
      ...(accessServerConfig?.directEndpoints ?? []).map((endpoint) => endpoint.httpBaseUrl),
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
        visibleDesktopAdvertisedEndpoints,
        pairingHints,
        relay,
        accessServerConfig?.settings,
      );
      const endpoint = selectPairingEndpoint(routes.endpoints, defaultDesktopAdvertisedEndpointKey);
      const endpointUrl =
        endpoint?.httpBaseUrl ??
        desktopServerExposureState?.endpointUrl ??
        (isPrimaryAccess &&
        (window.location.protocol === "http:" || window.location.protocol === "https:") &&
        !isLoopbackHostname(window.location.hostname)
          ? window.location.origin
          : null);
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
    const settled = await settlePromise(async () => {
      await apply();
      refreshDesktopWslState();
    });
    if (settled._tag === "Failure") {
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
        if (change.wasWslOnly) {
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
        relaySettings={accessServerConfig?.settings}
        pairingHints={pairingHints}
        servedByEnvironment={isPrimaryAccess}
        endpointUrl={desktopServerExposureState?.endpointUrl}
        endpoints={visibleDesktopAdvertisedEndpoints}
        defaultEndpointKey={defaultDesktopAdvertisedEndpointKey}
        isLoading={isLoadingDesktopAccessManagement}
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

  const renameDialog = renameEnvironment ? (
    <RenameEnvironmentDialog
      open
      onOpenChange={(open) => {
        if (!open) setRenameEnvironmentId(null);
      }}
      target={{
        environmentId: renameEnvironment.environmentId,
        label: renameEnvironment.label,
        serverConfig:
          renameEnvironment.connection.phase === "connected"
            ? renameEnvironment.serverConfig
            : null,
      }}
    />
  ) : null;
  const knownClientSessions =
    canReadAccess && authAccessChanges.error === null && authAccessChanges.data?.type === "snapshot"
      ? desktopClientSessions
      : null;
  const previewTunnelSetting =
    accessServerConfig?.environment.capabilities.previewTunnelSetting === true;
  const reachability = resolveAccessReachability({
    connected: accessEnvironment?.connection.phase === "connected",
    relayActive,
    relayState: relayStatus?.state ?? null,
    networkAccessible: !isPrimaryAccess
      ? null
      : desktopBridge
        ? desktopServerExposureState === null
          ? null
          : isLocalBackendNetworkAccessible || tailscaleHttpsEndpoint?.status === "available"
        : currentAuthPolicy === null
          ? null
          : isLocalBackendNetworkAccessible,
  });
  const machineLabel =
    accessEnvironment?.label ?? (desktopBridge ? gt`This machine` : gt`Primary environment`);
  const machineSectionId = searchableSetting("connections-environment").id;
  const primarySettings = (
    <>
      {renameDialog}
      {accessEnvironmentId !== null ? (
        <>
          <SettingsSection
            id={machineSectionId}
            title={isPrimaryAccess ? gt`This machine` : gt`Environment`}
            hideTitle
          >
            <div className="@container/machine px-3 py-3.5 sm:px-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background shadow-xs/10 dark:bg-input/72">
                    <EnvironmentMachineIcon
                      aria-hidden
                      kind={
                        accessServerConfig
                          ? resolveEnvironmentMachineKind(accessServerConfig)
                          : "desktop"
                      }
                      className="size-4.5"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    {accessEnvironmentPicker ?? (
                      <p
                        className="truncate text-sm font-semibold text-foreground"
                        dir={textDirection(machineLabel)}
                      >
                        {machineLabel}
                      </p>
                    )}
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span
                        aria-hidden
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          reachability === "offline" || reachability === "this-machine"
                            ? "bg-muted-foreground/40"
                            : "bg-success",
                        )}
                      />
                      {m(ACCESS_REACHABILITY_LABELS[reachability])}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 @max-[26rem]/machine:w-full @max-[26rem]/machine:flex-row-reverse">
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost-muted"
                          size="icon-sm"
                          aria-label={gt`More actions for this machine`}
                        />
                      }
                    >
                      <EllipsisIcon className="size-4" />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem onClick={() => setRenameEnvironmentId(accessEnvironmentId)}>
                        <PencilIcon />
                        <T>Rename…</T>
                      </MenuItem>
                      {accessEnvironment ? (
                        <MenuItem
                          onClick={() =>
                            handleSetEnvironmentPinned(
                              accessEnvironment.environmentId,
                              !accessEnvironment.pinned,
                            )
                          }
                        >
                          {accessEnvironment.pinned ? <PinOffIcon /> : <PinIcon />}
                          {accessEnvironment.pinned
                            ? gt({ context: "verb, unpin an environment" })`Unpin`
                            : gt({ context: "verb, pin an environment" })`Pin`}
                        </MenuItem>
                      ) : null}
                      <EnvironmentIconMenu
                        environmentId={accessEnvironmentId}
                        serverConfig={accessServerConfig}
                      />
                    </MenuPopup>
                  </Menu>
                  {canWriteAccess ? (
                    <div className="flex @max-[26rem]/machine:flex-1 @max-[26rem]/machine:*:flex-1">
                      <AddDeviceAction
                        environmentId={accessEnvironmentId}
                        triggerRef={pairingLinkTriggerRef}
                        mode={pairingMode(relayActive, relayStatus)}
                        delegatableScopes={currentSessionScopes ?? []}
                        onCreated={handleCreated}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
            {accessPolicy ? (
              <div className="px-3 py-2 sm:px-4">
                <ManagedByOrganization policy={accessPolicy} />
              </div>
            ) : null}
          </SettingsSection>

          {canReadAccess || canWriteAccess ? (
            <SettingsSection
              {...searchableSetting("authorized-clients")}
              headerAction={
                canWriteAccess &&
                accessEnvironment &&
                accessServerConfig?.environment.capabilities.mcpApprovalCodes === true ? (
                  <UseInAnotherAppDialog environment={accessEnvironment} />
                ) : undefined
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
              {canWriteAccess &&
              !isLoadingDesktopAccessManagement &&
              canRevokeOtherClients(knownClientSessions) ? (
                <RevokeOtherClientsRow
                  pending={isRevokingOtherDesktopClients}
                  onRevoke={handleRevokeOtherDesktopClients}
                />
              ) : null}
            </SettingsSection>
          ) : null}

          {canManageLocalBackend || previewTunnelSetting ? (
            <SettingsSection id="access-network" title={gt`Network`}>
              {canManageLocalBackend ? (
                <PublicRelaySettings
                  status={relayStatus}
                  settings={primaryServerConfig?.settings}
                  policy={primaryServerConfig?.managedPolicy}
                  disabled={!canWriteSettings}
                  update={updatePrimarySettings}
                />
              ) : null}
              {canManageLocalBackend && desktopBridge ? (
                <>
                  {renderNetworkAccessRow()}
                  {renderEndpointRows()}
                  {renderTailscaleRow()}
                </>
              ) : canManageLocalBackend ? (
                renderDisabledNetworkAccessRow()
              ) : null}
              {previewTunnelSetting ? (
                <SettingsRow
                  {...searchableSetting("preview-tunnel")}
                  description={gt`Lets other devices open this machine's local servers: browser tabs loaded on the device, Open on this device, and port forwarding. Off: browser tabs stream from this machine.`}
                  managed={previewTunnelDenial}
                  control={
                    <SettingsSwitch
                      checked={allowsPreviewTunnel(accessServerConfig)}
                      disabled={!canWriteAccess}
                      aria-label={gt`Allow the preview tunnel`}
                      onCheckedChange={(enabled) =>
                        void updateAccessSettings({ enablePreviewTunnel: enabled })
                      }
                    />
                  }
                />
              ) : null}
            </SettingsSection>
          ) : null}

          {accessEnvironment || canManageLocalBackend ? (
            <SettingsSection id="access-server" title={gt`Server`}>
              {canManageLocalBackend ? (
                <SettingsRow
                  title={gt`Version`}
                  description={
                    primaryServerUpdateState.status !== "idle" ? (
                      <ServerUpdateProgress state={primaryServerUpdateState} />
                    ) : (
                      [
                        primaryServerConfig?.environment.serverVersion ?? null,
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
              {canManageLocalBackend && desktopBridge ? renderWslRow() : null}
              {isPrimaryAccess && accessEnvironment ? (
                <LocalEnvironmentMcpUrlRow entry={accessEnvironment.entry} />
              ) : null}
              {accessEnvironment ? (
                <SettingsDisclosure title={<T>Permissions</T>}>
                  <div className="px-3 sm:px-4">
                    <SessionPermissions
                      environmentId={accessEnvironment.environmentId}
                      connected={accessEnvironment.connection.phase === "connected"}
                    />
                  </div>
                </SettingsDisclosure>
              ) : null}
            </SettingsSection>
          ) : null}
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
        <SettingsSection id={machineSectionId} title={gt`This machine`} hideTitle>
          <SettingsRow
            title={gt`No environment selected`}
            description={gt`Connect an environment to view its settings and access.`}
            control={
              <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
                <T>Open Environments</T>
              </Button>
            }
          />
        </SettingsSection>
      )}
    </>
  );

  if (showsAccess) {
    const orMachine = (rendered: boolean) => (rendered ? undefined : machineSectionId);
    return (
      <SettingsPageContainer
        focused
        searchTargetFallbacks={{
          "authorized-clients": orMachine(canReadAccess || canWriteAccess),
          "public-relay": orMachine(canManageLocalBackend),
          "network-access": orMachine(canManageLocalBackend),
          "tailscale-https": orMachine(canManageLocalBackend && desktopBridge !== undefined),
          "preview-tunnel": orMachine(previewTunnelSetting),
          "mcp-url": orMachine(isPrimaryAccess && accessEnvironment !== null),
        }}
      >
        <ConnectionsViewSwitch current="/settings/access" />
        {primarySettings}
      </SettingsPageContainer>
    );
  }

  const renderSavedEnvironment = (environment: EnvironmentPresentation) => (
    <SavedBackendListRow
      key={environment.environmentId}
      environment={environment}
      displayLabel={relayLabels.get(environment.environmentId) ?? environment.label}
      removingEnvironmentId={removingSavedEnvironmentId}
      onSetEnabled={handleSetSavedBackendEnabled}
      onSetPinned={handleSetEnvironmentPinned}
      onRemove={handleRemoveSavedBackend}
      onAddRoute={(target) => {
        setRouteTarget(target);
        setSavedBackendError(null);
        setAddBackendDialogOpen(true);
      }}
    />
  );
  return (
    <SettingsPageContainer focused>
      <ConnectionsViewSwitch current="/settings/connections" />
      <SettingsSection
        {...searchableSetting("remote-environments")}
        title={gt`Environments`}
        titleAction={
          roomForMap ? (
            <ToggleGroup
              aria-label={gt`Show environments as`}
              value={[environmentsView]}
              onValueChange={(next) => {
                const value = next[0];
                if (value === "map" || value === "list") setPickedEnvironmentsView(value);
              }}
            >
              <Toggle value="map">
                {gt({ context: "view switch: show machines as a diagram" })`Map`}
              </Toggle>
              <Toggle value="list">
                {gt({ context: "view switch: show items as a list" })`List`}
              </Toggle>
            </ToggleGroup>
          ) : null
        }
        headerAction={
          <div className="flex items-center gap-1">
            {savedServerUpdateTargets.length > 0 ? (
              <ServerUpdatesAction targets={savedServerUpdateTargets} variant="ghost-muted" />
            ) : null}
            <AddEnvironmentDialog
              key={addPrefill?.environmentId ?? routeTarget?.environmentId ?? "any"}
              open={addBackendDialogOpen || addPrefill !== null}
              prefill={addPrefill}
              routeTarget={routeTarget}
              error={savedBackendError}
              savedEnvironments={savedEnvironments}
              onOpenChange={handleAddBackendDialogOpenChange}
              onErrorChange={setSavedBackendError}
            />
          </div>
        }
      >
        {environmentsView === "map" ? (
          <EnvironmentsMap
            footerId={searchableSetting("linked-environments").id}
            onAddEnvironment={openAddEnvironment}
            renderSavedEnvironment={(environment) =>
              listedEnvironments.some(
                (listed) => listed.environmentId === environment.environmentId,
              )
                ? renderSavedEnvironment(environment)
                : null
            }
          />
        ) : (
          <>
            {listedEnvironments.map((environment, index) => {
              const showPinnedHeading = hasPinnedListedEnvironments && index === 0;
              const showOtherHeading =
                hasPinnedListedEnvironments &&
                isPinnedSectionBoundary(listedEnvironments, index, (candidate) => candidate.pinned);
              return (
                <Fragment key={environment.environmentId}>
                  {showPinnedHeading ? (
                    <div className="bg-muted/20 px-3 py-1.5 text-xs font-medium text-muted-foreground sm:px-4">
                      <T context="section heading for pinned environments">Pinned</T>
                    </div>
                  ) : null}
                  {showOtherHeading ? (
                    <div className="bg-muted/20 px-3 py-1.5 text-xs font-medium text-muted-foreground sm:px-4">
                      <T context="section heading for unpinned environments">Other environments</T>
                    </div>
                  ) : null}
                  {renderSavedEnvironment(environment)}
                </Fragment>
              );
            })}
            {savedEnvironments.length === 0 ? <EmptyRemoteEnvironments /> : null}
          </>
        )}
      </SettingsSection>
      {environmentsView === "list" ? <LinkedEnvironmentsSections /> : null}
      <LoadBalancingSettings environments={loadBalancingEnvironments} />
      <PullRequestRoutingSettings environments={loadBalancingEnvironments} />
      {desktopBridge ? (
        <SettingsSection id="this-app" title={gt`This app`}>
          <LocalEnvironmentSetting />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}
