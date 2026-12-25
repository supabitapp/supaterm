import { backgroundActivityOverrideSettings } from "@supaterm/client-runtime/provider-advanced";
import { isProviderUpdateActive } from "@supaterm/client-runtime/provider-update";
import { SettingsGroup } from "./SettingsGroup";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import type { AcpRegistryUrlAuthAction } from "@supaterm/contracts/acpRegistry";
import {
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
  AuthOrchestrationReadScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@supaterm/contracts/model";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
} from "@supaterm/contracts/providerInstance";
import { type ServerProvider, resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { resolveProviderInstanceEnabled } from "@supaterm/contracts/settings";
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  errorDisplayMessage,
  safeErrorLogAttributes,
  thrownErrorMessage,
} from "@supaterm/client-runtime/errors";
import {
  buildProviderInstanceOverridePatch,
  canManageProviderAccount,
  canWriteProviderOverride,
  classifyProviderEnvironmentAccess,
  deriveProviderInstanceRows,
  planProviderInstanceUpdate,
  type ProviderEnvironmentAccess,
  providerEnvironmentUnavailableText,
  providerInstanceFailureText,
  type ProviderInstanceRow as ProviderInstanceRowModel,
  type ProviderOperateAccess,
  readCodexSetupMode,
  removedInstanceManagedAgent,
  resolveProviderInstanceEnablement,
  resolveRemoteOperateAccess,
  settleProviderInstanceSave,
  withCodexSetupMode,
  withProviderEnabled,
} from "@supaterm/client-runtime/provider-instance-settings";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  IDLE_COMPACTION_MODES,
  type IdleCompactionMode,
  type UnifiedSettings,
} from "@supaterm/contracts/settings";
import {
  getBackgroundActivityPresetSettings,
  resolveServerBackgroundActivitySettings,
} from "@supaterm/shared/backgroundActivitySettings";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Result from "effect/Result";
import { PlusIcon } from "@supaterm/icons";
import { useContext, useRef, useState, type ReactNode } from "react";

