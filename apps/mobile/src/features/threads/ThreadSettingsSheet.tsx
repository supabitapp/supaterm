import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@supaterm/client-runtime/model-traits";
import * as Dialog from "../../components/ui/Dialog";
import { createV5StackNavigator as createNativeStackNavigator } from "../../native/createV5StackNavigator";
import { useSheetStackOptions } from "../layout/nested-stacks";
import { ProviderInstanceId } from "@supaterm/contracts";
import { modelFavoriteChanges, resolveModelFavoriteSlug } from "@supaterm/shared/serverSettings";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  RuntimeMode,
  ServerSettings,
  ThreadId,
} from "@supaterm/contracts";
import type { LegendListRenderItemProps } from "@legendapp/list/react-native";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { useThreadListMotion } from "./use-thread-list-motion";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@supaterm/shared/model";
import {
  useNavigation,
  useRoute,
  type RouteProp,
  type StaticScreenProps,
} from "@react-navigation/native";
import { type NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Haptics from "expo-haptics";
import { AsyncResult } from "effect/reactivity";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, ScrollView, View } from "react-native";
import { READABLE_WIDTH_STYLE, ROW_MIN_HEIGHT } from "../../components/ui/listMetrics";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { AppBar } from "../../components/ui/AppBar";
import { Chip } from "../../components/ui/Chip";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { ProviderIcon } from "../../components/ProviderIcon";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { useReducedMotionPreference } from "../../lib/useReducedMotionPreference";
import {
  buildModelOptions,
  groupByProvider,
  serverConfigForCwd,
  type ModelOption,
  type ProviderGroup,
  withStoredThreadModelOptions,
} from "../../lib/modelOptions";
import { groupModelsBySubProvider } from "@supaterm/client-runtime/providerSubProviders";
import {
  applyProviderOptionSelection,
  getReasoningOptionDescriptor,
} from "../../lib/providerOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { ChatGptSharingStatus } from "./ChatGptSharingStatus";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";
import {
  useQuietThreadStructure,
  useThreadReportedModelSelection,
} from "../../state/use-thread-detail";
import { activeComposerDraftKey, useQueuedRunEdit } from "../../state/queued-run-edit";
import { selectThreadModel } from "../../state/thread-model-selection";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { providerWorkspaceSnapshotRefresh } from "../../state/provider-workspace-snapshot-refresh";
import { threadAllowsProviderSwitch } from "../../state/thread-provider-switching";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useServedNewTaskFlow } from "./new-task-flow-provider";
import { ScreenContent } from "../../components/ui/ScreenContent";
import {
  createProviderCatalogRefreshRunner,
  providerCatalogRefreshError,
} from "./provider-catalog-refresh";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import type { AppBarSearch } from "../../components/ui/AppBar";
import { ModelRow, ChoiceRow } from "./ThreadSettingsRows";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  selectableChoices,
  withManagedRuntimeModeLimits,
  withProviderRuntimeModeLimits,
  type RuntimeModeChoice,
} from "./thread-settings-options";
import {
  canCommitPendingModel,
  favoriteCatalogModels,
  modelFavoriteKey,
  pendingModelAfterPress,
  providerSectionIsCollapsed,
  visibleCatalogModels,
} from "./thread-settings-sheet-state";
import { formatProviderUpdateRequiredNotice } from "@supaterm/client-runtime/providerUpdateRequiredModels";
import { useGT, useMessages, plural, part } from "gt-react-native";
import type { MessageResolver } from "../../i18n/messages";

const PRIMARY_PROVIDER_DRIVERS: ReadonlySet<string> = new Set([
  "claudeAgent",
  "codex",
  "antigravity",
]);
/**
 * Keep measured row changes stable, but let catalog mutations use the list's
 * native bounds so a filtered catalog that underflows returns to the top.
 */
const THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION = {
  data: false,
  size: true,
} as const;
const EMPTY_MODEL_FAVORITES: ReadonlyArray<{
  readonly provider: ProviderInstanceId;
  readonly model: string;
}> = [];
const FAVORITES_SECTION_KEY = "section:favorites";

