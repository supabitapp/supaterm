import { errorDisplayMessage, gitCommandErrorDetail } from "@supaterm/client-runtime/errors";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SelectionRow } from "../../components/ui/SelectionRow";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type {
  WorktreeRepositoryChoice,
  WorktreeRepositorySelection,
} from "@supaterm/client-runtime/state/thread-repositories";
import { shouldCheckoutNewTaskBranch } from "./new-task-context-presentation";
import { filterNewTaskBranches } from "./new-task-context-presentation";
import type { VcsRef } from "@supaterm/client-runtime/state/vcs";
import { AuthSourceControlWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { LegendList } from "@legendapp/list/react-native";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import * as Haptics from "expo-haptics";
import {
  useNavigation,
  usePreventRemove,
  usePreventRemoveContext,
  useRoute,
} from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { sanitizeNewRefName } from "@supaterm/shared/git";
import { fileBasename } from "@supaterm/shared/path";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarSearch } from "../../components/ui/AppBar";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { SelectionMark } from "../../components/ui/SelectionMark";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import { useRefreshBranchesOnFocus } from "./use-refresh-branches-on-focus";
import { useServedNewTaskFlow } from "./new-task-flow-provider";
import { checkoutNewTaskBranch } from "./checkout-new-task-branch";
import { useDebouncedValue, usePaginatedBranches } from "../../state/queries";
import { setPendingConnectionError } from "../../state/use-remote-environment-registry";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";

import { useEnvironmentPresentation } from "../../state/presentation";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import {
  ConnectionDiagnosisDetails,
  useConnectionDiagnosis,
} from "../connection/ConnectionDiagnosisDetails";
import { environmentStatusText } from "../connection/environmentStatusText";
import { FleetComputersToTurnOn } from "../connection/FleetComputersToTurnOn";
import { msg, mSource, T, useGT, Var, useMessages } from "gt-react-native";
import { type MessageResolver } from "../../i18n/messages";

const BRANCH_SEARCH_DEBOUNCE_MS = 150;

