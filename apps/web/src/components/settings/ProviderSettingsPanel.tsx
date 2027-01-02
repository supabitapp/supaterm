import { useNavigate, useRouter } from "@tanstack/react-router";
import { applyServerSettingsPatch } from "@supaterm/shared/serverSettings";
import { ensureLocalApi } from "../../localApi";
import {
  providerInstanceRemovalKind,
  providerInstanceRemovalPrompt,
} from "@supaterm/client-runtime/provider-instance-settings";
import { settlePromise } from "@supaterm/client-runtime/state/runtime";
import { getMessages } from "gt-react";
import { type ProviderOperateAccess } from "@supaterm/client-runtime/provider-instance-settings";
import { type ServerSettings, type ServerSettingsPatch } from "@supaterm/contracts/settings";
import {
  settleModelWrite,
  outstandingModelWrites,
  type ModelPreferenceWrite,
} from "@supaterm/client-runtime/provider-models";
import { InfoIcon } from "@supaterm/icons";
import { trackProviderInstance } from "@supaterm/client-runtime/provider-instance-saves";
import { observeProviderInstance } from "@supaterm/client-runtime/provider-instance-saves";
import { startProviderInstanceSave } from "@supaterm/client-runtime/provider-instance-saves";
import { rebaseProviderInstance } from "@supaterm/client-runtime/provider-instance-saves";
import { finishProviderInstanceSave } from "@supaterm/client-runtime/provider-instance-saves";
import { type ComponentProps } from "react";
import { providerAccountStatus } from "@supaterm/client-runtime/provider-sign-in";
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
import { useEnvironmentScope, readEnvironmentScope } from "../../state/session";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage, thrownErrorMessage } from "@supaterm/client-runtime/errors";
import {
  buildProviderInstanceOverridePatch,
  canManageProviderAccount,
  canWriteProviderOverride,
  classifyProviderEnvironmentAccess,
  deriveProviderInstanceRows,
  isProviderInstanceOn,
  planProviderInstanceUpdate,
  type ProviderEnvironmentAccess,
  providerEnvironmentUnavailableText,
  providerInstanceFailureText,
  providerInstanceName,
  type ProviderInstanceSave,
  type ProviderInstanceRow as ProviderInstanceRowModel,
  readCodexSetupMode,
  removedInstanceManagedAgent,
  resolveProviderInstanceEnablement,
  resolveRemoteOperateAccess,
  settleProviderInstanceSave,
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
import { ProviderUpdatesAction, UncheckedProvidersNote } from "../ProviderUpdatesAction";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { AddProviderInstanceDialog } from "./AddProviderInstanceDialog";
import { ExpandableText } from "./ExpandableText";
import { IntervalSecondsField } from "./IntervalSecondsField";
import { ProviderMcpNotices } from "./McpServerNotices";
import { ProviderInstanceDetail } from "./ProviderInstanceDetail";
import { ProviderInstanceRow } from "./ProviderInstanceRow";
import { useSecretSources } from "./SecretSourceInput";
import { UsageProviderSettings } from "./UsageProviderSettings";
import { useManagedPolicy } from "~/state/managedPolicy";
import { managedSettingDenial } from "@supaterm/client-runtime/managed-policy";
import { ProviderSetupSection, useProviderProgramActions } from "./ProviderSetupSection";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { useCodexCliSwitch } from "./CodexCliSwitch";
import { CodexSetupSection, CodexManagedRuntimeFields } from "./CodexSetupSection";
import { providerClients } from "./providerDriverMeta";
import { useSearchableSetting, useSettingsSubsection } from "./settingsSearch";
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
const NO_FAVORITES: UnifiedSettings["favorites"] = [];

async function confirmProviderInstanceRemoval(row: ProviderInstanceRowModel): Promise<boolean> {
  const { question, consequence } = providerInstanceRemovalPrompt(row, await getMessages());
  const confirmed = await settlePromise(() =>
    ensureLocalApi().dialogs.confirm(`${question}\n${consequence}`, { variant: "destructive" }),
  );
  return confirmed._tag === "Success" && confirmed.value;
}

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
function ProviderLastChecked({
  environmentId,
  isRefreshing,
}: {
  readonly environmentId: EnvironmentId;
  readonly isRefreshing: boolean;
}) {
  const gt = useGT();
  const lastCheckedAt = useAtomValue(providerLastCheckedAtAtom(environmentId));
  const lastCheckedRelative = useRelativeTimeState(lastCheckedAt);

  if (!isRefreshing && lastCheckedRelative.status !== "relative") return null;

  return (
    <span aria-live="polite" className="hidden truncate text-xs text-muted-foreground sm:inline">
      {isRefreshing || lastCheckedRelative.status !== "relative" ? (
        <T>Checking…</T>
      ) : lastCheckedRelative.suffix ? (
        <T context="the time is an elapsed time such as 5m">
          Checked{" "}
          <span className="tabular-nums">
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
  readonly instanceId?: ProviderInstanceId | undefined;
  readonly projectIds: readonly ProjectId[];
}

export function ProviderSettingsPanel(target: ProviderSettingsTarget) {
  return (
    <SettingsPageContainer width="readable" className="@container/providers">
      <ProviderSettingsPanelContent key={target.environmentId} {...target} />
    </SettingsPageContainer>
  );
}

function ProviderSettingsPanelContent(target: ProviderSettingsTarget) {
  const gt = useGT();
  const navigate = useNavigate({ from: "/settings/providers" });
  const router = useRouter();
  const openInstance = (next: ProviderInstanceId | null) => {
    // A save can finish after the user left for another page.
    if (router.state.location.pathname !== "/settings/providers") return;
    void navigate({
      search: (previous) => ({ ...previous, instanceId: next ?? undefined }),
      replace: true,
      resetScroll: false,
    });
  };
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
      openInstanceId={target.instanceId}
      onOpenInstance={openInstance}
      projectIds={target.projectIds}
    />
  );
}

function RemoteSessionGatedProviderSettings({
  environment,
  openInstanceId,
  onOpenInstance,
  projectIds,
}: {
  readonly environment: EnvironmentPresentation;
  readonly openInstanceId?: ProviderInstanceId | undefined;
  readonly onOpenInstance: (instanceId: ProviderInstanceId | null) => void;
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
      openInstanceId={openInstanceId}
      onOpenInstance={onOpenInstance}
      projectIds={projectIds}
    />
  );
}

function AccessGatedProviderSettings({
  environment,
  operateAccess,
  openInstanceId,
  onOpenInstance,
  projectIds,
}: {
  readonly environment: EnvironmentPresentation;
  readonly operateAccess: ProviderOperateAccess;
  readonly openInstanceId?: ProviderInstanceId | undefined;
  readonly onOpenInstance: (instanceId: ProviderInstanceId | null) => void;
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
        openInstanceId={openInstanceId}
        onOpenInstance={onOpenInstance}
        projectIds={projectIds}
      />
    </>
  );
}

const NO_PROJECT_IDS: readonly ProjectId[] = [];

export function EnvironmentProviderSettings({
  environmentId,
  environmentLabel,
  readOnly = false,
  openInstanceId,
  onOpenInstance,
  projectIds = NO_PROJECT_IDS,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly openInstanceId?: ProviderInstanceId | undefined;
  readonly onOpenInstance: (instanceId: ProviderInstanceId | null) => void;
  readonly projectIds?: readonly ProjectId[];
  readonly readOnly?: boolean;
}) {
  const m = useMessages();
  const subsection = useSettingsSubsection();
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const settings = useEnvironmentSettings(environmentId);
  const managedPolicy = useManagedPolicy(environmentId);
  const idleCompactionDenial = managedSettingDenial(
    [managedPolicy],
    ["idleCompaction"],
    useMessages(),
  );
  const idleCompactionLabels = {
    onReturn: gt`When you return`,
    beforeCacheExpires: gt`Before the cache expires (beta)`,
    off: gt`Never`,
  };
  const canAddProvider =
    !readOnly && managedPolicy?.limits?.providers?.allowedDrivers?.length !== 0;
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const session = useEnvironmentSessionState(environmentId);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRefreshProviders = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const saveModelPreferences = useUpdateEnvironmentModelPreferences(environmentId);
  const [storedModelWrites, setModelWrites] = useState<ReadonlyArray<ModelPreferenceWrite>>([]);
  const modelWrites = outstandingModelWrites(storedModelWrites, settings);
  if (modelWrites !== storedModelWrites) setModelWrites(modelWrites);
  // Shows a change at once and takes it back if it fails, so quick changes build on each other.
  const modelSettings: Pick<ServerSettings, "favorites" | "providerModelPreferences"> =
    modelWrites.reduce<ServerSettings>(
      (applied, { patch }) => applyServerSettingsPatch(applied, patch),
      settings,
    );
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
  const [updatingProviderInstanceIds, setUpdatingProviderInstanceIds] = useState<
    ReadonlySet<ProviderInstanceId>
  >(() => new Set());
  const createdInstanceId = useRef<ProviderInstanceId | null>(null);
  const readOpenInstance = useStableCallback(() => openInstanceId);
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
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not refresh providers`,
          description:
            error instanceof Error
              ? (errorDisplayMessage(error, m) ?? error.message)
              : gt`The environment did not answer.`,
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

  const rows = deriveProviderInstanceRows(settings, serverProviders, openInstanceId);
  // A provider that was asked for but is gone is not swapped for another account.
  const openRow = rows.find(
    (row) => openInstanceId === undefined || row.instanceId === openInstanceId,
  );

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
      if (!save.saved && save.error !== null) {
        toastManager.add({
          type: "error",
          title: gt`Could not save provider settings`,
          description: save.error,
        });
      }
      return save;
    },
  );

  const removeInstance = useStableCallback(async (row: ProviderInstanceRowModel) => {
    const { instanceId } = row;
    const kind = providerInstanceRemovalKind(row);
    if (!(await confirmProviderInstanceRemoval(row))) return;
    const result = await persistProviderInstance({ operation: "remove", instanceId });
    if (result._tag === "Failure") {
      const error = providerInstanceFailureText(result, m);
      if (error === null) return;
      toastManager.add({
        type: "error",
        title: kind === "reset" ? gt`Could not reset provider` : gt`Could not remove provider`,
        description: error,
      });
      return;
    }
    const name = providerInstanceName(row.explicitInstance ?? { driver: row.driver });
    toastManager.add({
      type: "success",
      title:
        kind === "reset"
          ? gt`${{ provider: name }} reset to its defaults`
          : gt`Removed ${{ provider: name }}`,
    });
    // The confirm and the save may outlast the page they were started from.
    if (kind === "remove" && readOpenInstance() === instanceId) onOpenInstance(null);
    const agentId =
      row.explicitInstance === undefined ? null : removedInstanceManagedAgent(row.explicitInstance);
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
        title: gt`Provider removed, but its installed files remain`,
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

  const openAddDialog = () => {
    createdInstanceId.current = null;
    setIsAddInstanceDialogOpen(true);
  };
  const readSettings = useStableCallback(() => settings);
  const updateModelPreferences = useStableCallback(async (patch: ServerSettingsPatch) => {
    setModelWrites((current) => [...current, { patch, saved: null }]);
    const result = await saveModelPreferences(patch);
    const saved = result?._tag === "Success";
    const latest = readSettings();
    setModelWrites((current) => settleModelWrite(current, patch, saved ? latest : null));
    return saved;
  });
  const actions: ProviderInstanceRowActions = {
    acceptUrlAuthentication,
    runProviderUpdate,
    updateInstance,
    removeInstance,
    writeProjectOverride,
    updateModelPreferences,
  };
  // resolveModelPreferences falls back to a fresh `[]`; keep it stable for the rows.
  const favorites = modelSettings.favorites?.length ? modelSettings.favorites : NO_FAVORITES;

  const providerEntries = providerInstanceEntriesFor(serverProviders, settings, null);
  const enablementOf = (row: ProviderInstanceRowModel) =>
    resolveProviderInstanceEnablement(
      settings,
      row,
      projectIds.length > 0 ? projectIds : null,
      supportsProjectProviderOverrides,
      serverProviders.find((candidate) => candidate.instanceId === row.instanceId),
    );

  const renderRow = (row: ProviderInstanceRowModel) => {
    const enablement = enablementOf(row);
    return (
      <ProviderInstanceRow
        key={row.instanceId}
        instance={row.explicitInstance ?? { driver: row.driver }}
        provider={serverProviders.find((candidate) => candidate.instanceId === row.instanceId)}
        badgeText={providerEntries.find((entry) => entry.instanceId === row.instanceId)?.initials}
        projectOverride={
          enablement.projectScoped
            ? { effectiveEnabled: enablement.enabled, mixed: enablement.mixed }
            : undefined
        }
        isUpdateDispatching={updatingProviderInstanceIds.has(row.instanceId)}
        selected={row.instanceId === openRow?.instanceId}
        onSelect={() => onOpenInstance(row.instanceId)}
      />
    );
  };

  const renderOpenProvider = (row: ProviderInstanceRowModel) => {
    const enablement = enablementOf(row);
    return (
      <ProviderInstanceEntry
        key={row.instanceId}
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        instanceId={row.instanceId}
        driver={row.driver}
        explicitInstance={row.explicitInstance}
        isDefault={row.isDefault}
        readOnly={readOnly}
        canWriteSettings={canWriteSettings}
        liveProvider={serverProviders.find((candidate) => candidate.instanceId === row.instanceId)}
        badgeText={providerEntries.find((entry) => entry.instanceId === row.instanceId)?.initials}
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
        modelPreferences={modelSettings.providerModelPreferences?.[row.instanceId]}
        favorites={favorites}
        actions={actions}
      />
    );
  };

  const readOnlyNotice = readOnly ? (
    <Alert variant="info" role="note">
      <InfoIcon />
      <AlertTitle>
        <T>Limited permissions</T>
      </AlertTitle>
      <AlertDescription>
        {gt`This session can view ${{ environment: environmentLabel }}'s providers but can't change their settings.`}
      </AlertDescription>
    </Alert>
  ) : null;

  return (
    <>
      {readOnlyNotice}
      <SettingsSection
        {...searchableSetting("providers")}
        variant="plain"
        description={<UncheckedProvidersNote />}
        headerAction={
          <div className="flex min-w-0 items-center gap-2">
            <ProviderLastChecked
              environmentId={environmentId}
              isRefreshing={isRefreshingProviders}
            />
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  disabled={isRefreshingProviders || !canRefreshProviders}
                  aria-busy={isRefreshingProviders}
                  onClick={refreshProviders}
                  aria-label={gt`Refresh provider status`}
                >
                  <RefreshIcon refreshing={isRefreshingProviders} />
                </Button>
              }
              label={gt`Refresh provider status`}
            />
            <ProviderUpdatesAction />
            {canAddProvider ? (
              <Button size="xs" variant="outline" onClick={openAddDialog}>
                <PlusIcon />
                <T>Add provider</T>
              </Button>
            ) : null}
          </div>
        }
      >
        <SettingsGroup
          divided={false}
          className="overflow-hidden in-data-settings-page-scroll:border-border/70 @min-[44rem]/providers:grid @min-[44rem]/providers:h-[min(48rem,calc(100dvh-16.5rem))] @min-[48rem]/providers:min-h-[28rem] @min-[48rem]/providers:grid-cols-[15rem_minmax(0,1fr)]"
        >
          {rows.length > 0 ? (
            <div className="min-h-0 border-b border-border/60 @min-[48rem]/providers:border-r @min-[48rem]/providers:border-b-0">
              <ScrollArea
                scrollFade
                chainVerticalScroll
                hideScrollbars
                persistentHorizontalScrollbar
                radius="none"
              >
                <nav
                  aria-label={gt`Providers`}
                  className="flex w-max gap-0.5 p-1.5 @min-[48rem]/providers:w-full @min-[48rem]/providers:contain-inline-size @min-[48rem]/providers:flex-col"
                >
                  {rows.map(renderRow)}
                </nav>
              </ScrollArea>
            </div>
          ) : null}
          <div data-provider-detail className="min-w-0 @min-[48rem]/providers:min-h-0">
            {openRow ? (
              <ScrollArea
                key={openRow.instanceId}
                scrollFade
                chainVerticalScroll
                className="@min-[48rem]/providers:h-full"
              >
                {renderOpenProvider(openRow)}
              </ScrollArea>
            ) : (
              <p className="px-3 py-6 text-sm text-muted-foreground sm:px-4">
                {rows.length > 0 ? (
                  gt`This provider is no longer available on this device.`
                ) : (
                  <T>No providers yet. Add one to start working with an agent.</T>
                )}
              </p>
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

      <SettingsSection {...subsection("providers-advanced")}>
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
          onOpenChange={(open) => {
            setIsAddInstanceDialogOpen(open);
            if (!open && createdInstanceId.current) onOpenInstance(createdInstanceId.current);
          }}
          // Opened once the dialog closes, since it may still be signing the new account in.
          onCreated={(instanceId) => {
            createdInstanceId.current = instanceId;
          }}
          signInAfterAdding={false}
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
  ) => Promise<ProviderInstanceSave>;
  readonly removeInstance: (row: ProviderInstanceRowModel) => Promise<void>;
  readonly writeProjectOverride: (
    instanceId: ProviderInstanceId,
    next: boolean | undefined,
  ) => void;
  readonly updateModelPreferences: (patch: ServerSettingsPatch) => Promise<boolean>;
}

const NO_MODELS: ReadonlyArray<string> = [];

/**
 * The boundary that lets the list skip work: the parent rebuilds every row
 * element when settings change, so this cheap component re-renders, but each
 * prop is a primitive, a settings value shared across pushes, or a stable
 * action, and its cached card element is returned unchanged.
 */
function ProviderInstanceEntry({
  environmentId,
  environmentLabel,
  instanceId,
  driver,
  explicitInstance,
  isDefault,
  readOnly: readOnlyByAccess,
  canWriteSettings,
  liveProvider,
  badgeText,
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
  readonly readOnly: boolean;
  readonly canWriteSettings: boolean;
  readonly liveProvider: ServerProvider | undefined;
  readonly badgeText: string | undefined;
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
  const m = useMessages();
  const allProjects = useProjects();
  const secretSources = useSecretSources(environmentId);
  const acpProjects =
    liveProvider?.driver === "acpRegistry"
      ? allProjects.filter((project) => project.environmentId === environmentId)
      : undefined;
  const [storedSaves, setSaves] = useState(() => trackProviderInstance(explicitInstance));
  const saves = observeProviderInstance(storedSaves, explicitInstance);
  if (saves !== storedSaves) setSaves(saves);
  const instance = (saves.reply ? saves.reply.instance : explicitInstance) ?? { driver };
  const driverOption = providerClients.get(driver);
  const row = { instanceId, driver, explicitInstance, isDefault };
  const removalKind = providerInstanceRemovalKind(row);
  const hiddenModels = modelPreferences?.hiddenModels ?? NO_MODELS;
  const modelOrder = modelPreferences?.modelOrder ?? NO_MODELS;
  const favoriteModels = Arr.filterMap(favorites, (favorite) =>
    favorite.provider === instanceId ? Result.succeed(favorite.model) : Result.failVoid,
  );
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
  const readInstance = useStableCallback(() => instance);
  const lastSave = useRef<Promise<ProviderInstanceConfig | undefined> | null>(null);
  // One save at a time, each on top of the one before: a save replaces the whole instance.
  const onUpdate = async (next: ProviderInstanceConfig) => {
    const previousSave = lastSave.current;
    let saved = false;
    const save = (async () => {
      const latest = (await previousSave) ?? readInstance();
      setSaves(startProviderInstanceSave);
      const result = await actions.updateInstance(
        instanceId,
        latest,
        rebaseProviderInstance(instance, next, latest),
      );
      saved = result.saved;
      const reply = result.saved ? result.instance : undefined;
      setSaves((current) =>
        finishProviderInstanceSave(current, reply ? { instance: reply } : null),
      );
      return reply;
    })();
    lastSave.current = save;
    await save;
    if (lastSave.current === save) lastSave.current = null;
    return saved;
  };
  const onRunUpdate =
    readOnly || liveProvider === undefined
      ? undefined
      : (targetVersion: string | undefined) => {
          if (!isUpdateDispatching && !isProviderUpdateActive(liveProvider)) {
            void actions.runProviderUpdate(liveProvider, targetVersion);
          }
        };

  const enabled = isProviderInstanceOn(instance, liveProvider);
  const codexSetupMode = driver === "codex" ? readCodexSetupMode(instance.config) : null;
  const codexCliSwitch = useCodexCliSwitch({
    environmentId,
    environmentLabel,
    instanceId,
    instance,
    name: providerInstanceName(instance),
    provider: liveProvider,
    readOnly,
    onUpdate,
  });
  const setupProps = {
    environmentId,
    environmentLabel,
    instanceId,
    provider: liveProvider,
    enabled,
    readOnly,
    displayName: driverOption?.label ?? liveProvider?.displayName ?? String(driver),
    ...(driver === "antigravity"
      ? { binaryPath: configuredBinaryPath(instance.config), managedRuntime: true }
      : {}),
  };
  // Managed Codex installs with its sign-in, and the others only where the server offers it.
  const programActions = useProviderProgramActions({
    ...setupProps,
    readOnly:
      readOnly ||
      codexSetupMode === "managed" ||
      (driver !== "antigravity" && liveProvider?.setup?.canInstall !== true),
  });
  const account: ComponentProps<typeof ProviderInstanceDetail>["account"] = ({
    signInKey,
    keyRow,
  }) =>
    driver === "antigravity" ? (
      <ProviderSetupSection {...setupProps} />
    ) : codexSetupMode === "managed" ? (
      <CodexSetupSection
        environmentId={environmentId}
        instanceId={instanceId}
        provider={liveProvider}
        enabled={enabled}
        readOnly={readOnly}
      />
    ) : readOnly ? (
      keyRow
    ) : liveProvider?.setup?.canInstall ? (
      // The server offers install only for the default command, so no binary path is custom here.
      <ProviderSetupSection {...setupProps} signInKey={signInKey} keyRow={keyRow} />
    ) : keyRow ? (
      keyRow
    ) : liveProvider && canManageProviderAccount(liveProvider) ? (
      <ProviderAuthenticationSection
        key={`${environmentId}:${instanceId}`}
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        instanceId={instanceId}
        provider={liveProvider}
        readOnly={readOnly}
        signInKey={signInKey}
      />
    ) : signInKey ? (
      <SettingsRow
        title={gt`Account`}
        description={
          driver === "cursor" && liveProvider?.setup?.canAuthenticate === false
            ? gt`Uses the CURSOR_API_KEY set on ${{ environment: environmentLabel }}.`
            : liveProvider && !liveProvider.enabled
              ? providerAccountStatus(liveProvider, null, { discovering: false }, m)
              : undefined
        }
        control={
          <Button size="sm" variant="outline" onClick={signInKey.onUse}>
            {signInKey.action}
          </Button>
        }
      />
    ) : null;

  return (
    <ProviderInstanceDetail
      environmentId={environmentId}
      instanceId={instanceId}
      instance={instance}
      driverOption={driverOption}
      provider={liveProvider}
      badgeText={badgeText}
      readOnly={readOnly}
      canWriteSettings={canWriteSettings}
      projectOverride={projectOverride}
      secretSources={secretSources}
      account={account}
      codexCliSwitch={codexCliSwitch}
      managedRuntime={
        codexSetupMode === "managed" ? (
          <CodexManagedRuntimeFields
            environmentId={environmentId}
            instanceId={instanceId}
            provider={liveProvider}
          />
        ) : null
      }
      acpProjects={acpProjects}
      hiddenModels={hiddenModels}
      favoriteModels={favoriteModels}
      modelOrder={modelOrder}
      isUpdateDispatching={isUpdateDispatching}
      onUpdate={onUpdate}
      onRemove={
        removalKind === null
          ? undefined
          : { kind: removalKind, run: () => void actions.removeInstance(row) }
      }
      programActions={programActions}
      onRunUpdate={onRunUpdate}
      onAcceptUrlAuth={
        readOnly ? undefined : (action) => actions.acceptUrlAuthentication(instanceId, action)
      }
      onHiddenModelsChange={(next, affectedModels) => {
        const hidden = new Set(next);
        return actions.updateModelPreferences({
          setModelsHidden: affectedModels.map((model) => ({
            provider: instanceId,
            model,
            hidden: hidden.has(model),
          })),
        });
      }}
      onToggleFavorite={(model) => {
        actions.updateModelPreferences({
          setModelFavorites: [
            { provider: instanceId, model, favorite: !favoriteModels.includes(model) },
          ],
        });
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
    />
  );
}