function ProviderHeader(props: {
  readonly icon?: ReactNode;
  readonly driver?: string | undefined;
  readonly iconUrl?: string | undefined;
  readonly label: string;
  /** A backend inside a provider's section, such as one of fx's: no icon. */
  readonly nested?: boolean;
  /** Why the section has no usable models, such as a signed-out backend. */
  readonly detail?: string | undefined;
  readonly collapsible: boolean;
  readonly collapsed: boolean;
  readonly modelCount: number;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const content = (
    <>
      {props.nested ? null : props.icon !== undefined ? (
        props.icon
      ) : (
        <ProviderIcon iconUrl={props.iconUrl} provider={props.driver} size={15} />
      )}
      {props.detail ? (
        <View className="min-w-0 flex-1 py-1">
          <Text className="text-sm font-supaterm-medium text-foreground-muted" numberOfLines={1}>
            {props.label}
          </Text>
          <Text className="text-xs text-foreground-muted">{props.detail}</Text>
        </View>
      ) : (
        <Text
          className="min-w-0 shrink text-sm font-supaterm-medium text-foreground-muted"
          numberOfLines={1}
        >
          {props.label}
        </Text>
      )}
      {props.collapsible ? (
        <>
          <View className="flex-1" />
          {props.collapsed ? (
            <Text className="text-2xs font-supaterm-medium text-foreground-muted">
              {props.modelCount}
            </Text>
          ) : null}
          <DisclosureChevron
            expanded={!props.collapsed}
            size={12}
            tintColorClassName="accent-icon-subtle"
          />
        </>
      ) : null}
    </>
  );

  if (props.collapsible) {
    return (
      <Pressable
        accessibilityLabel={gt`${{ provider: props.label }}, ${plural(
          { count: props.modelCount },
          {
            one: part`${{ count: props.modelCount }} model`,
            other: part`${{ count: props.modelCount }} models`,
          },
        )}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: !props.collapsed }}
        className="mx-4 mt-1 min-h-[48px] flex-row items-center gap-2 rounded-xl px-1 pt-2 active:opacity-60"
        onPress={props.onToggle}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <View
      accessibilityRole="header"
      className={cn("mx-4 min-h-9 flex-row items-center gap-2 px-1 pt-1", props.nested && "mt-1")}
    >
      {content}
    </View>
  );
}

function DisclosureRow(props: {
  readonly label: string;
  readonly value: string | undefined;
  readonly onPress: () => void;
  readonly isLast?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className={cn(
        "flex-row items-center gap-2 bg-grouped-card px-4 py-2 active:bg-subtle",
        !props.isLast && "border-b border-border-subtle",
      )}
      style={{ minHeight: ROW_MIN_HEIGHT.item }}
    >
      <Text
        className="min-w-0 shrink text-sm font-supaterm-medium text-foreground"
        numberOfLines={2}
      >
        {props.label}
      </Text>
      <View className="flex-1" />
      {props.value ? (
        <Text
          className="min-w-0 max-w-[55%] shrink text-sm text-foreground-muted"
          numberOfLines={1}
        >
          {props.value}
        </Text>
      ) : null}
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}

function SwitchRow(props: {
  readonly label: string;
  readonly value: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly isLast?: boolean;
}) {
  return (
    <View
      className={cn(
        "min-h-[48px] flex-row items-center justify-between gap-3 bg-grouped-card px-4 py-1",
        !props.isLast && "border-b border-border-subtle",
      )}
    >
      <Text className="min-w-0 flex-1 text-sm font-supaterm-medium text-foreground">
        {props.label}
      </Text>
      <ThemedSwitch
        accessibilityLabel={props.label}
        onValueChange={props.onValueChange}
        value={props.value}
      />
    </View>
  );
}

type ThreadSettingsSubmenuPage =
  | { readonly kind: "descriptor"; readonly id: string }
  | { readonly kind: "runtime" };

type ThreadSettingsSessionProps = {
  readonly page?: "models" | "reasoning";
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly cwd: string | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly lockedProviderInstanceId?: ProviderInstanceId;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly selectedModel: ModelSelection | null;
  readonly prompt: string;
  readonly onPromptChange: (prompt: string) => void;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly onClose: () => void;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
  readonly onUpdateOptionSelections: (selections: ReadonlyArray<ProviderOptionSelection>) => void;
  readonly runtimeMode: RuntimeMode;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
};

/** The composer draft the sheet edits: the thread's own, or a queued message being edited. */
export type ExistingThreadSettingsRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
};

type ThreadSettingsSessionValue = {
  readonly environmentId: EnvironmentId | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesLoaded: boolean;
  readonly toggleFavorite: (option: ModelOption) => void;
  readonly toggleHidden: (option: ModelOption) => void;
  readonly pendingHiddenKeys: ReadonlySet<string>;
  readonly manageHidden: boolean;
  readonly setManageHidden: (value: boolean) => void;
  readonly canManageHidden: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly runtimeModeChoices: ReadonlyArray<RuntimeModeChoice>;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
  readonly displayedDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly promptTraits: ReturnType<typeof getPromptControlledTraits>;
  readonly displayedModelSelection: ModelSelection | null;
  readonly reportedModelSelection: ModelSelection | null;
  readonly providerExpansionOverrides: ReadonlySet<string>;
  readonly hasLegacyModels: boolean;
  readonly favoritesOnly: boolean;
  readonly providerFilter: string | null;
  readonly searchQuery: string;
  readonly showLegacy: boolean;
  readonly applyOptionChange: (id: string, value: string | boolean) => void;
  readonly isApplied: (option: ModelOption) => boolean;
  readonly pressModel: (option: ModelOption) => void;
  readonly setFavoritesOnly: (favoritesOnly: boolean) => void;
  readonly setProviderFilter: (providerKey: string | null) => void;
  readonly setSearchQuery: (query: string) => void;
  readonly setShowLegacy: (showLegacy: boolean) => void;
  readonly toggleProvider: (providerKey: string) => void;
  /** The provider whose catalog for this folder the picker keeps fresh. */
  readonly workspaceScan: { readonly instanceId: ProviderInstanceId; readonly cwd: string } | null;
};

const ThreadSettingsSessionContext = createContext<ThreadSettingsSessionValue | null>(null);

function ThreadSettingsSessionProvider(
  props: ThreadSettingsSessionProps & { readonly children: ReactNode },
) {
  const gt = useGT();
  const messages = useMessages();
  const registry = use(RegistryContext);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const config = props.environmentId ? configs.get(props.environmentId) : undefined;
  const settings = config?.settings;
  const [manageHidden, setManageHidden] = useState(false);
  const pendingHidden = useRef(new Set<string>());
  const pendingFavorites = useRef(
    new Map<string, { favorite: boolean; settings: ServerSettings; pending: boolean }>(),
  );
  const [pendingHiddenKeys, setPendingHiddenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const isApplied = (option: ModelOption) =>
    option.selection.instanceId === props.selectedModel?.instanceId &&
    option.selection.model === props.selectedModel.model;
  const providerGroups = (() => {
    const environmentConfig = props.environmentId ? configs.get(props.environmentId) : undefined;
    const needsHiddenSelection =
      props.selectedModel !== null &&
      !props.providerGroups.some((group) => group.models.some(isApplied));
    if (!environmentConfig || (!manageHidden && !needsHiddenSelection)) {
      return props.providerGroups;
    }
    const options = buildModelOptions(
      serverConfigForCwd(environmentConfig, props.cwd),
      props.selectedModel,
      props.lockedProviderInstanceId,
      props.projectId,
      true,
    );
    return groupByProvider(
      manageHidden ? options : options.filter((model) => !model.isHidden || isApplied(model)),
    );
  })();
  const favoritesLoaded = settings !== undefined;
  const modelFavorites = settings?.favorites ?? EMPTY_MODEL_FAVORITES;
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, "model favorites update");
  // A favorite saved under an alias sits on its catalog row, in the catalog the rows come from.
  const catalogProviders = serverConfigForCwd(config, props.cwd)?.providers ?? [];
  const favoriteKeys = new Set(
    modelFavorites.map((favorite) =>
      modelFavoriteKey(favorite.provider, resolveModelFavoriteSlug(catalogProviders, favorite)),
    ),
  );
  const toggleFavorite = async (option: ModelOption) => {
    const environmentId = props.environmentId;
    if (!favoritesLoaded || !environmentId) return;
    const currentConfig = registry.get(environmentServerConfigsAtom).get(environmentId);
    const currentSettings = currentConfig?.settings;
    if (!currentSettings) return;
    const providers = serverConfigForCwd(currentConfig, props.cwd)?.providers ?? [];
    const row = { provider: option.selection.instanceId, model: option.slug };
    const favorites = currentSettings.favorites;
    const key = JSON.stringify([environmentId, option.selection.instanceId, option.slug]);
    const previous = pendingFavorites.current.get(key);
    const previousFavorite =
      previous && (previous.pending || previous.settings.favorites === currentSettings.favorites)
        ? previous.favorite
        : favorites.some(
            (favorite) =>
              favorite.provider === row.provider &&
              resolveModelFavoriteSlug(providers, favorite) === row.model,
          );
    const pending = { favorite: !previousFavorite, settings: currentSettings, pending: true };
    pendingFavorites.current.set(key, pending);
    void Haptics.selectionAsync();
    const result = await saveSettings({
      environmentId: environmentId,
      input: {
        patch: {
          setModelFavorites: modelFavoriteChanges(providers, favorites, row, pending.favorite),
        },
      },
    });
    if (
      AsyncResult.isSuccess(result) &&
      registry.get(environmentServerConfigsAtom).get(environmentId)?.settings.favorites ===
        currentSettings.favorites
    ) {
      pending.pending = false;
    }
    if (pending.pending && pendingFavorites.current.get(key) === pending) {
      if (
        previous &&
        !previous.pending &&
        registry.get(environmentServerConfigsAtom).get(environmentId)?.settings.favorites ===
          previous.settings.favorites
      ) {
        pendingFavorites.current.set(key, previous);
      } else {
        pendingFavorites.current.delete(key);
      }
    }
  };
  const toggleHidden = (option: ModelOption) => {
    if (
      !settings ||
      !props.environmentId ||
      !option.canHide ||
      pendingHidden.current.has(option.key)
    )
      return;
    pendingHidden.current.add(option.key);
    setPendingHiddenKeys(new Set(pendingHidden.current));
    void Haptics.selectionAsync();
    void saveSettings({
      environmentId: props.environmentId,
      input: {
        patch: {
          setModelsHidden: [
            {
              provider: option.selection.instanceId,
              model: option.slug,
              hidden: !option.isHidden,
            },
          ],
        },
      },
    }).then(() => {
      pendingHidden.current.delete(option.key);
      setPendingHiddenKeys(new Set(pendingHidden.current));
    });
  };
  const [showLegacyToggle, setShowLegacyToggle] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [providerFilter, setProviderFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [providerExpansionOverrides, setProviderExpansionOverrides] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const appliedModel =
    providerGroups.flatMap((group) => group.models).find((option) => isApplied(option)) ?? null;
  const displayedDescriptors = resolveProviderOptionDescriptors({
    capabilities: appliedModel?.capabilities,
    selections: props.selectedModel?.options,
  });
  const promptTraits = getPromptControlledTraits(displayedDescriptors, props.prompt);
  // The sheet mounts when it opens, which asks again once the last answer is a few seconds old.
  const runtimeModeLimitsFor = (model: ModelOption | null) =>
    props.page !== "reasoning" && props.environmentId && props.cwd && model
      ? serverEnvironment.providerRuntimeModeLimits({
          environmentId: props.environmentId,
          input: { instanceId: model.selection.instanceId, cwd: props.cwd },
        })
      : null;
  const appliedRuntimeModeLimits = useEnvironmentQuery(runtimeModeLimitsFor(appliedModel)).data
    ?.limits;
  const runtimeModeChoices = withProviderRuntimeModeLimits(
    withManagedRuntimeModeLimits(
      runtimeModeChoicesForSupportedModes(appliedModel?.supportedRuntimeModes),
      [config?.managedPolicy],
      messages,
    ),
    appliedRuntimeModeLimits,
    messages,
  );
  const compatibleRuntimeMode = compatibleRuntimeModeForChoices(
    props.runtimeMode,
    runtimeModeChoices,
  );

  const hasLegacyModels = props.providerGroups.some((group) =>
    group.models.some((model) => model.isLegacy),
  );
  const applyOptionChange = (id: string, value: string | boolean) => {
    const descriptor = displayedDescriptors.find((entry) => entry.id === id);
    const change =
      descriptor?.type === "select" && typeof value === "string"
        ? getTraitSelectChange(
            { ...promptTraits, descriptors: displayedDescriptors },
            descriptor,
            props.prompt,
            value,
          )
        : null;
    if (descriptor?.type === "select") {
      if (!change) return;
      if (change.prompt !== props.prompt) props.onPromptChange(change.prompt);
    }
    const next = change
      ? (change.modelOptions ?? [])
      : applyProviderOptionSelection(displayedDescriptors, { id, value });
    if (next) props.onUpdateOptionSelections(next);
  };

  const toggleProvider = (providerKey: string) => {
    setProviderExpansionOverrides((current) => {
      const next = new Set(current);
      if (!next.delete(providerKey)) {
        next.add(providerKey);
      }
      return next;
    });
  };

  const pressModel = (option: ModelOption) => {
    const selection = pendingModelAfterPress({
      pressed: option,
      pressedIsApplied: isApplied(option),
      restoreSelection: props.restoreSelection,
    });
    if (selection && !canCommitPendingModel(selection, props.providerGroups)) {
      Dialog.alert(
        gt`Model unavailable`,
        gt`Set up this provider on web or desktop, or select another model.`,
      );
      return;
    }
    void Haptics.selectionAsync();
    if (selection) {
      props.onSelectModel(selection);
      const mode = compatibleRuntimeModeForChoices(
        props.runtimeMode,
        runtimeModeChoicesForSupportedModes(selection.supportedRuntimeModes),
      );
      if (mode !== props.runtimeMode) props.onUpdateRuntimeMode(mode);
    }
    props.onClose();
  };

  const environmentId = props.environmentId;
  // Like the web picker's open tab: scanning every provider would spawn a probe per provider.
  const scannedInstanceId =
    providerFilter !== null ? ProviderInstanceId.make(providerFilter) : props.providerInstanceId;
  const workspaceScan =
    props.cwd && scannedInstanceId ? { instanceId: scannedInstanceId, cwd: props.cwd } : null;

  const value = {
    environmentId,
    providerInstanceId: props.providerInstanceId,
    providerGroups,
    manageHidden,
    setManageHidden,
    canManageHidden: favoritesLoaded,
    toggleHidden,
    pendingHiddenKeys,
    runtimeMode: compatibleRuntimeMode,
    runtimeModeChoices,
    onUpdateRuntimeMode: props.onUpdateRuntimeMode,
    displayedDescriptors,
    promptTraits,
    displayedModelSelection: props.selectedModel,
    reportedModelSelection: props.reportedModelSelection ?? null,
    favoriteKeys,
    favoritesLoaded,
    providerExpansionOverrides,
    hasLegacyModels,
    favoritesOnly,
    providerFilter,
    searchQuery,
    showLegacy: showLegacyToggle,
    applyOptionChange,
    isApplied,
    pressModel,
    setFavoritesOnly,
    setProviderFilter,
    setSearchQuery,
    setShowLegacy: setShowLegacyToggle,
    toggleProvider,
    toggleFavorite,
    workspaceScan,
  } satisfies ThreadSettingsSessionValue;

  return (
    <ThreadSettingsSessionContext.Provider value={value}>
      {props.page !== "reasoning" && environmentId && workspaceScan ? (
        <ProviderWorkspaceSnapshotScan
          key={workspaceScan.instanceId}
          environmentId={environmentId}
          instanceId={workspaceScan.instanceId}
          cwd={workspaceScan.cwd}
        />
      ) : null}
      {props.children}
    </ThreadSettingsSessionContext.Provider>
  );
}

/** A project's own provider config can add models only its workspace scan lists. */
function ProviderWorkspaceSnapshotScan(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
}) {
  useAtomMount(providerWorkspaceSnapshotRefresh(props));
  return null;
}

function useThreadSettingsSession() {
  const value = use(ThreadSettingsSessionContext);
  if (!value) {
    throw new Error("useThreadSettingsSession must be used inside ThreadSettingsSessionProvider.");
  }
  return value;
}

type ThreadSettingsProviderCatalog = {
  readonly key: string;
  readonly driver: string | undefined;
  readonly iconUrl: string | undefined;
  readonly label: string;
  readonly collapsible: boolean;
  readonly collapsed: boolean;
  readonly modelCount: number;
  readonly models: ReadonlyArray<ModelOption>;
};

type ThreadSettingsCatalogItem =
  | {
      readonly kind: "favorites";
      readonly key: typeof FAVORITES_SECTION_KEY;
      readonly collapsible: boolean;
      readonly collapsed: boolean;
      readonly modelCount: number;
    }
  | {
      readonly kind: "provider";
      readonly key: string;
      readonly provider: ThreadSettingsProviderCatalog;
    }
  | {
      readonly kind: "subProvider";
      readonly key: string;
      readonly expansionKey: string;
      readonly label: string;
      readonly detail: string | undefined;
      readonly collapsed: boolean;
      readonly modelCount: number;
    }
  | {
      readonly kind: "model";
      readonly key: string;
      readonly option: ModelOption;
      readonly showProvider?: boolean;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    }
  | {
      readonly kind: "notice";
      readonly key: string;
      readonly text: string;
    }
  | {
      readonly kind: "empty";
      readonly key: "empty";
    };

function ThreadSettingsModelListRow(props: {
  readonly option: ModelOption;
  readonly showProvider?: boolean | undefined;
  readonly isFirst: boolean;
  readonly isLast: boolean;
}) {
  const session = useThreadSettingsSession();
  const { pressModel } = session;
  const onPress = () => pressModel(props.option);

  return (
    <ModelRow
      isFirst={props.isFirst}
      isLast={props.isLast}
      onPress={onPress}
      isFavorite={session.favoriteKeys.has(props.option.key)}
      favoritesLoaded={session.favoritesLoaded}
      onToggleFavorite={() => session.toggleFavorite(props.option)}
      onToggleHidden={
        session.manageHidden && props.option.canHide
          ? () => session.toggleHidden(props.option)
          : undefined
      }
      hiddenUpdatePending={session.pendingHiddenKeys.has(props.option.key)}
      option={props.option}
      showProvider={props.showProvider === true}
      selected={session.isApplied(props.option)}
    />
  );
}

function ThreadSettingsFavoritesListHeader(props: {
  readonly item: Extract<ThreadSettingsCatalogItem, { kind: "favorites" }>;
}) {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const onToggle = () => session.toggleProvider(FAVORITES_SECTION_KEY);

  return (
    <ProviderHeader
      collapsible={props.item.collapsible}
      collapsed={props.item.collapsed}
      icon={
        <SymbolView name="star.fill" size={15} tintColorClassName="accent-icon" type="monochrome" />
      }
      label={gt({ context: "section heading for favorite models" })`Favorites`}
      modelCount={props.item.modelCount}
      onToggle={onToggle}
    />
  );
}

function ThreadSettingsProviderListHeader(props: {
  readonly provider: ThreadSettingsProviderCatalog;
}) {
  const session = useThreadSettingsSession();
  const { toggleProvider } = session;
  const onToggle = () => toggleProvider(props.provider.key);

  return (
    <ProviderHeader
      collapsible={props.provider.collapsible}
      collapsed={props.provider.collapsed}
      driver={props.provider.driver}
      iconUrl={props.provider.iconUrl}
      label={props.provider.label}
      modelCount={props.provider.modelCount}
      onToggle={onToggle}
    />
  );
}

function ThreadSettingsSubProviderListHeader(props: {
  readonly item: Extract<ThreadSettingsCatalogItem, { kind: "subProvider" }>;
}) {
  const session = useThreadSettingsSession();
  const onToggle = () => session.toggleProvider(props.item.expansionKey);

  return (
    <ProviderHeader
      nested
      collapsible={props.item.detail === undefined}
      collapsed={props.item.collapsed}
      detail={props.item.detail}
      driver={undefined}
      iconUrl={undefined}
      label={props.item.label}
      modelCount={props.item.modelCount}
      onToggle={onToggle}
    />
  );
}

const modelItems = (
  models: ReadonlyArray<ModelOption>,
  options?: { readonly keyPrefix?: string; readonly showProvider?: boolean },
) => {
  const keyPrefix = options?.keyPrefix ?? "model";
  const showProvider = options?.showProvider === true;
  return models.map((option, index) => ({
    kind: "model" as const,
    key: `${keyPrefix}:${option.key}`,
    option,
    ...(showProvider ? { showProvider: true } : {}),
    isFirst: index === 0,
    isLast: index === models.length - 1,
  }));
};

/**
 * A provider whose models run on several backends, such as fx, lists each
 * backend under its own collapsible heading; the thread's backend opens.
 * Search and Favorites stay flat.
 */
function subProviderCatalogItems(
  session: ThreadSettingsSessionValue,
  group: ProviderGroup,
  models: ReadonlyArray<ModelOption>,
): ReadonlyArray<ThreadSettingsCatalogItem> | null {
  if (
    !group.subProviders?.length ||
    session.searchQuery.trim().length > 0 ||
    session.favoritesOnly
  ) {
    return null;
  }
  const { ungrouped, groups } = groupModelsBySubProvider(
    models,
    group.subProviders,
    (option) => option.subtitle,
  );
  return [
    ...modelItems(ungrouped),
    ...groups.flatMap(({ subProvider, models: backendModels }) => {
      const expansionKey = `${group.providerKey}:sub-provider:${subProvider.name}`;
      const collapsed =
        subProvider.unavailableReason !== undefined ||
        providerSectionIsCollapsed({
          defaultExpanded: backendModels.some(session.isApplied),
          hasExpansionOverride: session.providerExpansionOverrides.has(expansionKey),
          isNarrowed: false,
        });
      return [
        {
          kind: "subProvider" as const,
          key: `sub-provider:${expansionKey}`,
          expansionKey,
          label: subProvider.name,
          detail: subProvider.unavailableReason,
          collapsed,
          modelCount: backendModels.length,
        },
        // The heading names the backend, so rows drop it.
        ...(collapsed
          ? []
          : modelItems(backendModels.map((option) => ({ ...option, subtitle: "" })))),
      ];
    }),
  ];
}

function buildThreadSettingsCatalogItems(
  session: ThreadSettingsSessionValue,
  resolve: MessageResolver,
): ReadonlyArray<ThreadSettingsCatalogItem> {
  const isUnfiltered =
    !session.favoritesOnly &&
    session.providerFilter === null &&
    session.searchQuery.trim().length === 0;
  const favoriteModels = isUnfiltered
    ? favoriteCatalogModels(session.providerGroups, session.favoriteKeys)
    : [];
  const favoritesCollapsed = providerSectionIsCollapsed({
    defaultExpanded: true,
    hasExpansionOverride: session.providerExpansionOverrides.has(FAVORITES_SECTION_KEY),
    isNarrowed: false,
  });
  const pinned = new Set(favoritesCollapsed ? [] : favoriteModels);
  const favoritesItems: ReadonlyArray<ThreadSettingsCatalogItem> =
    favoriteModels.length === 0
      ? []
      : [
          {
            kind: "favorites" as const,
            key: FAVORITES_SECTION_KEY,
            collapsible: true,
            collapsed: favoritesCollapsed,
            modelCount: favoriteModels.length,
          },
          ...(favoritesCollapsed
            ? []
            : modelItems(favoriteModels, { keyPrefix: "favorite-model", showProvider: true })),
        ];

  return [
    ...favoritesItems,
    ...session.providerGroups.flatMap((group) => {
      if (session.providerFilter !== null && group.providerKey !== session.providerFilter) {
        return [];
      }
      const driver = group.models[0]?.providerDriver ?? group.providerKey;
      const visibleModels = visibleCatalogModels({
        models: pinned.size ? group.models.filter((model) => !pinned.has(model)) : group.models,
        providerLabel: group.providerLabel,
        query: session.searchQuery,
        favoriteKeys: session.favoriteKeys,
        favoritesOnly: session.favoritesOnly,
        showLegacy: session.manageHidden || session.showLegacy,
        isApplied: session.isApplied,
      });
      const updateRequiredNotice =
        group.updateRequired && !session.favoritesOnly
          ? formatProviderUpdateRequiredNotice(group.updateRequired, session.searchQuery, resolve)
          : null;
      if (visibleModels.length === 0 && !updateRequiredNotice) {
        return [];
      }
      const isPrimary = driver !== undefined && PRIMARY_PROVIDER_DRIVERS.has(driver);
      const containsAppliedSelection = group.models.some(session.isApplied);
      const collapsible = isUnfiltered;
      const collapsed = providerSectionIsCollapsed({
        defaultExpanded: isPrimary || containsAppliedSelection,
        hasExpansionOverride: session.providerExpansionOverrides.has(group.providerKey),
        isNarrowed: !isUnfiltered,
      });
      const provider: ThreadSettingsProviderCatalog = {
        key: group.providerKey,
        driver,
        iconUrl: group.models[0]?.providerIconUrl,
        label: group.providerLabel,
        collapsible,
        collapsed,
        modelCount: visibleModels.length,
        models: collapsed ? [] : visibleModels,
      };
      return [
        {
          kind: "provider" as const,
          key: `provider:${group.providerKey}`,
          provider,
        },
        ...((collapsed ? null : subProviderCatalogItems(session, group, provider.models)) ??
          modelItems(provider.models)),
        ...(!collapsed && updateRequiredNotice
          ? [
              {
                kind: "notice" as const,
                key: `notice:${group.providerKey}`,
                text: updateRequiredNotice,
              },
            ]
          : []),
      ];
    }),
  ];
}

function ThreadSettingsOptionsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<ThreadSettingsPickerStackParams>>();
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const session = useThreadSettingsSession();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const selectedProvider = session.environmentId
    ? (configs
        .get(session.environmentId)
        ?.providers.find((provider) => provider.instanceId === session.providerInstanceId) ?? null)
    : null;

  const runtimeLabel = gt({ context: "agent permission mode setting" })`Runtime`;
  const mode = session.runtimeModeChoices.find((choice) => choice.mode === session.runtimeMode);

  return (
    <>
      <AppBar title={gt`Thread settings`} onBack={() => navigation.goBack()} hideBottomBorder />
      <ScreenContent>
        <ScrollView
          className="flex-1 bg-sheet"
          style={READABLE_WIDTH_STYLE}
          contentContainerStyle={{ paddingBottom: insets.bottom + 12, paddingTop: 16 }}
          contentInsetAdjustmentBehavior="automatic"
        >
          <ChatGptSharingStatus provider={selectedProvider} />
          <View className="mx-4 overflow-hidden rounded-2xl bg-grouped-card">
            {session.displayedDescriptors.map((descriptor) =>
              descriptor.type === "select" ? (
                <DisclosureRow
                  key={descriptor.id}
                  label={descriptor.label}
                  value={
                    session.promptTraits.ultrathinkPromptControlled &&
                    descriptor.id === session.promptTraits.primarySelectDescriptor?.id
                      ? "Ultrathink"
                      : getProviderOptionCurrentLabel(
                          descriptor,
                          session.displayedModelSelection,
                          session.reportedModelSelection,
                        )
                  }
                  onPress={() =>
                    navigation.navigate("ThreadSettingsChoice", {
                      kind: "descriptor",
                      id: descriptor.id,
                      title: descriptor.label,
                    })
                  }
                />
              ) : (
                <SwitchRow
                  key={descriptor.id}
                  label={descriptor.label}
                  value={descriptor.currentValue ?? false}
                  onValueChange={(value) => session.applyOptionChange(descriptor.id, value)}
                />
              ),
            )}
            <DisclosureRow
              isLast
              label={runtimeLabel}
              value={mode && m(mode.label)}
              onPress={() =>
                navigation.navigate("ThreadSettingsChoice", {
                  kind: "runtime",
                  title: runtimeLabel,
                })
              }
            />
          </View>
        </ScrollView>
      </ScreenContent>
    </>
  );
}

function ModelProviderFilters() {
  const gt = useGT();
  const session = useThreadSettingsSession();
  if (session.providerGroups.length < 2 && !session.providerFilter) return null;

  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="items-center gap-2 px-4"
    >
      <Chip
        size="filter"
        label={gt`All providers`}
        selected={session.providerFilter === null}
        onPress={() => session.setProviderFilter(null)}
      />
      {session.providerGroups.map((group) => (
        <Chip
          key={group.providerKey}
          size="filter"
          label={group.providerLabel}
          selected={session.providerFilter === group.providerKey}
          onPress={() => session.setProviderFilter(group.providerKey)}
        />
      ))}
    </ScrollView>
  );
}

function ThreadSettingsMainContent(props: { readonly bottomInset: number }) {
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const session = useThreadSettingsSession();
  const refreshProvidersCommand = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshProviderCatalog = createProviderCatalogRefreshRunner(refreshProvidersCommand);
  const registry = use(RegistryContext);
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = session.environmentId;
    if (!environmentId) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(environmentServerConfigsAtom).get(environmentId);
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProvidersCommand({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- asks the server for newly released models when the model list opens
  useEffect(() => {
    refreshModelCatalog();
  }, []);
  const [isRefreshingProviders, setIsRefreshingProviders] = useState(false);
  const refreshProviders = () => {
    if (!session.environmentId || isRefreshingProviders) return;
    setIsRefreshingProviders(true);
    const environmentId = session.environmentId;
    const workspaceScan = session.workspaceScan;
    void refreshProviderCatalog(environmentId)
      .then(async (result) => {
        // A project's own models are read per folder, so the machine refresh alone keeps them stale.
        // A failed folder read keeps its previous models and retries, so only the machine result alerts.
        if (result._tag === "Success" && workspaceScan) {
          await refreshProvidersCommand({
            environmentId,
            input: { ...workspaceScan, fresh: true },
          });
        }
        return result;
      })
      .then((result) => {
        setIsRefreshingProviders(false);
        const error = providerCatalogRefreshError(result);
        if (error) Dialog.alert(gt`Could not refresh models`, error);
      });
  };
  const [listLoaded, setListLoaded] = useState(false);
  // Android can drop the first frame of a reduced-motion fade, leaving rows invisible.
  const reducedMotion = useReducedMotion();
  const reduceMotionEnabled = useReducedMotionPreference();
  const animationsReady = listLoaded && !reducedMotion && !reduceMotionEnabled;
  const catalogItems = buildThreadSettingsCatalogItems(session, m);
  const hasActiveCatalogFilter =
    session.favoritesOnly ||
    session.providerFilter !== null ||
    session.searchQuery.trim().length > 0;
  const listItems: ReadonlyArray<ThreadSettingsCatalogItem> =
    catalogItems.length === 0 ? [{ kind: "empty", key: "empty" }] : catalogItems;
  const catalogMotion = useThreadListMotion({
    items: listItems,
    scope: `${session.environmentId}:${session.providerFilter ?? "all"}:${session.searchQuery}`,
    searching: session.searchQuery.trim().length > 0,
    scrolling: false,
    ready: animationsReady,
  });
  const renderCatalogItem = (itemProps: LegendListRenderItemProps<ThreadSettingsCatalogItem>) => {
    const item = itemProps.item;
    let content: ReactNode;

    if (item.kind === "favorites") {
      content = <ThreadSettingsFavoritesListHeader item={item} />;
    } else if (item.kind === "provider") {
      content = <ThreadSettingsProviderListHeader provider={item.provider} />;
    } else if (item.kind === "subProvider") {
      content = <ThreadSettingsSubProviderListHeader item={item} />;
    } else if (item.kind === "model") {
      content = (
        <ThreadSettingsModelListRow
          isFirst={item.isFirst}
          isLast={item.isLast}
          option={item.option}
          showProvider={item.showProvider}
        />
      );
    } else if (item.kind === "notice") {
      content = <Text className="mx-8 mt-2 text-xs text-foreground-muted">{item.text}</Text>;
    } else {
      content = (
        <View className="items-center px-8 py-14">
          <Text className="text-center text-sm text-foreground-muted">
            {session.favoritesOnly &&
            session.providerFilter === null &&
            session.searchQuery.trim().length === 0
              ? gt`No favorite models`
              : hasActiveCatalogFilter
                ? gt`No matching models`
                : gt`No available models`}
          </Text>
        </View>
      );
    }

    return (
      <Animated.View
        key={item.key}
        entering={catalogMotion.entering}
        exiting={catalogMotion.exiting}
      >
        {content}
      </Animated.View>
    );
  };

  return (
    // oxlint-disable-next-line supaterm/require-registered-list-scroll -- Sheet content; sheets sit outside workspace columns and keep their own header handling.
    <AnimatedLegendList
      alwaysBounceVertical
      automaticallyAdjustsScrollIndicatorInsets
      className="flex-1 bg-sheet"
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{
        paddingTop: 4,
        paddingBottom: insets.bottom + props.bottomInset + 12,
      }}
      contentInsetAdjustmentBehavior="automatic"
      ListHeaderComponent={ModelProviderFilters}
      data={listItems}
      estimatedItemSize={ROW_MIN_HEIGHT.item}
      getItemType={(item) =>
        item.kind === "model" && item.showProvider ? "favoriteModel" : item.kind
      }
      itemLayoutAnimation={catalogMotion.layout}
      keyExtractor={(item) => item.key}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={THREAD_SETTINGS_MAINTAIN_VISIBLE_CONTENT_POSITION}
      recycleItems
      refreshControl={
        session.environmentId ? (
          <RefreshControl refreshing={isRefreshingProviders} onRefresh={refreshProviders} />
        ) : undefined
      }
      onLoad={() => setListLoaded(true)}
      renderItem={renderCatalogItem}
      showsVerticalScrollIndicator={false}
    />
  );
}

function ThreadSettingsChoiceContent(props: {
  readonly submenu: ThreadSettingsSubmenuPage | { readonly kind: "reasoning" };
  readonly onSelected: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const session = useThreadSettingsSession();
  const { submenu } = props;
  const descriptor =
    submenu.kind === "reasoning"
      ? getReasoningOptionDescriptor(session.displayedDescriptors)
      : submenu.kind === "descriptor"
        ? session.displayedDescriptors.find((entry) => entry.id === submenu.id)
        : undefined;
  const switches =
    submenu.kind === "reasoning"
      ? session.displayedDescriptors.filter(
          (entry) => entry.type === "boolean" && (entry === descriptor || entry.id === "ultracode"),
        )
      : [];
  const primary = descriptor && descriptor.id === session.promptTraits.primarySelectDescriptor?.id;
  const selected =
    primary && session.promptTraits.ultrathinkPromptControlled
      ? "ultrathink"
      : getProviderOptionCurrentValue(
          descriptor,
          session.displayedModelSelection,
          session.reportedModelSelection,
        );
  const choices = descriptor?.type === "select" ? selectableChoices(descriptor) : [];

  return (
    <ScrollView
      nestedScrollEnabled
      className="flex-1 bg-sheet"
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{
        paddingBottom: insets.bottom + 12,
        paddingHorizontal: 16,
        paddingTop: 16,
        gap: 16,
      }}
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
    >
      {submenu.kind === "runtime" ? (
        <View className="overflow-hidden rounded-2xl bg-grouped-card">
          {session.runtimeModeChoices.map((choice, index) => (
            <ChoiceRow
              key={choice.mode}
              label={m(choice.label)}
              description={choice.disabledReason ?? m(choice.description)}
              disabled={choice.disabledReason !== undefined}
              selected={choice.mode === session.runtimeMode}
              isLast={index === session.runtimeModeChoices.length - 1}
              onPress={() => {
                void Haptics.selectionAsync();
                session.onUpdateRuntimeMode(choice.mode);
                props.onSelected();
              }}
            />
          ))}
        </View>
      ) : null}
      {primary && session.promptTraits.ultrathinkPromptControlled ? (
        <Text className="px-4 text-sm text-foreground-muted">{gt`Reasoning controlled by prompt`}</Text>
      ) : null}
      {descriptor && choices.length > 0 ? (
        <View className="overflow-hidden rounded-2xl bg-grouped-card">
          {choices.map((choice, index) => (
            <ChoiceRow
              key={choice.id}
              label={choice.label}
              isDefault={choice.isDefault && choice.id !== "default"}
              description={choice.description}
              selected={choice.id === selected}
              isLast={index === choices.length - 1}
              onPress={() => {
                if (primary && session.promptTraits.ultrathinkInBodyText) {
                  Dialog.alert(
                    gt`Reasoning controlled by prompt`,
                    gt`Your prompt contains "ultrathink" in the text. Remove it to change this option.`,
                  );
                  return;
                }
                void Haptics.selectionAsync();
                session.applyOptionChange(descriptor.id, choice.id);
                props.onSelected();
              }}
            />
          ))}
        </View>
      ) : null}
      {switches.length > 0 ? (
        <View className="overflow-hidden rounded-2xl bg-grouped-card">
          {switches.map((entry, index) => (
            <SwitchRow
              key={entry.id}
              label={entry.label}
              value={entry.currentValue === true}
              isLast={index === switches.length - 1}
              onValueChange={(value) => session.applyOptionChange(entry.id, value)}
            />
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

function ThreadReasoningSheet(props: { readonly onClose: () => void }) {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const descriptor = getReasoningOptionDescriptor(session.displayedDescriptors);
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader title={descriptor?.label ?? gt`Options`} onClose={props.onClose} />
      <ScreenContent>
        <ThreadSettingsChoiceContent submenu={{ kind: "reasoning" }} onSelected={props.onClose} />
      </ScreenContent>
    </View>
  );
}

type ThreadSettingsPickerStackParams = {
  ThreadSettingsModels: undefined;
  ThreadSettingsOptions: undefined;
  ThreadSettingsChoice: ThreadSettingsSubmenuPage & { readonly title: string };
};

type ThreadSettingsPickerPresentation = {
  readonly onClose: () => void;
};

const ThreadSettingsPickerStack = createNativeStackNavigator<ThreadSettingsPickerStackParams>();
const ThreadSettingsPickerPresentationContext =
  createContext<ThreadSettingsPickerPresentation | null>(null);

function useThreadSettingsPickerPresentation() {
  const value = use(ThreadSettingsPickerPresentationContext);
  if (!value) {
    throw new Error(
      "useThreadSettingsPickerPresentation must be used inside ThreadSettingsPickerNavigator.",
    );
  }
  return value;
}

function ThreadSettingsModelsScreen() {
  const gt = useGT();
  const session = useThreadSettingsSession();
  const presentation = useThreadSettingsPickerPresentation();
  const navigation = useNavigation<NativeStackNavigationProp<ThreadSettingsPickerStackParams>>();
  const hasCustomCatalogFilter =
    session.favoritesOnly || session.showLegacy || session.manageHidden;
  const search: AppBarSearch = {
    value: session.searchQuery,
    onChangeText: session.setSearchQuery,
    placeholder: gt`Find a model`,
    clearAccessibilityLabel: gt`Clear model search`,
    mode: "inline",
    compactToolbar: true,
  };
  const searchToolbarInset = useSearchToolbarInset(search);
  return (
    <>
      <AppBar
        title={gt`Choose model`}
        onClose={presentation.onClose}
        closeAccessibilityLabel={gt`Close`}
        search={search}
        menus={[
          {
            title: gt`Options`,
            icon: hasCustomCatalogFilter
              ? "line.3.horizontal.decrease.circle.fill"
              : "slider.horizontal.3",
            items: [
              {
                id: "thread-settings",
                title: gt`Thread settings`,
                onPress: () => navigation.navigate("ThreadSettingsOptions"),
              },
              {
                id: "favorites-only",
                title: gt`Favorites only`,
                selected: session.favoritesOnly,
                onPress: () => session.setFavoritesOnly(!session.favoritesOnly),
              },
              ...(session.hasLegacyModels
                ? [
                    {
                      id: "show-legacy",
                      title: gt`Show legacy models`,
                      selected: session.showLegacy,
                      onPress: () => session.setShowLegacy(!session.showLegacy),
                    },
                  ]
                : []),
              ...(session.canManageHidden
                ? [
                    {
                      id: "manage-hidden",
                      title: gt`Manage hidden models`,
                      selected: session.manageHidden,
                      onPress: () => session.setManageHidden(!session.manageHidden),
                    },
                  ]
                : []),
            ],
          },
        ]}
        optionsVersion={[
          session.favoritesOnly,
          session.showLegacy,
          session.hasLegacyModels,
          session.manageHidden,
          session.canManageHidden,
        ]}
        hideBottomBorder
      />
      <ScreenContent>
        <ThreadSettingsMainContent bottomInset={searchToolbarInset} />
      </ScreenContent>
    </>
  );
}

function ThreadSettingsChoiceScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<ThreadSettingsPickerStackParams>>();
  const route = useRoute<RouteProp<ThreadSettingsPickerStackParams, "ThreadSettingsChoice">>();

  return (
    <>
      <AppBar title={route.params.title} onBack={() => navigation.goBack()} hideBottomBorder />
      <ScreenContent>
        <ThreadSettingsChoiceContent
          submenu={route.params}
          onSelected={() => navigation.goBack()}
        />
      </ScreenContent>
    </>
  );
}

function ThreadSettingsPickerNavigator(props: ThreadSettingsPickerPresentation) {
  const gt = useGT();
  const screenOptions = useSheetStackOptions();
  const presentation = {
    onClose: props.onClose,
  };

  return (
    <ThreadSettingsPickerPresentationContext.Provider value={presentation}>
      <ThreadSettingsPickerStack.Navigator
        initialRouteName="ThreadSettingsModels"
        screenOptions={screenOptions}
      >
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsModels"
          component={ThreadSettingsModelsScreen}
          options={{ headerBackVisible: false, title: gt`Choose model` }}
        />
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsOptions"
          component={ThreadSettingsOptionsScreen}
          options={{ title: gt`Thread settings` }}
        />
        <ThreadSettingsPickerStack.Screen
          name="ThreadSettingsChoice"
          component={ThreadSettingsChoiceScreen}
          options={({ route }) => ({ title: route.params.title })}
        />
      </ThreadSettingsPickerStack.Navigator>
    </ThreadSettingsPickerPresentationContext.Provider>
  );
}

export function ThreadSettingsPickerScreen(props: ThreadSettingsSessionProps) {
  return (
    <ThreadSettingsSessionProvider {...props}>
      {props.page === "reasoning" ? (
        <ThreadReasoningSheet onClose={props.onClose} />
      ) : (
        <ThreadSettingsPickerNavigator onClose={props.onClose} />
      )}
    </ThreadSettingsSessionProvider>
  );
}

export function ThreadReasoningRouteScreen({
  route,
}: StaticScreenProps<ExistingThreadSettingsRouteParams | undefined>) {
  return route.params ? (
    <ExistingThreadSettings params={route.params} page="reasoning" />
  ) : (
    <NewTaskThreadSettings page="reasoning" />
  );
}

export function ExistingThreadSettingsRouteScreen({
  route,
}: StaticScreenProps<ExistingThreadSettingsRouteParams>) {
  return <ExistingThreadSettings params={route.params} page="models" />;
}

function ExistingThreadSettings(props: {
  readonly params: ExistingThreadSettingsRouteParams;
  readonly page: "models" | "reasoning";
}) {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  // Reads the same environmentId/threadId params as the Thread route beneath it.
  const { selectedThread, selectedThreadRef, selectedEnvironmentRuntime } = useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  // Streamed text would otherwise re-render the whole model picker on every delta.
  const structure = useQuietThreadStructure(selectedThreadRef);
  const reportedModelSelection = useThreadReportedModelSelection(selectedThreadRef);
  const threadKey = scopedThreadKey(props.params.environmentId, props.params.threadId);
  const queuedRunEdit = useQueuedRunEdit(threadKey);
  // A queued edit can end while the sheet is open; the prompt then belongs to the thread's draft.
  const draftKey = activeComposerDraftKey(threadKey, props.params.draftKey, queuedRunEdit);
  const draftSettings = useComposerDraftSettings(draftKey);
  const threadDraftSettings = useComposerDraftSettings(threadKey);
  const prompt = useComposerDraft(draftKey).text;

  if (!selectedThread) {
    return <View className="flex-1 bg-sheet" />;
  }

  const serverConfig = serverConfigForCwd(
    selectedEnvironmentRuntime?.serverConfig ?? null,
    selectedThreadCwd,
  );
  const modelSelection = draftSettings.modelSelection ?? selectedThread.modelSelection;
  const lockedProviderInstanceId = threadAllowsProviderSwitch({
    thread: selectedThread,
    projection: structure?.projection,
  })
    ? undefined
    : modelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfig,
    modelSelection,
    lockedProviderInstanceId,
    selectedThread.projectId,
  );
  const updateModelSelection = (selection: ModelSelection) =>
    selectThreadModel(props.params, selection);

  return (
    <ThreadSettingsPickerScreen
      key={draftKey}
      page={props.page}
      environmentId={selectedThread.environmentId}
      projectId={selectedThread.projectId}
      cwd={selectedThreadCwd}
      providerInstanceId={modelSelection.instanceId}
      {...(lockedProviderInstanceId ? { lockedProviderInstanceId } : {})}
      providerGroups={groupByProvider(modelOptions)}
      selectedModel={modelSelection}
      prompt={prompt}
      onPromptChange={(text) => setComposerDraftText(draftKey, text)}
      reportedModelSelection={reportedModelSelection}
      onSelectModel={(option) => {
        const selection = withStoredThreadModelOptions(option, selectedThread.modelSelection);
        rememberModelOptions(selection.instanceId, selection.model, selection.options ?? []);
        updateModelSelection(selection);
      }}
      restoreSelection={withRememberedModelOptions}
      onUpdateOptionSelections={(options) => {
        rememberModelOptions(modelSelection.instanceId, modelSelection.model, options ?? []);
        updateModelSelection({ ...modelSelection, options });
      }}
      runtimeMode={threadDraftSettings.runtimeMode ?? selectedThread.runtimeMode}
      onUpdateRuntimeMode={(runtimeMode) => updateComposerDraftSettings(threadKey, { runtimeMode })}
      onClose={() => navigation.goBack()}
    />
  );
}

export function NewTaskThreadSettingsRouteScreen() {
  return <NewTaskThreadSettings page="models" />;
}

function NewTaskThreadSettings(props: { readonly page: "models" | "reasoning" }) {
  const flow = useServedNewTaskFlow();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  return (
    <ThreadSettingsPickerScreen
      page={props.page}
      environmentId={flow.selectedEnvironmentId}
      projectId={flow.selectedProject?.id ?? null}
      cwd={flow.workspaceCwd}
      {...(flow.selectedModel ? { providerInstanceId: flow.selectedModel.instanceId } : {})}
      providerGroups={flow.providerGroups}
      selectedModel={flow.selectedModel}
      prompt={flow.prompt}
      onPromptChange={flow.setPrompt}
      onSelectModel={(option) => flow.setSelectedModelKey(option.key, option.selection.options)}
      restoreSelection={withRememberedModelOptions}
      onUpdateOptionSelections={flow.setSelectedModelOptions}
      runtimeMode={flow.runtimeMode}
      onUpdateRuntimeMode={flow.setRuntimeMode}
      onClose={() => navigation.goBack()}
    />
  );
}
