import { useAtom, useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import {
  applyIssueContinuations,
  groupIssues,
  holdIssuePages,
  issueFilterScopes,
  issueOrder,
  issueProjectChoiceKey,
  issueProjectChoices,
  createIssuePageRereader,
  type EnvironmentIssueEntry,
  type HeldIssuePage,
} from "@supaterm/client-runtime/issue-list";
import { issueTrackerDetailText } from "@supaterm/client-runtime/state/issue-trackers";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import type {
  EnvironmentId,
  IssueInvolvement,
  IssueListCursors,
  IssueListInput,
  IssueListSort,
  IssueListState,
} from "@supaterm/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { use, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useNavigation } from "@react-navigation/native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { usePaneRole } from "../../components/ui/Pane";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useProjects } from "../../state/entities";
import { issueEnvironment, useIssueList } from "../../state/issues";
import { useDebouncedValue } from "../../state/queries";
import { environmentPresentations } from "../../state/presentation";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import { useProjectsInSidebarOrder } from "../home/projects-in-sidebar-order";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { isSelectedIssueRow, issueParamsKey } from "./issueParams";
import { IssueListRow } from "./IssueListRow";
import type { WorkspaceFilterMenu } from "../layout/workspace/workspace-filter-menu";
import { SavedViewsMenu } from "../layout/workspace/SavedViewsMenu";
import { issueViewMatches, type IssueSavedViewScope } from "./issueSavedViews";
import { WorkspaceHeaderActions } from "../layout/workspace/WorkspaceHeaderActions";
import { issueListFiltersAtom, issueSearchQuery } from "./issueListFilters";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { type MessageResolver } from "../../i18n/messages";

const DEFAULT_ISSUE_LIST_INPUT = { state: "open", involvement: "all", limit: 50 } as const;
const STATES = {
  open: msg({ context: "issue state" })`Open`,
  closed: msg({ context: "issue state" })`Closed`,
  all: msg("All states"),
} as const satisfies Record<IssueListState, string | Msg>;
const INVOLVEMENT = {
  all: msg({ context: "issue filter" })`Everyone`,
  assigned: msg("Assigned to you"),
  authored: msg("Opened by you"),
  mentioned: msg("Mentioning you"),
} as const satisfies Record<IssueInvolvement, string | Msg>;
const SORTS = {
  updated: msg("Recently updated"),
  created: msg({ context: "sort order" })`Newest`,
} as const satisfies Record<IssueListSort, string | Msg>;

function choices<Value extends string>(
  options: Readonly<Record<Value, string | Msg>>,
  selected: Value,
  resolve: MessageResolver,
  /** Prefixes the ids, for a menu that holds more than one set of choices. */
  field?: string,
) {
  return (Object.entries(options) as Array<[Value, string | Msg]>).map(([id, title]) => ({
    id: field ? `${field}:${id}` : id,
    title: resolve(title),
    state: id === selected ? ("on" as const) : ("off" as const),
  }));
}

const rowKey = (item: EnvironmentIssueEntry) =>
  issueParamsKey({
    environmentId: item.environmentId,
    projectId: item.projectId,
    host: item.host,
    scope: item.scope,
    issueKey: item.key,
  });

