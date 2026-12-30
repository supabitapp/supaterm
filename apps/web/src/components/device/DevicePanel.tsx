import { DeviceHostUpdates } from "./DeviceHostUpdates";
import type { DevicePlatform, DeviceSummary } from "@supaterm/contracts/device";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { CircleAlertIcon, SmartphoneIcon, XIcon } from "@supaterm/icons";
import { groupDevices } from "@supaterm/client-runtime/state/device";
import { useAtomMount } from "@effect/atom-react";
import { type ReactNode, useState } from "react";

import { usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import {
  selectThreadRightPanelState,
  startPanelOpen,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { Button } from "~/components/ui/button";
import { Dialog } from "~/components/ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { WizardPopup } from "~/components/ui/wizard";
import { cn } from "~/lib/utils";
import { focusPanelTerminalAfterClose } from "~/lib/terminalFocus";
import {
  deviceEnvironment,
  deviceHostProbeAtom,
  NO_DEVICE_PROBE_ATOM,
  useDeviceState,
} from "~/state/device";
import { formatEnvironmentQueryError } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { DeviceList, deviceKey } from "./DeviceList";
import { DeviceLoadingView } from "./DeviceLoadingView";
import {
  DeviceSetup,
  deviceHubReadiness,
  incompleteListings,
  isAndroidDiscoveryUncertain,
  platformName,
} from "./DeviceSetup";
import { DeviceWorkspace } from "./DeviceWorkspace";
import { trackUserDeviceOpen } from "../preview/agentOpenedPreviews";
import { PreviewPanelShell, type PreviewPanelMode } from "../preview/PreviewPanelShell";
import { T, useGT, Var, useMessages } from "gt-react";

export function DevicePanel(props: {
  readonly mode: PreviewPanelMode;
  readonly threadRef: ScopedThreadRef;
  readonly surface: Extract<RightPanelSurface, { kind: "device" }>;
  readonly visible: boolean;
  readonly onDismissSetup: () => void;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props.threadRef;
  const m = useMessages();
  const { state, loaded, error: stateError, refresh: refreshState } = useDeviceState(environmentId);
  const list = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const open = useAtomCommand(deviceEnvironment.open);
  const close = useAtomCommand(deviceEnvironment.close);
  const shutdown = useAtomCommand(deviceEnvironment.shutdown, { reportFailure: false });

  const scope = `${environmentId}\u0000${threadId}`;
  const [operation, setOperation] = useState<{
    readonly scope: string;
    readonly pending: DeviceSummary | null;
    readonly error: string | null;
  } | null>(null);
  const pendingDevice = operation?.scope === scope ? operation.pending : null;
  const operationError = operation?.scope === scope ? operation.error : null;
  const [search, setSearch] = useState({ scope, query: "" });
  // Power-offs act on the environment, not the thread, so they outlive thread switches.
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const [stopErrors, setStopErrors] = useState<Readonly<Record<string, string>>>({});
  const stopError = stopErrors[environmentId];
  const setStopError = (message: string | undefined) =>
    setStopErrors((current) => {
      const next = { ...current };
      if (message === undefined) delete next[environmentId];
      else next[environmentId] = message;
      return next;
    });
  const stoppingKey = (device: DeviceSummary) => `${environmentId}\u0000${deviceKey(device)}`;
  const isStopping = (device: DeviceSummary) => stopping.has(stoppingKey(device));

  const hostDisabled = state.hostStatus === "disabled";

  useAtomMount(
    props.visible && loaded && !hostDisabled
      ? deviceHostProbeAtom(environmentId)
      : NO_DEVICE_PROBE_ATOM,
  );

  const sessions = state.sessions.filter((session) => session.threadId === threadId);
  const activeSession = props.surface.target
    ? sessions.find(
        (session) =>
          session.deviceId === props.surface.target?.deviceId &&
          session.hostId === props.surface.target.hostId,
      )
    : undefined;
  const activeDevice = activeSession
    ? state.devices.find(
        (device) => device.hostId === activeSession.hostId && device.id === activeSession.deviceId,
      )
    : undefined;
  const activeHost = activeDevice
    ? state.hosts.find((host) => host.id === activeDevice.hostId)
    : undefined;

  const refreshDevices = () => list({ environmentId, input: {} });

  const startOperation = (pending: DeviceSummary | null) => {
    const started = { scope, pending, error: null };
    setOperation(started);

    return (error: string | null) =>
      setOperation((current) =>
        current === started ? { ...started, pending: null, error } : current,
      );
  };

  const selectDevice = async (device: DeviceSummary) => {
    const settleOperation = startOperation(device);
    const openPanel = startPanelOpen();
    // The new session's snapshot arrives before `open` resolves; the picker reveals it below.
    const untrack = trackUserDeviceOpen(environmentId, threadId, {
      hostId: device.hostId,
      deviceId: device.id,
    });
    // Closing the picker while the device boots keeps its tab closed, even if it is reopened.
    let pickerClosed = false;
    const stopWatchingPicker = useRightPanelStore.subscribe((store) => {
      const pickerShown = selectThreadRightPanelState(
        store.byThreadKey,
        props.threadRef,
      ).surfaces.some((surface) => surface.id === props.surface.id);
      if (!pickerShown) pickerClosed = true;
    });
    const result = await open({
      environmentId,
      input: {
        threadId,
        hostId: device.hostId,
        deviceId: device.id,
        platform: device.platform,
      },
    }).finally(() => {
      untrack();
      stopWatchingPicker();
    });
    if (result._tag === "Failure") settleOperation(formatEnvironmentQueryError(result.cause, m));
    else {
      if (!pickerClosed) {
        openPanel(() =>
          useRightPanelStore.getState().openDevice(
            props.threadRef,
            {
              hostId: result.value.hostId,
              deviceId: result.value.deviceId,
              platform: device.platform,
              name: device.name,
            },
            "user",
            props.surface.id,
          ),
        );
      }
      setSearch({ scope, query: "" });
      settleOperation(null);
    }
  };

  const stopDevices = async (devices: readonly DeviceSummary[]) => {
    setStopError(undefined);
    setStopping((current) => new Set([...current, ...devices.map(stoppingKey)]));
    const results = await Promise.all(
      devices.map(async (device) => {
        const result = await shutdown({
          environmentId,
          input: { hostId: device.hostId, deviceId: device.id, platform: device.platform },
        }).finally(() =>
          setStopping((current) => {
            const next = new Set(current);
            next.delete(stoppingKey(device));
            return next;
          }),
        );
        if (result._tag === "Success")
          useRightPanelStore
            .getState()
            .closeStoppedDevice(environmentId, { hostId: device.hostId, deviceId: device.id });
        return result;
      }),
    );
    const failure = results.find((result) => result._tag === "Failure");
    if (failure?._tag === "Failure") setStopError(formatEnvironmentQueryError(failure.cause, m));
  };

  const floatActive = () => {
    if (!activeDevice) return;
    usePreviewMiniPlayerStore.getState().open(props.threadRef, {
      kind: "device",
      hostId: activeDevice.hostId,
      deviceId: activeDevice.id,
      platform: activeDevice.platform,
      name: activeDevice.name,
    });
    useRightPanelStore.getState().close(props.threadRef);
  };

  const closeSurface = () => {
    const store = useRightPanelStore.getState();
    const { activeSurfaceId } = selectThreadRightPanelState(store.byThreadKey, props.threadRef);
    store.closeSurface(props.threadRef, props.surface.id);
    focusPanelTerminalAfterClose(props.threadRef, activeSurfaceId);
  };

  const closeActive = (powerOff: boolean) => {
    if (!powerOff) {
      closeSurface();
      return;
    }
    if (!activeSession) return;
    const settleOperation = startOperation(null);
    void close({
      environmentId,
      input: {
        threadId,
        hostId: activeSession.hostId,
        deviceId: activeSession.deviceId,
        shutdown: powerOff,
      },
    }).then((result) => {
      if (result._tag === "Failure") settleOperation(formatEnvironmentQueryError(result.cause, m));
      else closeSurface();
    });
  };

  const bootingDevices =
    state.bootingDevices?.filter((device) => device.threadId === threadId) ?? [];
  const { ready: hostReady, busy: hostBusy } = deviceHubReadiness(state);
  const loading = !activeDevice && (pendingDevice !== null || hostBusy || !loaded);
  // Without a first snapshot a failed subscription never settles on its own.
  const loadError = loaded ? null : stateError;
  const diagnostics = state.hosts.flatMap((host) => {
    const status = state.hostStatuses[host.id];
    const detail = status?.detail ?? (host.kind === "local" ? state.hostStatusDetail : undefined);
    return detail && (status?.status ?? state.hostStatus) === "ready"
      ? [
          {
            hostId: host.id,
            label: host.label,
            detail,
            incompletePlatforms: incompleteListings(status),
          },
        ]
      : [];
  });
  const androidHint =
    hostReady &&
    !isAndroidDiscoveryUncertain(state) &&
    !state.devices.some((device) => device.platform === "android") &&
    !state.hosts.some((host) =>
      host.platforms.some(({ platform, available }) => platform === "android" && !available),
    ) ? (
      <p className="max-w-sm text-xs text-muted-foreground">
        <T>
          No Android virtual devices found. Create one in Android Studio's Device Manager, then
          refresh.
        </T>
      </p>
    ) : null;

  if (loaded && (!state.onboardingCompleted || hostDisabled)) {
    return (
      <Dialog
        open={props.visible}
        onOpenChange={(isOpen) => {
          if (!isOpen) props.onDismissSetup();
        }}
      >
        <WizardPopup>
          <DeviceSetup environmentId={environmentId} state={state} />
        </WizardPopup>
      </Dialog>
    );
  }

  return (
    <PreviewPanelShell mode={props.mode}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          className={cn(
            "shrink-0 bg-background",
            loading && "absolute inset-x-0 top-0 z-10 max-h-[40%] overflow-y-auto",
          )}
        >
          <div hidden={!!activeDevice}>
            {diagnostics.map((diagnostic) => (
              <DeviceDiscoveryWarning
                key={`${environmentId}\u0000${diagnostic.hostId}`}
                label={diagnostic.label}
                detail={diagnostic.detail}
                incompletePlatforms={diagnostic.incompletePlatforms}
                onRetry={refreshDevices}
              />
            ))}
          </div>
          <DeviceHostUpdates
            state={state}
            environmentId={environmentId}
            activeHostId={activeDevice?.hostId}
          />
          {bootingDevices.length > 0 ? (
            <div role="status" className="border-b px-3 py-2 text-xs text-muted-foreground">
              <T>
                Starting <Var>{bootingDevices.map((device) => device.name).join(", ")}</Var>… This
                can take a minute.
              </T>
            </div>
          ) : null}
          {operationError ? (
            <DeviceNotice onDismiss={() => setOperation(null)}>{operationError}</DeviceNotice>
          ) : null}
          {stopError !== undefined ? (
            <DeviceNotice onDismiss={() => setStopError(undefined)}>{stopError}</DeviceNotice>
          ) : null}
        </div>
        <div className="@container relative flex min-h-0 flex-1">
          {activeDevice && activeSession ? (
            <DeviceWorkspace
              key={`${environmentId}\u0000${deviceKey(activeDevice)}`}
              environmentId={environmentId}
              device={activeDevice}
              hostLabel={activeHost?.label ?? gt`Device host`}
              hostKind={activeHost?.kind}
              hostDiagnostics={
                diagnostics.find(({ hostId }) => hostId === activeDevice.hostId)?.detail
              }
              visible={props.visible}
              onFloat={floatActive}
              onClose={() => closeActive(false)}
              onPowerOff={() => closeActive(true)}
            />
          ) : loading ? (
            <DeviceLoadingView
              name={pendingDevice?.name ?? gt`Devices`}
              description={
                pendingDevice
                  ? `${state.hosts.find((host) => host.id === pendingDevice.hostId)?.label ?? gt`Device host`} · ${pendingDevice.version}`
                  : ""
              }
              stage="opening"
              message={
                loadError ??
                (pendingDevice
                  ? pendingDevice.booted
                    ? gt`Opening device…`
                    : gt`Starting device…`
                  : state.hostStatus === "installing"
                    ? (state.hostStatusDetail ?? gt`Installing device support…`)
                    : gt`Finding devices…`)
              }
              error={loadError !== null}
            >
              {loadError !== null ? (
                <Button size="sm" variant="outline" onClick={refreshState}>
                  <T>Retry</T>
                </Button>
              ) : null}
            </DeviceLoadingView>
          ) : hostReady && state.devices.length > 0 ? (
            <DeviceList
              key={environmentId}
              devices={state.devices}
              hosts={state.hosts}
              query={search.scope === scope ? search.query : ""}
              onQueryChange={(query) => setSearch({ scope, query })}
              isStopping={isStopping}
              onSelect={(device) => void selectDevice(device)}
              onStop={(devices) => void stopDevices(devices)}
              onRefresh={refreshDevices}
              footer={androidHint}
            />
          ) : (
            <div className="scrollbar-gutter-both flex size-full flex-col items-center justify-center-safe gap-6 overflow-y-auto px-5 py-8 text-center text-sm text-muted-foreground">
              {state.devices.length === 0 ? (
                <>
                  <SmartphoneIcon className="size-6 opacity-60" />
                  <p
                    className="max-h-32 w-full max-w-sm overflow-y-auto whitespace-pre-line break-words"
                    tabIndex={state.hostStatus === "failed" ? 0 : undefined}
                  >
                    {state.hostStatus === "failed"
                      ? (state.hostStatusDetail ?? gt`The device hub failed to start.`)
                      : gt`No simulators or emulators were found on this environment.`}
                  </p>
                </>
              ) : null}
              {androidHint}
              <Button variant="outline" size="sm" onClick={() => void refreshDevices()}>
                <T>Refresh devices</T>
              </Button>
            </div>
          )}
        </div>
      </div>
    </PreviewPanelShell>
  );
}

function DeviceNotice(props: { readonly onDismiss: () => void; readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <div
      role="alert"
      className="flex items-start gap-2 border-b bg-destructive/5 px-3 py-2 text-xs text-destructive"
    >
      <CircleAlertIcon className="mt-1 size-3.5 shrink-0" />
      <div
        className="max-h-32 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words"
        tabIndex={0}
      >
        {props.children}
      </div>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Dismiss device error`}
        onClick={props.onDismiss}
      >
        <XIcon />
      </Button>
    </div>
  );
}

function DeviceDiscoveryWarning(props: {
  readonly label: string;
  readonly detail: string;
  readonly incompletePlatforms: readonly DevicePlatform[];
  readonly onRetry: () => Promise<unknown>;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [dismissedCause, setDismissedCause] = useState<string | null>(null);
  const cause = `${props.incompletePlatforms.join()}\u0000${props.detail}`;
  // A dismissal hides one occurrence; a cause that returns later shows again.
  if (dismissedCause !== null && dismissedCause !== cause) setDismissedCause(null);
  if (dismissedCause === cause) return null;
  const platforms = props.incompletePlatforms.map(platformName);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b px-3 py-1 text-xs text-muted-foreground"
    >
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-2">
        <CircleAlertIcon className="mt-px size-3.5 shrink-0 text-warning-foreground" />
        <span className="min-w-0">
          {platforms.length > 1
            ? gt`${{ first: platforms[0] }} and ${{ second: platforms[1] }} lists on ${{ host: props.label }} may be incomplete.`
            : platforms.length === 1
              ? gt`${{ platform: platforms[0] }} list on ${{ host: props.label }} may be incomplete.`
              : gt`Device discovery on ${{ host: props.label }} reported a warning.`}
        </span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-0.5">
        {platforms.length > 0 ? (
          <Button
            size="micro"
            variant="ghost"
            disabled={retrying}
            aria-label={gt`Retry device discovery on ${{ host: props.label }}`}
            onClick={() => {
              setRetrying(true);
              void props.onRetry().finally(() => setRetrying(false));
            }}
          >
            {retrying ? gt`Retrying…` : gt`Retry`}
          </Button>
        ) : null}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger
            aria-label={gt`Details for ${{ host: props.label }}`}
            render={<Button size="micro" variant="ghost" />}
          >
            <T>Details</T>
          </PopoverTrigger>
          <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
            <p className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
              {props.detail}
            </p>
          </PopoverPopup>
        </Popover>
        <Button
          size="icon-micro"
          variant="ghost"
          aria-label={gt`Dismiss device warning for ${{ host: props.label }}`}
          onClick={() => {
            setOpen(false);
            setDismissedCause(cause);
          }}
        >
          <XIcon />
        </Button>
      </span>
    </div>
  );
}
