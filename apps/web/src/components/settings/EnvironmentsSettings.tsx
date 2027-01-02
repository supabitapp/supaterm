import { distinctRelayLabels } from "@supaterm/client-runtime/connection";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { EnvironmentsMap } from "./EnvironmentsMap";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { Fragment, useState } from "react";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { orderPinnedEnvironmentsFirst } from "@supaterm/client-runtime/state/presentation";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { isPinnedSectionBoundary } from "../../hooks/useEnvironmentPin";
import { fleetExitText, isFleetEntry } from "@supaterm/client-runtime/state/fleet";
import { SettingsEmptyRow, SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { LocalEnvironmentSetting } from "./LocalEnvironmentSetting";
import { useSearchableSetting } from "./settingsSearch";
import { FleetSection } from "./FleetSettings";
import { LinkedEnvironmentsSections } from "./LinkedEnvironmentsSettings";
import { LoadBalancingSettings } from "./LoadBalancingSettings";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import {
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  supportsDesktopAppUpdate,
} from "~/versionSkew";
import { environmentCatalog } from "~/connection/catalog";
import { type AddEnvironmentPrefill, addEnvironmentPrefillAtom } from "~/state/linkedThreadView";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironment,
} from "~/state/environments";
import { requestConfirmDialog } from "~/confirmDialog";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentIdsKey } from "~/state/environmentAtomList";
import { environmentUpdateStatesAtom } from "~/state/server";
import { ServerUpdatesAction, type ServerUpdateTarget } from "../ServerUpdateAction";
import { LocalEnvironmentRow, SavedBackendListRow } from "./SavedEnvironmentRows";
import { AddEnvironmentDialog } from "./AddEnvironmentDialog";
import { T, useGT, useMessages } from "gt-react";

export function EnvironmentsSettings() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const { environments } = useEnvironments();
  const primaryEnvironment = usePrimaryEnvironment();
  const removeEnvironment = useAtomCommand(environmentCatalog.remove, { reportFailure: false });
  const setEnvironmentEnabled = useAtomCommand(environmentCatalog.setEnabled, {
    reportFailure: false,
  });
  const savedEnvironments = environments.filter(
    (environment) => environment.entry.target._tag !== "PrimaryConnectionTarget",
  );
  const relayLabels = distinctRelayLabels(savedEnvironments.map((item) => item.entry));
  const listedEnvironments = environments.filter(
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
  const [pickedEnvironmentsView, setPickedEnvironmentsView] = useState<"map" | "list">("list");
  const environmentsView = roomForMap ? pickedEnvironmentsView : "list";
  const environmentsEmpty = environmentsView === "list" && listedEnvironments.length === 0;
  const environmentsDescription = gt`This machine and the others running Supaterm, such as a server or another computer.`;
  // A machine the map knows only through a link is paired as that machine, at its address.
  const openAddEnvironment = (target: AddEnvironmentPrefill) => {
    setRouteTarget(null);
    setSavedBackendError(null);
    setAddPrefill(target);
  };
  const [removingSavedEnvironmentId, setRemovingSavedEnvironmentId] =
    useState<EnvironmentId | null>(null);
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
    const label = relayLabels.get(environment.environmentId) ?? environment.label;
    const fleet = fleetExitText("remove-from-device", label, m);
    const confirmed = await requestConfirmDialog(
      isFleetEntry(environment.entry)
        ? `${fleet.title}\n${fleet.description}`
        : gt`Remove ${{ environment: label }} from this device?
This forgets its pairing, credentials, and cached threads here. Switch it off instead to keep it saved.`,
      { variant: "destructive" },
    );
    if (confirmed === true) await removeSavedBackend(environment);
  };

  const renderSavedEnvironment = (environment: EnvironmentPresentation) => {
    const { target } = environment.entry;
    if (target._tag === "PrimaryConnectionTarget" || isDesktopLocalConnectionTarget(target)) {
      return null;
    }
    return (
      <SavedBackendListRow
        key={environment.environmentId}
        environment={environment}
        displayLabel={relayLabels.get(environment.environmentId) ?? environment.label}
        removingEnvironmentId={removingSavedEnvironmentId}
        onSetEnabled={handleSetSavedBackendEnabled}
        onRemove={handleRemoveSavedBackend}
        onAddRoute={(target) => {
          setRouteTarget(target);
          setSavedBackendError(null);
          setAddBackendDialogOpen(true);
        }}
      />
    );
  };
  return (
    <SettingsPageContainer>
      <SettingsSection
        {...searchableSetting("remote-environments")}
        title={gt`Environments`}
        description={environmentsEmpty ? undefined : environmentsDescription}
        headerAction={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {roomForMap ? (
              <ToggleGroup
                aria-label={gt`Show environments as`}
                value={[environmentsView]}
                onValueChange={(next) => {
                  const value = next[0];
                  if (value === "map" || value === "list") setPickedEnvironmentsView(value);
                }}
              >
                <Toggle value="list">
                  {gt({ context: "view switch: show items as a list" })`List`}
                </Toggle>
                <Toggle value="map">
                  {gt({ context: "view switch: show machines as a diagram" })`Map`}
                </Toggle>
              </ToggleGroup>
            ) : null}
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
            renderSavedEnvironment={renderSavedEnvironment}
          />
        ) : environmentsEmpty ? (
          <SettingsEmptyRow
            title={gt`No environments connected`}
            description={environmentsDescription}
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
                  {renderSavedEnvironment(environment) ?? (
                    <LocalEnvironmentRow environment={environment} />
                  )}
                </Fragment>
              );
            })}
          </>
        )}
      </SettingsSection>
      <FleetSection />
      {environmentsView === "list" ? <LinkedEnvironmentsSections /> : null}
      <LoadBalancingSettings environments={loadBalancingEnvironments} />
      {window.desktopBridge ? (
        <SettingsSection id="this-app" title={gt`This app`}>
          <LocalEnvironmentSetting />
        </SettingsSection>
      ) : null}
    </SettingsPageContainer>
  );
}