export function IssuesScreen(
  props: {
    readonly sidebar?: boolean;
    readonly selectedIssueKey?: string | null;
    readonly renderFrame?: IssuesFrameRender;
  } = {},
) {
  const gt = useGT();
  const messages = useMessages();
  const primaryColumn = use(NativePrimaryColumnContext);
  const workspace = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.tabs.issues)!;
  const { environments } = useWorkspaceState();
  // Without providers, so a provider status check does not re-render the list.
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const projects = useProjects();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  // UIKit insets the list by its column's safe area, which this context can report as 0.
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const bottomSafeArea =
    Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const listRef = useRef<LegendListRef>(null);
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("issues"));
  useSearchScrollRestoration(tab.searchMode, () => {
    void listRef.current?.scrollToOffset({
      offset: tab.scrollOffset - contentTopInset,
      animated: false,
    });
  });
  const debouncedQuery = useDebouncedValue(issueSearchQuery(tab.query), 300);
  const query = tab.searchMode === "resting" ? "" : debouncedQuery;
  const [state, setState] = useState<IssueListState>("open");
  const [involvement, setInvolvement] = useState<IssueInvolvement>("all");
  const project = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences) ? (preferences.value.issueProjectFilter ?? null) : null,
  );
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const saveViewProject = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const navigation = useNavigation();
  const [{ labels, assignee }, setFilters] = useAtom(issueListFiltersAtom);
  const filterRevision = useRef(0);
  const [sort, setSort] = useState<IssueListSort>("updated");
  const listInput: IssueListInput = {
    ...DEFAULT_ISSUE_LIST_INPUT,
    state,
    involvement,
    ...(project === null ? {} : { projectId: project.projectId }),
    ...(query ? { query } : {}),
    ...(labels.length > 0 ? { labels } : {}),
    ...(assignee === null ? {} : { assignee: assignee.login }),
    ...(sort === "updated" ? {} : { sort }),
  };
  const capable = environments.filter(
    (environment) =>
      configs.get(environment.environmentId)?.environment.capabilities.issues === true,
  );
  const connected = capable.filter((environment) => environment.connectionState === "connected");
  const scopedConnected =
    project === null
      ? connected
      : connected.filter((environment) => environment.environmentId === project.environmentId);
  const hasIssueSource =
    scopedConnected.length > 0 ||
    (project !== null &&
      connected.length > 0 &&
      !capable.some((environment) => environment.environmentId === project.environmentId));
  const targets = scopedConnected
    .map((environment) => ({ environmentId: environment.environmentId, input: listInput }))
    .sort((left, right) => left.environmentId.localeCompare(right.environmentId));
  const list = useIssueList(targets);

  const [pagesAtom] = useState(() =>
    Atom.make<ReadonlyMap<EnvironmentId, HeldIssuePage>>(new Map()),
  );
  const [pages, setPages] = useAtom(pagesAtom);
  const listKey = JSON.stringify(targets);
  const held = holdIssuePages(list.answers, pages, listKey);
  const activeListKey = useRef<string | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Tracks which listing is mounted when a continuation settles.
  useLayoutEffect(() => {
    activeListKey.current = listKey;
    return () => {
      activeListKey.current = null;
    };
  }, [listKey]);
  const loadPage = useAtomCommand(issueEnvironment.listPage, { reportFailure: false });
  const readPage = async (environmentId: EnvironmentId, cursors: IssueListCursors) => {
    const result = await loadPage({ environmentId, input: { ...listInput, cursors } });
    if (!AsyncResult.isFailure(result)) return result.value;
    const failure = squashAtomCommandFailure(result);
    return {
      failure: failure instanceof Error ? failure.message : messages(msg("The next page failed.")),
    };
  };
  const [rereadPages] = useState(createIssuePageRereader);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- A refreshed first page reads the pages "Load more" had reached again from the server, so they show what changed.
  useEffect(() => {
    rereadPages(held, readPage, (environmentId, next) =>
      setPages((current) => new Map(current).set(environmentId, next)),
    );
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const loading = useRef(false);
  const continuable = [...held].filter(
    ([, page]) => page.rereading === null && Object.keys(page.nextCursors).length > 0,
  );
  const moreFailure = [...held.values()].find((page) => page.moreFailure)?.moreFailure ?? null;
  const needsRetry = continuable.some(([, page]) => page.moreFailed);
  const loadMore = async (retry = false) => {
    // With nothing to continue, the spinner and new pages would only re-fire onEndReached forever.
    if (loading.current || continuable.length === 0 || (needsRetry && !retry)) return;
    loading.current = true;
    setLoadingMore(true);
    const loaded = await Promise.all(
      continuable.map(async ([environmentId, page]) => ({
        environmentId,
        page,
        result: await readPage(environmentId, page.nextCursors),
      })),
    );
    loading.current = false;
    setLoadingMore(false);
    if (activeListKey.current !== listKey) return;
    setPages((current) => applyIssueContinuations(current, list.readAnswers(), listKey, loaded));
  };

  const scopedProjects =
    project === null
      ? projects
      : projects.filter(
          (candidate) =>
            candidate.environmentId === project.environmentId && candidate.id === project.projectId,
        );
  const groups = groupIssues(held, query, scopedProjects, sort);
  const entries = groups.flatMap((group) => group.rows).sort(issueOrder(sort));
  const filterScopes = issueFilterScopes(held, scopedProjects);
  const orderedProjects = useProjectsInSidebarOrder(
    issueProjectChoices(projects, {
      environmentLabels: new Map(
        environments.map((environment) => [
          environment.environmentId,
          environment.environmentLabel,
        ]),
      ),
      servesIssues: (id) => configs.get(id)?.environment.capabilities.issues === true,
      selected: project,
    }),
  );
  const selectedProject =
    project === null
      ? undefined
      : orderedProjects.find(
          (candidate) =>
            candidate.environmentId === project.environmentId && candidate.id === project.projectId,
        );
  const notices = [
    // An environment that failed while another answered: its issues are missing from the rows.
    ...(entries.length > 0 && list.error ? [list.error] : []),
    ...groups.flatMap((group) => [
      ...(group.tracker.configured
        ? []
        : [
            `${group.tracker.host}: ${group.tracker.detail === null ? gt`This tracker cannot be read.` : issueTrackerDetailText(group.tracker.detail, messages)}`,
          ]),
      ...group.errors.map((error) => `${error.projectTitle}: ${error.message}`),
    ]),
  ];

  const paneRole = usePaneRole();
  const sidebar = props.sidebar === true || (primaryColumn !== null && paneRole === "sidebar");
  const selectedKey = props.selectedIssueKey ?? primaryColumn?.selectedIssueKey;
  const selectDetail = useSelectWorkspaceDetail();
  const selectIssue = (item: EnvironmentIssueEntry) => {
    Keyboard.dismiss();
    selectDetail({
      name: "Issue",
      params: {
        environmentId: String(item.environmentId),
        projectId: String(item.projectId),
        tracker: item.tracker,
        host: item.host,
        scope: item.scope,
        issueKey: item.key,
        initialSummary: item,
      },
    });
  };
  const scrollToTop = () =>
    void listRef.current?.scrollToOffset({ offset: -contentTopInset, animated: false });

  const customized =
    state !== "open" ||
    involvement !== "all" ||
    project !== null ||
    sort !== "updated" ||
    labels.length > 0 ||
    assignee !== null;
  // One filter menu in the header holds every filter, as the pull request list's does.
  const filterMenu: WorkspaceFilterMenu = {
    title: messages(STATES[state]),
    accessibilityLabel: gt`Filter issues`,
    actions: [
      {
        id: "state",
        title: gt({ context: "issue state filter" })`State`,
        subactions: choices(STATES, state, messages, "state"),
      },
      {
        id: "involvement",
        title: gt`Involvement`,
        subactions: choices(INVOLVEMENT, involvement, messages, "involvement"),
      },
      {
        id: "project",
        title: selectedProject?.title ?? gt({ context: "filter menu" })`Project`,
        subactions: [
          { id: "project:all", title: gt`All projects`, state: project === null ? "on" : "off" },
          ...orderedProjects.map((candidate) => ({
            id: `project:${issueProjectChoiceKey(candidate.environmentId, candidate.id)}`,
            title: candidate.title,
            state: candidate === selectedProject ? ("on" as const) : ("off" as const),
          })),
        ],
      },
      {
        id: "labels",
        title: labels.length === 0 ? gt`Labels…` : gt`Labels (${{ count: labels.length }})…`,
      },
      {
        id: "assignee",
        title:
          assignee === null
            ? gt`Assignee…`
            : gt`Assignee: ${{ name: assignee.name ?? assignee.login }}…`,
      },
      {
        id: "sort",
        title: gt({ context: "noun, sort order menu" })`Sort`,
        subactions: choices(SORTS, sort, messages, "sort"),
      },
      { id: "reset", title: gt`Reset filters`, attributes: { disabled: !customized } },
    ],
    onPressAction: ({ nativeEvent }) => {
      const id = nativeEvent.event;
      const colon = id.indexOf(":");
      const field = colon === -1 ? id : id.slice(0, colon);
      if (field !== "labels" && field !== "assignee") filterRevision.current++;
      const value = colon === -1 ? "" : id.slice(colon + 1);
      if (field === "project") {
        const chosen = orderedProjects.find(
          (candidate) => issueProjectChoiceKey(candidate.environmentId, candidate.id) === value,
        );
        if (!chosen && value !== "all") return;
        void savePreferences({
          issueProjectFilter: chosen
            ? { environmentId: chosen.environmentId, projectId: chosen.id }
            : null,
        });
      }
      if (field === "state") setState(value as IssueListState);
      if (field === "involvement") setInvolvement(value as IssueInvolvement);
      if (field === "sort") setSort(value as IssueListSort);
      if (field === "labels" || field === "assignee")
        navigation.navigate("IssueFilterSearch", { kind: field, scopes: filterScopes });
      if (field === "reset") {
        if (project !== null) void savePreferences({ issueProjectFilter: null });
        setState("open");
        setInvolvement("all");
        setSort("updated");
        setFilters({ labels: [], assignee: null });
      }
      if (field !== "labels" && field !== "assignee") scrollToTop();
    },
    customized,
  };

  const content = (
    <View className={sidebar ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
      <LegendList
        ref={listRef}
        data={entries}
        extraData={selectedKey}
        keyExtractor={rowKey}
        estimatedItemSize={84}
        drawDistance={1_000}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={list.isPending && list.answers.length > 0}
            onRefresh={list.refresh}
            // The list already accounts for the navigation header in its content inset.
            progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
          />
        }
        alwaysBounceVertical
        showsVerticalScrollIndicator={Platform.OS !== "android"}
        recycleItems
        renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
        contentInsetAdjustmentBehavior="never"
        contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
        initialScrollOffset={
          initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
        }
        contentContainerStyle={{
          paddingBottom: Math.max(bottomSafeArea, workspace.bottomClearance),
        }}
        onScroll={(event) => {
          workspace.recordScrollOffset(
            "issues",
            Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
          );
        }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <IssueListRow
            item={item}
            onSelect={selectIssue}
            selected={isSelectedIssueRow(selectedKey, item)}
            sidebar={sidebar}
          />
        )}
        ListHeaderComponentStyle={{ zIndex: 1 }}
        ListHeaderComponent={
          <>
            <View className="items-start px-4">
              <SavedViewsMenu<IssueSavedViewScope>
                read={(preferences) => preferences.issueSavedViews}
                write={(issueSavedViews) => ({ issueSavedViews })}
                list="issue"
                suggestedName={involvement === "assigned" ? gt`Issues Assigned to Me` : ""}
                matches={issueViewMatches}
                scope={{
                  query: tab.searchMode === "resting" ? "" : tab.query,
                  state,
                  involvement,
                  sort,
                  labels,
                  assignee,
                  projectId: project?.projectId,
                  projectEnvironmentId: project?.environmentId,
                }}
                unavailable={(view) => {
                  if (view.projectId === undefined && view.projectEnvironmentId === undefined)
                    return;
                  if (
                    !environments.some((item) => item.environmentId === view.projectEnvironmentId)
                  )
                    return gt`Environment unavailable`;
                  if (
                    !projects.some(
                      (item) =>
                        item.id === view.projectId &&
                        item.environmentId === view.projectEnvironmentId,
                    )
                  )
                    return gt`Project unavailable`;
                }}
                onApply={async (view) => {
                  const revision = filterRevision.current;
                  const result = await saveViewProject({
                    issueProjectFilter:
                      view.projectId !== undefined && view.projectEnvironmentId !== undefined
                        ? { environmentId: view.projectEnvironmentId, projectId: view.projectId }
                        : null,
                  });
                  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
                  if (revision !== filterRevision.current) return;
                  setState(view.state);
                  setInvolvement(view.involvement);
                  setSort(view.sort);
                  setFilters((current) =>
                    current.labels === labels && current.assignee === assignee
                      ? { labels: view.labels, assignee: view.assignee }
                      : current,
                  );
                  const applied = workspace.dispatch({
                    type: "applyView",
                    tab: "issues",
                    query: view.query,
                    previous: tab,
                  });
                  if (applied) scrollToTop();
                }}
              />
            </View>
            {notices.map((notice) => (
              <Text key={notice} selectable className="px-4 py-1.5 text-sm text-foreground-muted">
                {notice}
              </Text>
            ))}
          </>
        }
        ListFooterComponent={
          loadingMore ? (
            <View className="items-center py-5">
              <AppActivityIndicator
                colorClassName="accent-icon"
                accessibilityLabel={gt`Loading more issues`}
              />
            </View>
          ) : needsRetry ? (
            <View className="items-center gap-2 px-8 py-4">
              {moreFailure ? (
                <Text className="text-xs text-foreground-muted">{moreFailure}</Text>
              ) : null}
              <Button
                label={gt`Try again`}
                accessibilityLabel={gt`Retry loading more issues`}
                onPress={() => void loadMore(true)}
              />
            </View>
          ) : continuable.length > 0 ? (
            // A filtered page can be too short to scroll, which leaves nothing to reach the end of.
            <View className="items-center py-4">
              <Button
                label={gt`Load more`}
                accessibilityLabel={gt`Load more issues`}
                onPress={() => void loadMore()}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          list.isPending && list.answers.length === 0 ? (
            <View className="items-center py-12">
              <AppActivityIndicator colorClassName="accent-icon" />
            </View>
          ) : (
            <View className="px-8 py-12">
              <EmptyState
                title={
                  list.error
                    ? gt`Couldn't load issues`
                    : hasIssueSource
                      ? query && scopedConnected.length > 0
                        ? gt`No results`
                        : gt`No matching issues`
                      : capable.length > 0
                        ? gt`Environment offline`
                        : environments.length > 0
                          ? gt`Issues unavailable`
                          : gt`Connect an environment`
                }
                detail={
                  list.error ??
                  (hasIssueSource
                    ? gt`Issues from your environments' projects appear here.`
                    : capable.length > 0
                      ? gt`Reconnect to load issues.`
                      : environments.length > 0
                        ? gt`Update the environment's Supaterm server to browse issues.`
                        : gt`Add an environment in Settings to browse its issues.`)
                }
                variant="plain"
              />
            </View>
          )
        }
      />
      {Platform.OS === "ios" ? <WorkspaceHeaderActions filterMenu={filterMenu} /> : null}
    </View>
  );
  return props.renderFrame ? (
    <IssuesFrame render={props.renderFrame} filters={filterMenu} list={content} />
  ) : (
    content
  );
}

type IssuesFrameRender = (filters: WorkspaceFilterMenu, list: ReactNode) => ReactNode;

// Rendered as an element so the menu's press handler, which scrolls the list, is not called in render.
function IssuesFrame(props: {
  readonly render: IssuesFrameRender;
  readonly filters: WorkspaceFilterMenu;
  readonly list: ReactNode;
}) {
  return props.render(props.filters, props.list);
}