import {
  useEnvironmentSettings,
  usePersistEnvironmentProviderInstanceMutation,
  useUpdateEnvironmentSettings,
  useUpdateEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "../../hooks/useSettings";
import { useStableCallback } from "../../hooks/useStableCallback";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { cn } from "../../lib/utils";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import {
  EMPTY_SERVER_PROVIDERS,
  latestProviderCheckedAt,
  providerLastCheckedAtAtom,
  providerManualRefreshStampAtom,
  providersIgnoringCheckedAtAtom,
  serverEnvironment,
} from "../../state/server";
import { useEnvironmentSessionState } from "../../state/session";
import { useProjects, useServerConfigs } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { ProviderUpdatesAction } from "../ProviderUpdatesAction";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { ScrollArea } from "../ui/scroll-area";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";
import { ExpandableText } from "./ExpandableText";
import { IntervalSecondsField } from "./IntervalSecondsField";
import { ProviderMcpNotices } from "./McpServerNotices";
import { ProviderInstanceCard } from "./ProviderInstanceCard";
import { useSecretSources } from "./SecretSourceInput";
import { UsageProviderSettings } from "./UsageProviderSettings";
import { useManagedPolicy } from "~/state/managedPolicy";
import { managedSettingDenial } from "@supaterm/client-runtime/managed-policy";
import { ProviderSetupSection, readAntigravityAuthMethod } from "./ProviderSetupSection";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { CodexSetupSection, CodexManagedRuntimeFields } from "./CodexSetupSection";
import { providerClients } from "./providerDriverMeta";
import { useSearchableSetting } from "./settingsSearch";
import { durationToSeconds, PROVIDER_HEALTH_INTERVAL_STEP_SECONDS } from "./SettingsPanels.logic";
import {
  PolicyTooltip,
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { T, useGT, plural, Var, useMessages } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function modelListChanges(current: ReadonlyArray<string>, next: ReadonlyArray<string>) {
  const currentSet = new Set(current);
  const nextSet = new Set(
    next.flatMap((model) => {
      const trimmed = model.trim();
      return trimmed === "" ? [] : [trimmed];
    }),
  );
  return [...new Set([...currentSet, ...nextSet])].flatMap((model) =>
    currentSet.has(model) === nextSet.has(model) ? [] : [{ model, selected: nextSet.has(model) }],
  );
}

function configuredBinaryPath(config: unknown): string {
  if (config === null || typeof config !== "object" || !("binaryPath" in config)) return "";
  return typeof config.binaryPath === "string" ? config.binaryPath.trim() : "";
}

// Subscribe only in the label so checkedAt updates and manual refreshes do not rerender the panel.
function ProviderLastChecked({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const lastCheckedAt = useAtomValue(providerLastCheckedAtAtom(environmentId));
  const lastCheckedRelative = useRelativeTimeState(lastCheckedAt);

  if (lastCheckedRelative.status === "missing") {
    return null;
  }

  if (lastCheckedRelative.status === "invalid") {
    return (
      <span>
        <T>Checked unavailable</T>
      </span>
    );
  }

  return (
    <span>
      {lastCheckedRelative.suffix ? (
        <T context="the time is an elapsed time such as 5m">
          Checked{" "}
          <span className="font-mono tabular-nums">
            <Var>{lastCheckedRelative.value}</Var>
          </span>{" "}
          ago
        </T>
      ) : (
        gt`Checked ${{ time: lastCheckedRelative.value }}`
      )}
    </span>
  );
}

const providerCardHeightClassName =
  "@min-[44rem]/providers:h-[min(44rem,calc(100dvh-16rem))] @min-[44rem]/providers:min-h-80";

function ProviderSettingsPlaceholder({
  icon,
  title,
  description,
  children,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly description: string;
  readonly children?: ReactNode;
}) {
  const searchableSetting = useSearchableSetting();
  return (
    <SettingsSection {...searchableSetting("providers")} variant="plain">
      <SettingsGroup
        divided={false}
        className={cn(
          providerCardHeightClassName,
          "scrollbar-gutter-both flex overflow-x-hidden overflow-y-auto",
        )}
      >
        <Empty>
          <EmptyMedia variant="icon">{icon}</EmptyMedia>
          <EmptyHeader>
            <EmptyTitle>{title}</EmptyTitle>
            <EmptyDescription>{description}</EmptyDescription>
          </EmptyHeader>
          {children ? <EmptyContent className="max-w-xl">{children}</EmptyContent> : null}
        </Empty>
      </SettingsGroup>
    </SettingsSection>
  );
}

function EnvironmentUnavailablePlaceholder({
  environment,
  access,
}: {
  readonly environment: EnvironmentPresentation;
  readonly access: Exclude<ProviderEnvironmentAccess, { kind: "editable" | "read-only" }>;
}) {
  const m = useMessages();
  const { title, description, error } = providerEnvironmentUnavailableText(access, environment, m);
  // No spinner: this state can persist indefinitely for a wedged device, and a
  // continuously repainting animation would run the whole time.
  return (
    <ProviderSettingsPlaceholder
      icon={
        <EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(environment.serverConfig)} />
      }
      title={title}
      description={description}
    >
      {error ? (
        <ExpandableText
          key={environment.environmentId}
          text={error}
          className="w-full text-left font-mono text-xs leading-relaxed text-muted-foreground"
        />
      ) : null}
    </ProviderSettingsPlaceholder>
  );
}

interface ProviderSettingsTarget {
  readonly environmentId: EnvironmentId;
  readonly instanceId?: ProviderInstanceId;
  readonly projectIds: readonly ProjectId[];
}

export function ProviderSettingsPanel(target: ProviderSettingsTarget) {
  return (
    <SettingsPageContainer width="readable" className="@container/providers">
      <ProviderSettingsPanelContent
        key={`${target.environmentId}:${target.instanceId ?? ""}`}
        {...target}
      />
    </SettingsPageContainer>
  );
}

function ProviderSettingsPanelContent(target: ProviderSettingsTarget) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const environment = environments.find((option) => option.environmentId === target.environmentId);

  if (!environment) {
    return (
      <ProviderSettingsPlaceholder
        icon={<EnvironmentMachineIcon kind={resolveEnvironmentMachineKind(null)} />}
        title={gt`Device unavailable`}
        description={gt`Reconnect this device to set up its provider, or select another device.`}
      />
    );
  }
  return (
    <RemoteSessionGatedProviderSettings
      environment={environment}
      targetInstanceId={target.instanceId}
      projectIds={target.projectIds}
    />
  );
}

function RemoteSessionGatedProviderSettings({
  environment,
  targetInstanceId,
  projectIds,
}: {
  readonly environment: EnvironmentPresentation;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
  readonly projectIds: readonly ProjectId[];
}) {
  const sessionState = useEnvironmentSessionState(environment.environmentId);
  const operateAccess = resolveRemoteOperateAccess({
    session: sessionState.data,
    isPending: sessionState.isPending,
    hasError: sessionState.hasError,
  });
  return (
    <AccessGatedProviderSettings
      environment={environment}
      operateAccess={operateAccess}
      targetInstanceId={targetInstanceId}
      projectIds={projectIds}
    />
  );
}

function AccessGatedProviderSettings({
  environment,
  operateAccess,
  targetInstanceId,
  projectIds,
}: {
  readonly environment: EnvironmentPresentation;
  readonly operateAccess: ProviderOperateAccess;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
  readonly projectIds: readonly ProjectId[];
}) {
  const access = classifyProviderEnvironmentAccess({
    connectionPhase: environment.connection.phase,
    hasServerConfig: environment.serverConfig !== null,
    operateAccess,
  });
  if (access.kind !== "editable" && access.kind !== "read-only") {
    return <EnvironmentUnavailablePlaceholder environment={environment} access={access} />;
  }
  return (
    <>
      {environment.serverConfig?.environment.capabilities.agentMcpServerUpdates &&
      environment.serverConfig.managedPolicy?.limits?.mcpGateway === false ? (
        <ProviderMcpNotices environmentId={environment.environmentId} />
      ) : null}
      <EnvironmentProviderSettings
        environmentId={environment.environmentId}
        environmentLabel={environment.label}
        readOnly={access.kind === "read-only"}
        targetInstanceId={targetInstanceId}
        projectIds={projectIds}
      />
    </>
  );
}

const NO_PROJECT_IDS: readonly ProjectId[] = [];
const NO_FAVORITES: UnifiedSettings["favorites"] = [];

export function EnvironmentProviderSettings({
  environmentId,
  environmentLabel,
  readOnly = false,
  targetInstanceId,
  projectIds = NO_PROJECT_IDS,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly targetInstanceId?: ProviderInstanceId | undefined;
  readonly projectIds?: readonly ProjectId[];
  readonly readOnly?: boolean;
}) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const settings = useEnvironmentSettings(environmentId);
  const idleCompactionDenial = managedSettingDenial(
    [useManagedPolicy(environmentId)],
    ["idleCompaction"],
    useMessages(),
  );
  const idleCompactionLabels = {
    onReturn: gt`When you return`,
    beforeCacheExpires: gt`Before the cache expires (beta)`,
    off: gt`Never`,
  };
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const session = useEnvironmentSessionState(environmentId);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRefreshProviders = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const updateModelPreferences = useUpdateEnvironmentModelPreferences(environmentId);
  const toggleModelFavorite = useToggleEnvironmentModelFavorite(environmentId);
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const serverProviders = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  // Older servers decode an unknown providerInstances key away, so sending
  // a project override patch would silently do nothing. Hide the switch
  // instead of offering a control that can never take effect.
  const configs = useServerConfigs();
  const supportsProjectProviderOverrides = configs.has(environmentId);
  const refreshServerProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider, {
    reportFailure: false,
  });
  const uninstallAcpRegistryManagedBinary = useAtomCommand(
    serverEnvironment.uninstallAcpRegistryManagedBinary,
    { reportFailure: false },
  );
  const acceptAcpRegistryUrlAuth = useAtomCommand(serverEnvironment.acceptAcpRegistryUrlAuth, {
    reportFailure: false,
  });
  const [isRefreshingProviders, setIsRefreshingProviders] = useState(false);
  const [isAddInstanceDialogOpen, setIsAddInstanceDialogOpen] = useState(false);
  const [selectedInstanceId, setSelectedInstanceId] = useState<ProviderInstanceId | null>(
    targetInstanceId ?? null,
  );
  const [updatingProviderInstanceIds, setUpdatingProviderInstanceIds] = useState<
    ReadonlySet<ProviderInstanceId>
  >(() => new Set());
  const refreshingRef = useRef(false);
  const updatingInstanceIdsRef = useRef<Set<ProviderInstanceId>>(new Set());

  // Rows call these at event time and receive the same functions every render,
  // so a settings write or provider push only redraws the row it changed.
  const acceptUrlAuthentication = useStableCallback(
    (instanceId: ProviderInstanceId, action: AcpRegistryUrlAuthAction) => {
      void acceptAcpRegistryUrlAuth({
        environmentId,
        input: { instanceId, elicitationId: action.elicitationId },
      }).then((result) => {
        if (result._tag === "Success" && !result.value.accepted) {
          toastManager.add({
            type: "warning",
            title: gt`Authentication request expired`,
            description: gt`Refresh the provider and start the authentication flow again.`,
          });
          return;
        }
        if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          toastManager.add({
            type: "error",
            title: gt`Could not continue authentication`,
            description:
              error instanceof Error
                ? (thrownErrorMessage(error, m) ?? error.message)
                : gt`The authentication request expired.`,
          });
        }
      });
    },
  );

  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const providerHealthPreset = getBackgroundActivityPresetSettings(
    resolvedBackgroundActivity.profile,
  ).providerHealthRefreshInterval;
  const providerHealthRefreshIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.providerHealthRefreshInterval,
  );
  const defaultProviderHealthRefreshIntervalSeconds = durationToSeconds(providerHealthPreset);

  const refreshProviders = () => {
    if (refreshingRef.current || !readEnvironmentScope(environmentId, AuthOrchestrationReadScope))
      return;
    refreshingRef.current = true;
    setIsRefreshingProviders(true);
    const refreshedEnvironmentId = environmentId;
    void (async () => {
      const result = await refreshServerProviders({
        environmentId: refreshedEnvironmentId,
        input: { refreshModels: true, reloadSecrets: true },
      });
      refreshingRef.current = false;
      setIsRefreshingProviders(false);
      if (result._tag === "Success") {
        const serverCheckedAt = latestProviderCheckedAt(
          registry.get(serverEnvironment.providersValueAtom(refreshedEnvironmentId)) ??
            EMPTY_SERVER_PROVIDERS,
        );
        registry.set(providerManualRefreshStampAtom(refreshedEnvironmentId), {
          refreshedAt: new Date().toISOString(),
          serverCheckedAt,
        });
      } else if (!isAtomCommandInterrupted(result)) {
        console.warn("Failed to refresh providers", {
          operation: "refresh-providers",
          environmentId: refreshedEnvironmentId,
          ...safeErrorLogAttributes(squashAtomCommandFailure(result)),
        });
      }
    })();
  };

  const runProviderUpdate = useStableCallback(
    async (candidate: Pick<ServerProvider, "driver" | "instanceId">, targetVersion?: string) => {
      if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
      // Ref-based re-entry guard, mirroring refreshProviders: a state updater
      // may run after this function returns, so it cannot gate the dispatch.
      if (updatingInstanceIdsRef.current.has(candidate.instanceId)) {
        return;
      }
      updatingInstanceIdsRef.current.add(candidate.instanceId);
      setUpdatingProviderInstanceIds((previous) => new Set(previous).add(candidate.instanceId));

      const result = await updateProvider({
        environmentId,
        input: {
          provider: candidate.driver,
          instanceId: candidate.instanceId,
          ...(targetVersion ? { targetVersion } : {}),
        },
      });
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Could not update ${{ provider: PROVIDER_DISPLAY_NAMES[candidate.driver] ?? candidate.driver }}`,
            description:
              error instanceof Error
                ? (errorDisplayMessage(error, m) ?? error.message)
                : gt`The provider update command could not be started.`,
          }),
        );
      }
      updatingInstanceIdsRef.current.delete(candidate.instanceId);
      setUpdatingProviderInstanceIds((previous) => {
        if (!previous.has(candidate.instanceId)) {
          return previous;
        }
        const next = new Set(previous);
        next.delete(candidate.instanceId);
        return next;
      });
    },
  );

  const rows = deriveProviderInstanceRows(settings, serverProviders, targetInstanceId);

  const targetInstanceMissing =
    targetInstanceId !== undefined &&
    selectedInstanceId === targetInstanceId &&
    !rows.some((row) => row.instanceId === targetInstanceId);
  const selectedRow =
    rows.find((row) => row.instanceId === selectedInstanceId) ??
    (targetInstanceMissing ? null : (rows[0] ?? null));

  const updateInstance = useStableCallback(
    async (
      instanceId: ProviderInstanceId,
      previous: ProviderInstanceConfig,
      next: ProviderInstanceConfig,
    ) => {
      const { patch, providerInstanceMutation } = planProviderInstanceUpdate({
        settings,
        providers: serverProviders,
        instanceId,
        previous,
        next,
        canWriteSettings: readEnvironmentScope(environmentId, AuthSettingsWriteScope),
      });
      const save = settleProviderInstanceSave(
        await persistProviderInstance(providerInstanceMutation, patch),
        providerInstanceMutation,
        m,
      );
      if (save.saved) return true;
      if (save.error !== null) {
        toastManager.add({
          type: "error",
          title: gt`Could not update provider instance`,
          description: save.error,
        });
      }
      return false;
    },
  );

  const removeInstance = useStableCallback(async (row: ProviderInstanceRowModel) => {
    const { instanceId } = row;
    const result = await persistProviderInstance({ operation: "remove", instanceId });
    if (result._tag === "Failure") {
      const error = providerInstanceFailureText(result, m);
      if (error === null) return;
      toastManager.add({
        type: "error",
        title: row.isDefault
          ? gt`Could not reset provider instance`
          : gt`Could not delete provider instance`,
        description: error,
      });
      return;
    }
    const agentId =
      row.isDefault || row.explicitInstance === undefined
        ? null
        : removedInstanceManagedAgent(row.explicitInstance);
    if (agentId === null) return;

    // The server decides from its latest settings whether this was the last
    // instance using the managed agent. A client-side snapshot check can race
    // two removals and make both callers skip cleanup.
    const uninstallResult = await uninstallAcpRegistryManagedBinary({
      environmentId,
      input: { agentId },
    });
    if (uninstallResult._tag === "Failure" && !isAtomCommandInterrupted(uninstallResult)) {
      const error = squashAtomCommandFailure(uninstallResult);
      toastManager.add({
        type: "warning",
        title: gt`Provider deleted, but managed files remain`,
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : gt`Managed binary cleanup failed.`,
      });
    }
  });

  const writeProjectOverride = useStableCallback(
    (instanceId: ProviderInstanceId, next: boolean | undefined) => {
      updateSettings({
        projectSettingsOverrides: buildProviderInstanceOverridePatch(
          settings,
          projectIds,
          instanceId,
          next,
        ),
      });
    },
  );

  const stableUpdateModelPreferences = useStableCallback(updateModelPreferences);
  const stableToggleModelFavorite = useStableCallback(toggleModelFavorite);
  const actions: ProviderInstanceRowActions = {
    acceptUrlAuthentication,
    runProviderUpdate,
    updateInstance,
    removeInstance,
    writeProjectOverride,
    updateModelPreferences: stableUpdateModelPreferences,
    toggleModelFavorite: stableToggleModelFavorite,
    selectInstance: setSelectedInstanceId,
  };
  // resolveModelPreferences falls back to a fresh `[]`; keep it stable for the rows.
  const favorites = settings.favorites.length > 0 ? settings.favorites : NO_FAVORITES;

  const renderProviderInstance = (row: ProviderInstanceRowModel, mode: "list" | "editor") => {
    const enablement = resolveProviderInstanceEnablement(
      settings,
      row,
      projectIds.length > 0 ? projectIds : null,
      supportsProjectProviderOverrides,
    );
    return (
      <ProviderInstanceRow
        key={row.instanceId}
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        instanceId={row.instanceId}
        driver={row.driver}
        explicitInstance={row.explicitInstance}
        isDefault={row.isDefault}
        mode={mode}
        selected={mode === "list" && selectedRow?.instanceId === row.instanceId}
        readOnly={readOnly}
        canWriteSettings={canWriteSettings}
        liveProvider={serverProviders.find((candidate) => candidate.instanceId === row.instanceId)}
        isUpdateDispatching={updatingProviderInstanceIds.has(row.instanceId)}
        showProjectOverride={enablement.projectScoped}
        projectOverridden={enablement.overridden}
        projectOverrideMixed={enablement.mixed}
        projectOverrideEffectiveEnabled={enablement.enabled}
        projectOverrideDenied={enablement.projectDenial !== undefined}
        projectOverrideDisabled={
          enablement.projectDenial !== undefined ||
          !canWriteProviderOverride(
            session.hasError ? null : session.data,
            settings,
            projectIds,
            row.instanceId,
          )
        }
        modelPreferences={settings.providerModelPreferences?.[row.instanceId]}
        favorites={favorites}
        actions={actions}
      />
    );
  };

  return (
    <>
      <SettingsSection
        {...searchableSetting("providers")}
        variant="plain"
        headerAction={
          <div className="-ms-2 flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
            <ProviderUpdatesAction />
            <SharedTooltipTrigger
              render={
                <Button
                  size="sm"
                  variant="ghost-muted"
                  disabled={isRefreshingProviders || !canRefreshProviders}
                  aria-busy={isRefreshingProviders}
                  onClick={() => void refreshProviders()}
                >
                  <RefreshIcon refreshing={isRefreshingProviders} />
                  <span className="sr-only">
                    <T>Refresh provider status</T>
                  </span>
                  <span className="hidden min-w-0 truncate @min-[32rem]/providers:inline">
                    {isRefreshingProviders ? (
                      gt`Refreshing providers`
                    ) : (
                      <ProviderLastChecked environmentId={environmentId} />
                    )}
                  </span>
                </Button>
              }
              label={
                <>
                  <T>Refresh provider status</T>
                </>
              }
            />
            {!readOnly ? (
              <Button size="sm" variant="outline" onClick={() => setIsAddInstanceDialogOpen(true)}>
                <PlusIcon />
                <T>Add provider</T>
              </Button>
            ) : null}
          </div>
        }
      >
        {readOnly ? (
          <SettingsGroup divided={false} className="overflow-hidden">
            <SettingsRow
              title={gt`Limited permissions`}
              description={gt`This session can view ${{ environment: environmentLabel }}'s providers but can't change their settings.`}
            />
          </SettingsGroup>
        ) : null}
        <SettingsGroup
          divided={false}
          className={cn(
            providerCardHeightClassName,
            "overflow-hidden in-data-settings-page-scroll:border-border/70 @min-[44rem]/providers:grid @min-[44rem]/providers:grid-cols-[17rem_minmax(0,1fr)]",
          )}
        >
          <div className="border-b border-border/60 @min-[44rem]/providers:flex @min-[44rem]/providers:min-h-0 @min-[44rem]/providers:flex-col @min-[44rem]/providers:border-r @min-[44rem]/providers:border-b-0">
            <ScrollArea
              scrollFade
              chainVerticalScroll
              className="max-h-[min(16rem,40dvh)] @min-[44rem]/providers:max-h-none @min-[44rem]/providers:flex-1"
            >
              {rows.map((row) => renderProviderInstance(row, "list"))}
            </ScrollArea>
          </div>

          <div
            data-provider-detail
            className="min-w-0 bg-background @min-[44rem]/providers:min-h-0"
          >
            {selectedRow ? (
              <ScrollArea scrollFade chainVerticalScroll className="@min-[44rem]/providers:h-full">
                {/* Flat sections run dividers edge to edge and inset text like the list beside them. */}
                <div className="pt-2 pb-4 [&>*:not(:first-child)]:border-t [&>*:not(:first-child)]:border-border/60 dark:[&>*:not(:first-child)]:border-white/8">
                  {renderProviderInstance(selectedRow, "editor")}
                </div>
              </ScrollArea>
            ) : (
              <div className="p-6 text-sm text-muted-foreground">
                {targetInstanceMissing
                  ? gt`This provider instance is no longer available on this device.`
                  : gt`No providers configured.`}
              </div>
            )}
          </div>
        </SettingsGroup>
      </SettingsSection>

      {configs.get(environmentId)?.environment.capabilities.usageLimitSources ? (
        <UsageProviderSettings
          key={environmentId}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          sources={settings.usageLimitSources}
          readOnly={readOnly || !canManageProviders}
        />
      ) : null}

      <SettingsSection title={gt`Advanced`}>
        <SettingsRow
          id={searchableSetting("claude-idle-compaction").id}
          title={searchableSetting("claude-idle-compaction").title}
          description={
            idleCompactionDenial ??
            gt`Choose when Claude compacts an idle thread with at least 200,000 tokens.`
          }
          control={
            <Select<IdleCompactionMode>
              value={settings.idleCompaction}
              disabled={
                !canWriteSettings ||
                readOnly ||
                projectIds.length > 0 ||
                idleCompactionDenial !== undefined
              }
              onValueChange={(value) => {
                if (value !== null) updateSettings({ idleCompaction: value });
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={searchableSetting("claude-idle-compaction").title}
              >
                <SelectValue>{idleCompactionLabels[settings.idleCompaction]}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {IDLE_COMPACTION_MODES.map(({ value }) => (
                  <SelectItem key={value} value={value}>
                    {idleCompactionLabels[value]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          {...searchableSetting("provider-auto-update")}
          settingKeys={["autoUpdateProviders"]}
          description={gt`Install newer provider CLIs when no agent is working. Needs provider update checks; pinned or manually installed CLIs are left alone.`}
          control={
            <Switch
              checked={settings.autoUpdateProviders}
              disabled={readOnly || !canManageProviders}
              onCheckedChange={(checked) =>
                updateSettings({ autoUpdateProviders: Boolean(checked) })
              }
              aria-label={gt`Automatically update provider CLIs`}
            />
          }
        />
        <SettingsRow
          id={searchableSetting("provider-health-check-interval").id}
          title={
            <span className="inline-flex items-center gap-1.5">
              {searchableSetting("provider-health-check-interval").title}
              <PolicyTooltip>
                {gt`This interval is configured here, then the shared Background activity policy decides whether provider probes may run when the timer fires. Custom intervals appear as Advanced in Maintenance settings.`}
              </PolicyTooltip>
            </span>
          }
          description={gt`Refresh provider status, versions, and models in the background. Set to 0 to disable.`}
          resetAction={
            providerHealthRefreshIntervalSeconds !== defaultProviderHealthRefreshIntervalSeconds ? (
              <span
                inert={!canWriteSettings}
                className={!canWriteSettings ? "opacity-50" : undefined}
              >
                <SettingResetButton
                  label={gt({
                    context: "setting name in a reset button label",
                  })`provider health check interval`}
                  onClick={() =>
                    updateSettings(
                      backgroundActivityOverrideSettings(
                        settings.backgroundActivity,
                        resolvedBackgroundActivity,
                        { providerHealthRefreshInterval: undefined },
                      ),
                    )
                  }
                />
              </span>
            ) : null
          }
          control={
            <div
              inert={!canWriteSettings}
              aria-disabled={!canWriteSettings || undefined}
              className={cn(
                "flex shrink-0 items-center gap-2",
                !canWriteSettings && "opacity-50 select-none",
              )}
            >
              <IntervalSecondsField
                label={gt({
                  context: "setting name in a number field label",
                })`provider health check interval`}
                value={providerHealthRefreshIntervalSeconds}
                min={0}
                step={PROVIDER_HEALTH_INTERVAL_STEP_SECONDS}
                onCommit={(seconds, options) =>
                  updateSettings(
                    backgroundActivityOverrideSettings(
                      settings.backgroundActivity,
                      resolvedBackgroundActivity,
                      { providerHealthRefreshInterval: Duration.seconds(seconds) },
                    ),
                    options,
                  )
                }
              />
              <span className="text-xs text-muted-foreground">
                {gt`${plural(
                  { count: providerHealthRefreshIntervalSeconds },
                  { one: "second", other: "seconds" },
                )}`}
              </span>
            </div>
          }
        />
      </SettingsSection>

      {isAddInstanceDialogOpen && !readOnly ? (
        <AddProviderInstanceDialog
          open
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          onOpenChange={setIsAddInstanceDialogOpen}
          onCreated={setSelectedInstanceId}
        />
      ) : null}
    </>
  );
}

interface ProviderInstanceRowActions {
  readonly acceptUrlAuthentication: (
    instanceId: ProviderInstanceId,
    action: AcpRegistryUrlAuthAction,
  ) => void;
  readonly runProviderUpdate: (
    candidate: Pick<ServerProvider, "driver" | "instanceId">,
    targetVersion?: string,
  ) => Promise<void>;
  readonly updateInstance: (
    instanceId: ProviderInstanceId,
    previous: ProviderInstanceConfig,
    next: ProviderInstanceConfig,
  ) => Promise<boolean>;
  readonly removeInstance: (row: ProviderInstanceRowModel) => Promise<void>;
  readonly writeProjectOverride: (
    instanceId: ProviderInstanceId,
    next: boolean | undefined,
  ) => void;
  readonly updateModelPreferences: ReturnType<typeof useUpdateEnvironmentModelPreferences>;
  readonly toggleModelFavorite: ReturnType<typeof useToggleEnvironmentModelFavorite>;
  readonly selectInstance: (instanceId: ProviderInstanceId) => void;
}

const NO_MODELS: ReadonlyArray<string> = [];

/**
 * The boundary that lets the list skip work: the parent rebuilds every row
 * element when settings change, so this cheap component re-renders, but each
 * prop is a primitive, a settings value shared across pushes, or a stable
 * action, and its cached card element is returned unchanged.
 */
function ProviderInstanceRow({
  environmentId,
  environmentLabel,
  instanceId,
  driver,
  explicitInstance,
  isDefault,
  mode,
  selected,
  readOnly: readOnlyByAccess,
  canWriteSettings,
  liveProvider,
  isUpdateDispatching,
  showProjectOverride,
  projectOverridden,
  projectOverrideMixed,
  projectOverrideEffectiveEnabled,
  projectOverrideDenied,
  projectOverrideDisabled,
  modelPreferences,
  favorites,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly explicitInstance: ProviderInstanceConfig | undefined;
  readonly isDefault: boolean;
  readonly mode: "list" | "editor";
  readonly selected: boolean;
  readonly readOnly: boolean;
  readonly canWriteSettings: boolean;
  readonly liveProvider: ServerProvider | undefined;
  readonly isUpdateDispatching: boolean;
  readonly showProjectOverride: boolean;
  readonly projectOverridden: boolean;
  readonly projectOverrideMixed: boolean;
  readonly projectOverrideEffectiveEnabled: boolean;
  readonly projectOverrideDenied: boolean;
  readonly projectOverrideDisabled: boolean;
  readonly modelPreferences:
    | { readonly hiddenModels: ReadonlyArray<string>; readonly modelOrder: ReadonlyArray<string> }
    | undefined;
  readonly favorites: UnifiedSettings["favorites"];
  readonly actions: ProviderInstanceRowActions;
}) {
  const gt = useGT();
  const messages = useMessages();
  // A policy can lock a whole instance; it then reads like one this connection cannot change.
  const managedReason = managedSettingDenial(
    [useManagedPolicy(environmentId)],
    [`providerInstances.${instanceId}`],
    messages,
  );
  const readOnly = readOnlyByAccess || managedReason !== undefined;
  const allProjects = useProjects();
  const secretSources = useSecretSources(environmentId);
  const acpProjects =
    mode === "editor" && liveProvider?.driver === "acpRegistry"
      ? allProjects.filter((project) => project.environmentId === environmentId)
      : undefined;
  const instance = explicitInstance ?? { driver };
  const row = { instanceId, driver, explicitInstance, isDefault };
  const driverOption = providerClients.get(driver);
  const hiddenModels = modelPreferences?.hiddenModels ?? NO_MODELS;
  const modelOrder = modelPreferences?.modelOrder ?? NO_MODELS;
  const favoriteModels = Arr.filterMap(favorites, (favorite) =>
    favorite.provider === instanceId ? Result.succeed(favorite.model) : Result.failVoid,
  );
  const resetLabel = driverOption?.label ?? String(driver);
  const projectOverride = showProjectOverride
    ? {
        overridden: projectOverridden,
        mixed: projectOverrideMixed,
        effectiveEnabled: projectOverrideEffectiveEnabled,
        disabled: projectOverrideDisabled || managedReason !== undefined,
        denial: projectOverrideDenied
          ? gt`This environment does not support this setting. Update Supaterm on it.`
          : undefined,
        onChange: (next: boolean) => actions.writeProjectOverride(instanceId, next),
        onReset: () => actions.writeProjectOverride(instanceId, undefined),
      }
    : undefined;
  const codexSetupMode = driver === "codex" ? readCodexSetupMode(instance.config) : null;
  return (
    <ProviderInstanceCard
      environmentId={environmentId}
      secretSources={secretSources}
      acpProjects={acpProjects}
      projectOverride={projectOverride}
      onAcceptUrlAuth={
        readOnly ? undefined : (action) => actions.acceptUrlAuthentication(instanceId, action)
      }
      instanceId={instanceId}
      instance={instance}
      driverOption={driverOption}
      liveProvider={liveProvider}
      mode={mode}
      selected={selected}
      onSelect={mode === "list" ? () => actions.selectInstance(instanceId) : undefined}
      readOnly={readOnly}
      managedReason={managedReason}
      runtime={
        mode === "editor" && codexSetupMode === "managed" ? (
          <CodexManagedRuntimeFields
            environmentId={environmentId}
            instanceId={instanceId}
            provider={liveProvider}
          />
        ) : undefined
      }
      canWriteSettings={canWriteSettings}
      setup={
        mode === "editor" && driver === "antigravity" ? (
          <ProviderSetupSection
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={instanceId}
            provider={liveProvider}
            binaryPath={configuredBinaryPath(instance.config)}
            authMethod={readAntigravityAuthMethod(instance.config)}
            enabled={resolveProviderInstanceEnabled(instance)}
            readOnly={readOnly}
            onEnable={() =>
              actions.updateInstance(instanceId, instance, withProviderEnabled(instance, true))
            }
            displayName={driverOption?.label ?? "Antigravity"}
            managedRuntime
          />
        ) : mode === "editor" && codexSetupMode === "managed" ? (
          <CodexSetupSection
            environmentId={environmentId}
            instanceId={instanceId}
            provider={liveProvider}
            mode={codexSetupMode}
            enabled={resolveProviderInstanceEnabled(instance)}
            readOnly={readOnly}
            onModeChange={(setupMode) =>
              actions.updateInstance(instanceId, instance, withCodexSetupMode(instance, setupMode))
            }
          />
        ) : mode === "editor" && !readOnly && liveProvider?.setup?.canInstall ? (
          // The server offers install only for the default command, so no binary path is custom here.
          <ProviderSetupSection
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={instanceId}
            provider={liveProvider}
            enabled={resolveProviderInstanceEnabled(instance)}
            readOnly={readOnly}
            onEnable={() =>
              actions.updateInstance(instanceId, instance, withProviderEnabled(instance, true))
            }
            displayName={driverOption?.label ?? liveProvider.displayName ?? String(driver)}
          />
        ) : mode === "editor" &&
          !readOnly &&
          liveProvider &&
          canManageProviderAccount(liveProvider) ? (
          <ProviderAuthenticationSection
            key={`${environmentId}:${instanceId}`}
            environmentId={environmentId}
            environmentLabel={environmentLabel}
            instanceId={instanceId}
            provider={liveProvider}
            readOnly={readOnly}
          />
        ) : mode === "editor" &&
          !readOnly &&
          driver === "cursor" &&
          liveProvider?.setup?.canAuthenticate === false ? (
          <SettingsRow
            title={gt`Cursor account`}
            description={gt`Using CURSOR_API_KEY. Remove it from this provider's environment to use browser sign-in.`}
          />
        ) : null
      }
      onUpdate={(next) => actions.updateInstance(instanceId, instance, next)}
      onDelete={mode === "editor" && !isDefault ? () => actions.removeInstance(row) : undefined}
      headerAction={
        mode === "editor" && isDefault && explicitInstance !== undefined ? (
          <SettingResetButton
            label={gt({
              context: "setting name in a reset button label",
            })`${{ provider: resetLabel }} provider settings`}
            confirmTooltip={
              resolveProviderInstanceEnabled(instance) &&
              !resolveProviderInstanceEnabled({ driver })
                ? gt`Click again to reset ${{ provider: resetLabel }} to its defaults. Its variables and custom models are cleared, and it will be turned off.`
                : gt`Click again to reset ${{ provider: resetLabel }} to its defaults. Its variables and custom models are cleared.`
            }
            onClick={() => actions.removeInstance(row)}
          />
        ) : null
      }
      hiddenModels={hiddenModels}
      favoriteModels={favoriteModels}
      modelOrder={modelOrder}
      onHiddenModelsChange={(next, affectedModels) => {
        const hidden = new Set(next);
        void actions.updateModelPreferences({
          setModelsHidden: affectedModels.map((model) => ({
            provider: instanceId,
            model,
            hidden: hidden.has(model),
          })),
        });
      }}
      onToggleFavorite={(model) => {
        void actions.toggleModelFavorite(instanceId, model);
      }}
      onFavoriteModelsChange={(next) => {
        void actions.updateModelPreferences({
          setModelFavorites: modelListChanges(favoriteModels, next).map(({ model, selected }) => ({
            provider: instanceId,
            model,
            favorite: selected,
          })),
        });
      }}
      onModelOrderChange={(nextOrder) => {
        void actions.updateModelPreferences({
          setProviderModelOrder: { provider: instanceId, modelOrder: nextOrder },
        });
      }}
      onRunUpdate={
        readOnly || liveProvider === undefined
          ? undefined
          : (targetVersion) => {
              if (!isUpdateDispatching && !isProviderUpdateActive(liveProvider)) {
                void actions.runProviderUpdate(liveProvider, targetVersion);
              }
            }
      }
      isUpdateDispatching={isUpdateDispatching}
    />
  );
}