function EnvironmentPickerRow(props: {
  environmentId: EnvironmentId;
  title: string;
  pinned: boolean;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  onTogglePinned: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const { diagnosis, state } = useConnectionDiagnosis(props.environmentId, presentation);
  const { onReconnectEnvironment } = useRemoteConnections();
  const connection = presentation?.connection;
  const status = diagnosis?.isError
    ? diagnosis.headline
    : connection
      ? environmentStatusText({ ...connection, error: null }, messages)
      : gt`Offline`;
  return (
    <View className="bg-grouped-card">
      <View className="flex-row items-center">
        <Pressable
          accessibilityRole="radio"
          accessibilityLabel={`${props.title}, ${status}`}
          accessibilityState={{ checked: props.selected }}
          disabled={props.disabled}
          onPress={props.onPress}
          className="min-h-16 min-w-0 flex-1 flex-row items-center gap-3 py-3 pl-4 active:opacity-70"
        >
          <View className="size-6 items-center justify-center">
            <EnvironmentMachineSymbol
              kind={resolveEnvironmentMachineKind(presentation?.serverConfig ?? null)}
              size={22}
              tintColorClassName="accent-icon"
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text textRole="body" className="text-foreground" numberOfLines={1}>
              {props.title}
            </Text>
            <View className="flex-row items-start gap-1.5">
              <View className="h-[19px] justify-center">
                <ConnectionStatusDot
                  state={connection?.phase ?? "offline"}
                  pulse={false}
                  size={8}
                />
              </View>
              <Text
                textRole="footnote"
                className="min-w-0 shrink text-foreground-muted"
                numberOfLines={2}
              >
                {status}
              </Text>
            </View>
          </View>
          <SelectionMark selected={props.selected} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            props.pinned ? gt`Unpin ${{ title: props.title }}` : gt`Pin ${{ title: props.title }}`
          }
          accessibilityState={{ selected: props.pinned }}
          onPress={props.onTogglePinned}
          className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60 android:min-h-[48px] android:min-w-[48px]"
        >
          <SymbolView
            name={props.pinned ? "pin.fill" : "pin"}
            size={16}
            tintColorClassName={props.pinned ? "accent-foreground" : "accent-icon-muted"}
            type="monochrome"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            expanded
              ? gt`Hide connection details for ${{ title: props.title }}`
              : gt`Show connection details for ${{ title: props.title }}`
          }
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60 android:min-h-[48px] android:min-w-[48px]"
        >
          <DisclosureChevron expanded={expanded} size={14} tintColorClassName="accent-chevron" />
        </Pressable>
      </View>
      {expanded ? (
        <View className="gap-3 px-4 pb-4">
          {diagnosis ? (
            <ConnectionDiagnosisDetails hostLabel={props.title} diagnosis={diagnosis} />
          ) : (
            <Text className="text-sm text-foreground-muted">{status}</Text>
          )}
          {state.retryAt ? (
            <Text className="text-sm text-foreground-muted">
              <T>
                Next reconnect at <Var>{new Date(state.retryAt).toLocaleTimeString()}</Var>
              </T>
            </Text>
          ) : null}
          {connection?.phase !== "connected" ? (
            <Button
              label={gt`Reconnect now`}
              onPress={() => onReconnectEnvironment(props.environmentId)}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function NewTaskEnvironmentPickerRouteScreen() {
  const gt = useGT();
  const flow = useServedNewTaskFlow();
  const { onSetEnvironmentPinned } = useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const pinnedEnvironments = flow.environments.filter((environment) => environment.isPinned);
  const otherEnvironments = flow.environments.filter((environment) => !environment.isPinned);
  const renderSection = (environments: typeof flow.environments, title?: string) => (
    <ListSection title={title} separated separatorInset="text">
      {environments.map((environment) => (
        <EnvironmentPickerRow
          key={String(environment.environmentId)}
          environmentId={environment.environmentId}
          pinned={environment.isPinned}
          disabled={flow.switchingToEnvironmentId !== null}
          onPress={() => {
            void Haptics.selectionAsync();
            void flow.switchEnvironment(environment.environmentId).then((switched) => {
              if (switched && navigation.isFocused()) navigation.goBack();
            });
          }}
          onTogglePinned={() => {
            void Haptics.selectionAsync();
            void onSetEnvironmentPinned(environment.environmentId, !environment.isPinned);
          }}
          selected={flow.selectedEnvironmentId === environment.environmentId}
          title={environment.environmentLabel}
        />
      ))}
    </ListSection>
  );
  return (
    <View className="flex-1 bg-sheet" collapsable={false}>
      <AppBar title={gt`Environment`} hideBottomBorder onClose={() => navigation.goBack()} />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            paddingBottom: Math.max(insets.bottom, 16) + 16,
            paddingHorizontal: 16,
            paddingTop: 16,
            gap: 20,
          }}
          showsVerticalScrollIndicator={false}
        >
          {pinnedEnvironments.length > 0 ? (
            <>
              {renderSection(
                pinnedEnvironments,
                gt({ context: "section heading for pinned environments" })`Pinned`,
              )}
              {otherEnvironments.length > 0
                ? renderSection(
                    otherEnvironments,
                    gt({
                      context: "section heading for unpinned environments",
                    })`Other environments`,
                  )
                : null}
            </>
          ) : (
            renderSection(flow.environments)
          )}
          <FleetComputersToTurnOn
            listed={new Set(flow.environments.map(({ environmentId }) => environmentId))}
            unusable={gt`This project isn't on it`}
            disabled={flow.switchingToEnvironmentId !== null}
          />
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

export function NewTaskBranchPickerRouteScreen() {
  const m = useMessages();
  const gt = useGT();
  const flow = useServedNewTaskFlow();
  const canWriteSourceControl = useEnvironmentScope(
    flow.selectedProject?.environmentId ?? null,
    AuthSourceControlWriteScope,
  );
  const navigation = useNavigation();
  const route = useRoute();
  const readRefs = useAtomCommand(vcsEnvironment.readRefs, { reportFailure: false });
  const switchRef = useAtomCommand(vcsEnvironment.switchRef, { reportFailure: false });
  const [switchingBranch, setSwitchingBranch] = useState<VcsRef | null>(null);
  const [checkedOut, setCheckedOut] = useState(false);
  // The native-stack guard covers sheet swipe dismissal as well as back actions.
  usePreventRemove(switchingBranch !== null, () => undefined);
  const removalBlocked =
    usePreventRemoveContext().preventedRoutes[route.key]?.preventRemove === true;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- native-stack refuses goBack until it commits the lifted prevent-remove state
  useEffect(() => {
    if (checkedOut && !removalBlocked && navigation.isFocused()) navigation.goBack();
  }, [checkedOut, removalBlocked, navigation]);
  const selectingBranchNameRef = useRef<string | null>(null);
  const { selectBranch: selectFlowBranch, selectedProject, workspaceMode } = flow;
  const [branchQuery, setBranchQuery] = useState("");
  const branchSearchQuery = sanitizeNewRefName(branchQuery);
  const debouncedBranchQuery = useDebouncedValue(branchSearchQuery, BRANCH_SEARCH_DEBOUNCE_MS);
  const branchState = usePaginatedBranches({
    environmentId: selectedProject?.environmentId ?? null,
    cwd: selectedProject?.workspaceRoot || null,
    query: debouncedBranchQuery,
  });
  const branchesLoading =
    branchSearchQuery !== debouncedBranchQuery ||
    (branchState.isPending && branchState.data === null);
  const refreshBranches = () => {
    if (!selectedProject) return;
    setPendingConnectionError(null);
    branchState.refresh();
  };

  const selectBranch = async (branch: VcsRef) => {
    const needsCheckout = shouldCheckoutNewTaskBranch({
      branchIsCurrent: branch.current,
      branchWorktreePath: branch.worktreePath,
      workspaceMode,
    });
    if (selectingBranchNameRef.current !== null || (needsCheckout && !canWriteSourceControl)) {
      return;
    }
    selectingBranchNameRef.current = branch.name;
    void Haptics.selectionAsync();

    const checkoutAndSelect = async () => {
      if (!selectedProject) return;
      setSwitchingBranch(branch);
      const result = await checkoutNewTaskBranch({
        branch,
        project: selectedProject,
        workspaceMode,
        readRefs,
        switchRef,
      });
      if (result._tag === "Failure") {
        if (navigation.isFocused() && !isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          Dialog.alert(
            gt`Could not switch branch`,
            gitCommandErrorDetail(error) ??
              errorDisplayMessage(error, m) ??
              gt`The branch could not be checked out.`,
          );
        }
        return;
      }

      selectFlowBranch(result.value);
      setCheckedOut(true);
    };

    await checkoutAndSelect().finally(() => {
      selectingBranchNameRef.current = null;
      setSwitchingBranch(null);
    });
  };

  return (
    <BranchPickerScreen
      sheet
      title={flow.workspaceMode === "worktree" ? gt`Base branch` : gt`Branch`}
      project={flow.selectedProject}
      branches={filterNewTaskBranches(branchState.refs, branchQuery)}
      selectedBranchName={
        flow.workspaceMode === "worktree" && flow.pullRequestReference
          ? ""
          : (flow.selectedBranchName ??
            flow.availableBranches.find((branch) => branch.current)?.name ??
            flow.availableBranches.find((branch) => branch.isDefault)?.name ??
            null)
      }
      query={branchQuery}
      onQueryChange={setBranchQuery}
      loading={branchesLoading}
      error={branchState.error}
      refreshing={branchState.isFetchingNextPage}
      hasMore={branchState.data?.nextCursor !== null && branchState.data?.nextCursor !== undefined}
      onRefresh={refreshBranches}
      onLoadMore={branchState.loadNext}
      switchingBranch={switchingBranch}
      onSelect={selectBranch}
      worktree={
        flow.workspaceMode === "worktree"
          ? {
              startFromOrigin: flow.startFromOrigin,
              onChangeStartFromOrigin: flow.setStartFromOrigin,
            }
          : undefined
      }
    />
  );
}

function branchBadgeLabel(
  input: {
    readonly branch: VcsRef;
    readonly project: EnvironmentProject | null;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (input.branch.current) {
    return resolve(msg({ context: "branch badge, the checked-out branch" })`current`);
  }
  if (input.branch.worktreePath && input.branch.worktreePath !== input.project?.workspaceRoot) {
    return resolve(msg({ context: "branch badge, checked out in another worktree" })`worktree`);
  }
  if (input.branch.isRemote) {
    return resolve(msg({ context: "branch badge, a remote-tracking branch" })`remote`);
  }
  if (input.branch.isDefault) {
    return resolve(msg({ context: "branch badge, the repository default branch" })`default`);
  }
  return null;
}

export function NewTaskRepositoriesPickerRouteScreen() {
  const gt = useGT();
  const flow = useServedNewTaskFlow();
  const selection = flow.worktreeRepositorySelection;
  return (
    <RepositoriesPickerScreen
      sheet
      choices={flow.worktreeRepositoryChoices}
      selection={selection}
      hint={
        selection.needsChoice
          ? gt`Choose the repositories this thread works on.`
          : gt`Each gets its own worktree on the thread's branch.`
      }
      onChange={flow.setWorktreeRepositories}
    />
  );
}

export function RepositoriesPickerScreen({
  choices,
  selection,
  hint,
  listsUnavailable = false,
  sheet = false,
  onChange,
}: {
  readonly choices: ReadonlyArray<WorktreeRepositoryChoice> | null;
  readonly selection: WorktreeRepositorySelection;
  readonly hint: string;
  /** Also lists chosen repositories the project no longer offers, so they can be unchecked. */
  readonly listsUnavailable?: boolean;
  readonly sheet?: boolean;
  readonly onChange: (repositories: ReadonlyArray<string>) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const dismiss = () => navigation.goBack();
  const insets = useSafeAreaInsets();
  const unavailable = listsUnavailable ? selection.unavailable : [];
  const selected = new Set([...selection.selected, ...unavailable]);
  const rows =
    choices === null
      ? null
      : [
          ...choices.map((choice) => ({
            repositoryPath: choice.repositoryPath,
            title: choice.name,
            subtitle:
              choice.relativePath !== undefined && choice.relativePath !== choice.name
                ? choice.relativePath
                : undefined,
          })),
          ...unavailable.map((repositoryPath) => ({
            repositoryPath,
            title: fileBasename(repositoryPath),
            subtitle: gt`Unavailable`,
          })),
        ];
  const toggle = (repositoryPath: string) => {
    if (rows === null) return;
    void Haptics.selectionAsync();
    onChange(
      rows.flatMap((row) =>
        (row.repositoryPath === repositoryPath) !== selected.has(row.repositoryPath)
          ? [row.repositoryPath]
          : [],
      ),
    );
  };
  const header =
    choices === null || choices.length === 0 ? null : (
      <View className="gap-3 pb-3">
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {hint}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={gt`Select all`}
            tone="text"
            disabled={selected.size === choices.length}
            onPress={() => onChange(choices.map((choice) => choice.repositoryPath))}
          />
          <Button
            label={gt`Select none`}
            tone="text"
            disabled={!selection.needsChoice && selected.size === 0}
            onPress={() => onChange([])}
          />
        </View>
      </View>
    );
  return (
    <View className="flex-1 bg-sheet" collapsable={false}>
      <AppBar
        title={gt`Repositories`}
        hideBottomBorder
        {...(sheet ? { onClose: dismiss } : { onBack: dismiss })}
      />
      <ScreenContent>
        {rows === null || rows.length === 0 ? (
          <View className="flex-1 items-center justify-center gap-3 px-4">
            {choices === null ? <AppActivityIndicator /> : null}
            <Text className="text-center text-sm text-foreground-muted">
              {choices === null
                ? gt`Loading repositories…`
                : gt`This project tracks no repositories`}
            </Text>
          </View>
        ) : (
          <LegendList
            recycleItems={false}
            renderScrollComponent={NativeScrollView}
            nestedScrollEnabled
            alwaysBounceVertical={false}
            automaticallyAdjustsScrollIndicatorInsets
            className="flex-1 bg-sheet android:bg-sheet-solid"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              paddingBottom: Math.max(insets.bottom, 16) + 16,
              paddingHorizontal: 16,
              paddingTop: 16,
            }}
            data={rows}
            extraData={selection}
            keyExtractor={(row) => row.repositoryPath}
            ListHeaderComponent={header}
            renderItem={({ item, index }) => (
              <SelectionRow
                icon="folder"
                role="checkbox"
                isFirst={index === 0}
                isLast={index === rows.length - 1}
                onPress={() => toggle(item.repositoryPath)}
                selected={selected.has(item.repositoryPath)}
                subtitle={item.subtitle}
                title={item.title}
              />
            )}
            showsVerticalScrollIndicator={false}
          />
        )}
      </ScreenContent>
    </View>
  );
}

export function BranchPickerScreen(props: {
  readonly sheet?: boolean;
  readonly title: string;
  readonly project: EnvironmentProject | null;
  readonly branches: readonly VcsRef[];
  readonly selectedBranchName: string | null;
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly loading: boolean;
  readonly error: string | null;
  readonly refreshing: boolean;
  readonly hasMore: boolean;
  readonly onRefresh: () => void;
  readonly onLoadMore: () => void;
  readonly switchingBranch?: VcsRef | null;
  readonly onSelect: (branch: VcsRef) => void;
  readonly worktree?: {
    readonly startFromOrigin: boolean;
    readonly onChangeStartFromOrigin: (value: boolean) => void;
  };
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const dismiss = () => navigation.goBack();
  const insets = useSafeAreaInsets();
  useRefreshBranchesOnFocus(props.project?.environmentId, props.project?.workspaceRoot);
  const search: AppBarSearch = {
    value: props.query,
    onChangeText: props.onQueryChange,
    placeholder: gt`Find a branch`,
    clearAccessibilityLabel: gt`Clear branch search`,
    mode: "inline",
  };
  const selectedBranchName =
    props.selectedBranchName ??
    props.branches.find((branch) => branch.current)?.name ??
    props.branches.find((branch) => branch.isDefault)?.name ??
    null;
  const branchListContentStyle = {
    paddingBottom: Platform.OS === "ios" ? 16 : Math.max(insets.bottom, 16) + 16,
    paddingHorizontal: 16,
    paddingTop: 16,
  };

  const renderBranch = ({ item, index }: { readonly item: VcsRef; readonly index: number }) => {
    const switching =
      !props.worktree &&
      props.switchingBranch?.name === item.name &&
      props.switchingBranch.isRemote === item.isRemote;
    return (
      <SelectionRow
        icon="arrow.triangle.branch"
        disabled={Boolean(props.switchingBranch)}
        loading={switching}
        isFirst={index === 0}
        isLast={index === props.branches.length - 1}
        onPress={() => props.onSelect(item)}
        selected={selectedBranchName === item.name}
        subtitle={
          switching
            ? gt`Switching branch`
            : (branchBadgeLabel({ branch: item, project: props.project }, messages) ?? undefined)
        }
        title={item.name}
        titleEllipsizeMode="middle"
      />
    );
  };

  const branchListHeader = props.worktree ? (
    <View className="mb-3">
      <ListSection>
        <ListToggleRow
          label={gt`Start from remote`}
          value={props.worktree.startFromOrigin}
          onValueChange={props.worktree.onChangeStartFromOrigin}
        />
      </ListSection>
    </View>
  ) : null;

  const branchContent =
    props.branches.length === 0 ? (
      <ScrollView
        className="flex-1 bg-sheet android:bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 16 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        scrollEnabled={false}
        showsVerticalScrollIndicator={false}
      >
        {branchListHeader}
        <View className="flex-1 items-center justify-center gap-3 px-4">
          {props.loading ? <AppActivityIndicator /> : null}
          <Text className="text-center text-sm text-foreground-muted">
            {props.loading
              ? gt`Loading branches…`
              : props.error
                ? props.error
                : props.query
                  ? gt`No matching branches`
                  : gt`No branches available`}
          </Text>
          {!props.loading && props.error ? (
            <View className="self-center">
              <Button label={gt`Try again`} tone="secondary" onPress={props.onRefresh} />
            </View>
          ) : null}
        </View>
      </ScrollView>
    ) : (
      <LegendList
        recycleItems={false}
        renderScrollComponent={NativeScrollView}
        alwaysBounceVertical={false}
        automaticallyAdjustsScrollIndicatorInsets
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        className="flex-1 bg-sheet android:bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={branchListContentStyle}
        data={props.branches}
        extraData={props.switchingBranch}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(branch) =>
          `${branch.remoteName ?? "local"}:${branch.name}:${branch.worktreePath ?? ""}`
        }
        ListHeaderComponent={branchListHeader}
        ListFooterComponent={
          props.refreshing ? (
            <View className="items-center py-4">
              <AppActivityIndicator />
            </View>
          ) : props.error ? (
            <Text className="px-4 py-4 text-center text-sm text-foreground-muted">
              {props.error}
            </Text>
          ) : null
        }
        onEndReached={props.hasMore ? props.onLoadMore : undefined}
        onEndReachedThreshold={0.35}
        renderItem={renderBranch}
        showsVerticalScrollIndicator={false}
      />
    );

  return (
    <View className="flex-1 bg-sheet" collapsable={false}>
      <AppBar
        title={props.title}
        hideBottomBorder
        {...(props.sheet ? { onClose: dismiss } : { onBack: dismiss })}
        search={search}
      />
      <ScreenContent avoidsKeyboard>{branchContent}</ScreenContent>
    </View>
  );
}
