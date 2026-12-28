import { addMessageReference, selectedThreadKey } from "../../state/messageReference";
import { useNavigationState } from "@react-navigation/native";
import {
  parsePullRequestAnchor,
  pullRequestAnchorMatchesUrl,
  pullRequestLinkCommit,
  resolvePullRequestReviewAnchor,
} from "@supaterm/shared/pullRequestAnchor";
import { pullRequestArtifactDocument } from "@supaterm/shared/pullRequestArtifact";
import { WebView } from "react-native-webview";
import { usePullRequestToolbarHeight } from "./usePullRequestToolbarHeight";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { pullRequestTabOffset } from "./pullRequestTabScroll";
import { PullRequestGuideContent } from "./guide/PullRequestGuideScreen";
import { useReviewGuidesEnabled } from "./guide/useReviewGuide";
import { filterPullRequestActivity, type ActivityFilter } from "./pullRequestActivityFilter";
import { PullRequestActivityFilters } from "./PullRequestActivityFilters";
import { usePullRequestActivityFilter } from "./usePullRequestActivityFilter";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import Animated from "react-native-reanimated";
import {
  PR_ROW_LAYOUT,
  PR_ROW_ENTER,
  PR_ROW_EXIT,
  PR_POSITION_LAYOUT,
} from "./pullRequestAnimations";
import { canPerformPullRequestAction } from "@supaterm/client-runtime/pull-request-actions";
import { updatedAgo } from "@supaterm/client-runtime/relative-time";
import { openOnProviderLabel, PR_ACTION_ICONS, pullRequestActionLabel } from "./pullRequestActions";
import * as Clipboard from "expo-clipboard";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { usePullRequestDescription } from "./usePullRequestDescription";
import { usePullRequestAction } from "./usePullRequestAction";
import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  pullRequestArtifactPage,
  type PullRequestArtifactPage,
  type PullRequestArtifactSelection,
} from "@supaterm/client-runtime/state/pull-requests";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { pullRequestReferenceHostTarget } from "@supaterm/client-runtime/change-request-links";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { workflowRunsAboutPullRequest } from "@supaterm/client-runtime/workflows";
import { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  pullRequestConversationThreads,
  type PullRequestDetail,
  type PullRequestListEntry,
  type PullRequestSummary,
} from "@supaterm/contracts/pullRequest";
import { PullRequestOverviewLoading } from "./PullRequestOverviewLoading";
import { copyPullRequestLink, sharePullRequestLink } from "./pullRequestLink";
import { pullRequestStatus } from "./pullRequestStatus";
import { use, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { AppBar, type AppBarMenu } from "../../components/ui/AppBar";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { RelativeTime } from "../../components/RelativeTime";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { usePullRequestLiveChecks } from "./usePullRequestLiveChecks";
import { pullRequestLabelColor } from "./pullRequestList";
import { PullRequestReactions } from "./PullRequestReactions";
import { composerPullRequests } from "../../state/pull-requests";
import { useProject } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import { pullRequestTimelineRows } from "./PullRequestTimeline";
import {
  PullRequestActionToolbar,
  PullRequestCardGroup,
  PullRequestCardRow,
  usePullRequestVerticalControls,
} from "./PullRequestControls";
import {
  pullRequestParams,
  pullRequestTarget as requestTarget,
  type PullRequestParams,
} from "./usePullRequestDiff";
import {
  PullRequestAvatar,
  PullRequestDiffStats,
  PullRequestReadStatus,
} from "./PullRequestPresentation";
import { usePullRequestFilesSection } from "./PullRequestFiles";
import { usePullRequestMaintainerEdits } from "./usePullRequestMaintainerEdits";
import { PullRequestDescription } from "./PullRequestDescription";
import { PullRequestMediaVisibleContext } from "./PullRequestMedia";
import { PullRequestMarkdown, PullRequestMarkdownRepository } from "./PullRequestMarkdown";
import {
  PullRequestStatusMenu,
  PullRequestChecksRow,
  PullRequestBranchRow,
  PullRequestReviewersRow,
} from "./PullRequestStatusRows";
import { PullRequestMergeControls } from "./PullRequestMergeControls";
import { PullRequestStackCard } from "./PullRequestStackCard";
import { usePullRequestStack, type PullRequestStackState } from "./usePullRequestStack";
import { usePullRequestEnvironmentFallback } from "./usePullRequestEnvironmentFallback";
import {
  isPullRequestNotFound,
  pullRequestAuthenticationSettingsProvider,
  sourceControlClients,
} from "@supaterm/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { WorkflowRunsAbout } from "../workflows/WorkflowRunsAbout";
import { T, useGT, useMessages, plural, part, select } from "gt-react-native";

function usePullRequestActivityRows(
  params: PullRequestParams,
  filter: ActivityFilter,
  provider: PullRequestDetail["provider"] | undefined,
  permissions: ReturnType<typeof usePullRequestPermissions>,
) {
  const navigation = useNavigation();
  const messages = useMessages();
  const result = useEnvironmentQuery(composerPullRequests.activity(requestTarget(params)));
  const filtered =
    result.data && provider ? filterPullRequestActivity(result.data, filter, provider) : null;
  const rows = (() => {
    if (!filtered) return [];
    const rows = pullRequestTimelineRows(
      filtered.activity,
      params,
      navigation,
      { permissions, onChanged: result.refresh, provider },
      filter.newestFirst,
      messages,
    );
    if (!rows.length)
      rows.push({
        key: "empty",
        date: "",
        content: (
          <Text className="py-6 text-sm text-foreground-muted">
            <T>No activity matches these filters.</T>
          </Text>
        ),
      });
    return rows;
  })();
  const location = parsePullRequestAnchor(params.navigationUrl);
  const anchor =
    location?.kind !== "timeline"
      ? null
      : result.data
        ? resolvePullRequestReviewAnchor(
            location.anchor,
            result.data.comments,
            result.data.reviewThreads,
          )
        : location.anchor;
  const targetComment = anchor
    ? result.data?.comments.find((comment) => pullRequestAnchorMatchesUrl(anchor, comment.url))
    : null;
  const targetThread = anchor
    ? result.data &&
      pullRequestConversationThreads(result.data).find((thread) =>
        thread.comments.some((comment) => pullRequestAnchorMatchesUrl(anchor, comment.url)),
      )
    : null;
  const targetKey = targetThread
    ? `discussion:${targetThread.id}`
    : targetComment
      ? `comment:${targetComment.id}`
      : null;
  return {
    rows,
    targetKey,
    targetThread,
    hiddenCount: filtered?.hiddenCount ?? 0,
    pending: result.isPending && !result.data,
    error: result.error,
  };
}

function PullRequestIdentity(props: {
  readonly pr: PullRequestDetail | PullRequestListEntry | PullRequestSummary;
  readonly params: PullRequestParams;
}) {
  const gt = useGT();
  const { pr } = props;
  const messages = useMessages();
  const status = pullRequestStatus({ state: pr.state, isDraft: pr.isDraft === true }, messages);
  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center gap-2">
        {"capabilities" in pr ? (
          <PullRequestStatusMenu pr={pr} params={props.params} />
        ) : (
          <View className="min-h-8 flex-row items-center gap-1.5">
            <SymbolView name={status.icon} size={14} tintColorClassName={status.tint} />
            <Text className={`text-xs font-supaterm-medium ${status.text}`}>{status.label}</Text>
          </View>
        )}
        <PullRequestDiffStats additions={pr.additions ?? 0} deletions={pr.deletions ?? 0} compact />
        {"changedFiles" in pr && pr.changedFiles !== undefined ? (
          <Text className="text-2xs text-foreground-muted">
            {gt`${plural(
              { count: pr.changedFiles },
              {
                one: part`${{ count: pr.changedFiles }} file`,
                other: part`${{ count: pr.changedFiles }} files`,
              },
            )}`}
          </Text>
        ) : (
          <View className="h-3 w-12 rounded bg-subtle-strong" />
        )}
      </View>
      <Text selectable className="text-xl font-supaterm-bold leading-7">
        {pr.title}
      </Text>
      <View className="flex-row items-center gap-2">
        <PullRequestAvatar actor={pr.author ?? null} size={20} />
        <Text className="min-w-0 flex-1 text-xs font-supaterm-medium" numberOfLines={1}>
          {pr.author?.login ?? gt`Unknown author`}
        </Text>
        <Text className="shrink text-right text-2xs text-foreground-muted" numberOfLines={1}>
          <RelativeTime timestamp={pr.updatedAt} sentence={updatedAgo} />
        </Text>
      </View>
      <View className="flex-row items-start gap-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Copy base branch ${{ branch: pr.baseBranch }}`}
          onPress={() => void Clipboard.setStringAsync(pr.baseBranch)}
          className="max-w-[50%] active:opacity-70"
          hitSlop={8}
        >
          <Text className="font-mono text-2xs text-foreground-muted">{pr.baseBranch}</Text>
        </Pressable>
        <View className="pt-0.5">
          <SymbolView name="arrow.left" size={11} tintColorClassName="accent-icon-muted" />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Copy head branch ${{ branch: pr.headBranch }}`}
          onPress={() => void Clipboard.setStringAsync(pr.headBranch)}
          className="min-w-0 shrink active:opacity-70"
          hitSlop={8}
        >
          <Text className="font-mono text-2xs text-foreground-muted">{pr.headBranch}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PullRequestLabels(props: {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const connected = usePullRequestConnected(props.params.environmentId);
  const canWrite = useAtomValue(
    composerPullRequests.setLabels.permissionAtom(requestTarget(props.params).environmentId),
  );
  const editable =
    connected &&
    canWrite &&
    props.pr.capabilities.labels === true &&
    props.pr.viewerPermissions.labels !== false;
  if (!props.pr.labels.length && !editable) return null;
  return (
    <Animated.View layout={PR_ROW_LAYOUT} className="flex-row flex-wrap items-center gap-2">
      {props.pr.labels.map((label) => {
        const color = pullRequestLabelColor(label.color);
        // Tinted like the list row's label pills, at the overview's chip size.
        return (
          <View
            key={label.name}
            className="max-w-full flex-row items-center gap-1.5 rounded-2xl bg-grouped-card px-3 py-1"
            style={color ? { backgroundColor: `${color}20` } : undefined}
          >
            {color ? (
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
            ) : null}
            <Text textRole="caption" className="shrink text-foreground-muted" numberOfLines={1}>
              {label.name}
            </Text>
          </View>
        );
      })}
      {editable ? (
        <View className="-my-2.5">
          <Chip
            label={
              props.pr.labels.length ? gt({ context: "verb, edit labels" })`Edit` : gt`Add labels`
            }
            icon="tag"
            size="small"
            accessibilityLabel={gt`Edit labels`}
            onPress={() => navigation.navigate("PullRequestLabels", props.params)}
          />
        </View>
      ) : null}
    </Animated.View>
  );
}

function PullRequestOverview(props: {
  readonly pr: PullRequestDetail;
  readonly description: ReturnType<typeof usePullRequestDescription>;
  readonly params: PullRequestParams;
  readonly stack: PullRequestStackState;
  readonly onDescriptionLayout: (y: number) => void;
  readonly onDescriptionCollapse: () => void;
  readonly descriptionExpanded: boolean;
  readonly onDescriptionExpandedChange: (expanded: boolean) => void;
}) {
  const { pr } = props;
  return (
    <View className="gap-5">
      <PullRequestStackCard params={props.params} state={props.stack} />
      <PullRequestCardGroup>
        <PullRequestChecksRow pr={pr} params={props.params} />
        <PullRequestReviewersRow pr={pr} params={props.params} />
        <Animated.View layout={PR_ROW_LAYOUT}>
          <PullRequestBranchRow pr={pr} params={props.params} />
        </Animated.View>
        <Animated.View layout={PR_ROW_LAYOUT}>
          <PullRequestMergeControls pr={pr} params={props.params} stack={props.stack} />
        </Animated.View>
      </PullRequestCardGroup>
      <PullRequestLabels pr={pr} params={props.params} />
      <Animated.View
        layout={PR_POSITION_LAYOUT}
        onLayout={(event) => props.onDescriptionLayout(event.nativeEvent.layout.y)}
      >
        <PullRequestDescription
          markdown={props.description.body}
          onTaskListChange={props.description.toggleTask}
          collapse={{
            expanded: props.descriptionExpanded,
            onExpandedChange: props.onDescriptionExpandedChange,
            onCollapse: props.onDescriptionCollapse,
          }}
          footer={<PullRequestReactions params={props.params} />}
        />
      </Animated.View>
      <WorkflowRunsAbout
        item={workflowRunsAboutPullRequest(
          {
            projectId: ProjectId.make(props.params.projectId),
            repository: props.params.repository,
            number: props.params.number,
            host: props.params.host,
          },
          pr.url,
        )}
      />
    </View>
  );
}

function HtmlArtifact({
  target,
  number,
  updatedAt,
}: {
  target: PullRequestArtifactPage["target"];
  number: number;
  updatedAt: string;
}) {
  const gt = useGT();
  const [approved, setApproved] = useState<string | null>(null);
  const { data, error } = useEnvironmentQuery(
    composerPullRequests.artifacts({
      ...target,
      input: { ...target.input, html: { number, updatedAt } },
    }),
  );
  const html = data?.html;
  if (html === undefined) {
    return error || data ? (
      <Text className="text-sm text-foreground-muted">{error ?? gt`Preview unavailable`}</Text>
    ) : (
      <AppActivityIndicator />
    );
  }
  const preview = approved === html;
  return (
    <>
      <SegmentedControl
        options={[
          { value: "source", label: gt({ context: "file view mode, raw source text" })`Source` },
          { value: "preview", label: gt({ context: "file view mode" })`Preview` },
        ]}
        selected={preview ? "preview" : "source"}
        onSelect={(mode) => setApproved(mode === "preview" ? html : null)}
      />
      <View className="h-96 overflow-hidden rounded-xl">
        <WebView
          key={preview ? "preview" : "source"}
          source={{ html: pullRequestArtifactDocument(html, preview) }}
          javaScriptEnabled={preview}
          allowFileAccess={false}
          incognito={Platform.OS === "ios"}
          cacheEnabled={false}
          nestedScrollEnabled
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={({ url }) =>
            url === "about:blank" || url === "about:srcdoc"
          }
        />
      </View>
    </>
  );
}

function PullRequestArtifacts({
  view,
  onSelect,
}: {
  readonly view: PullRequestArtifactPage;
  readonly onSelect: (selection: PullRequestArtifactSelection) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { url, revision, expanded, target } = view;
  const { page } = target.input;
  const select = (page: number, expanded: number | null) => onSelect({ revision, page, expanded });
  const { data, error, refresh, isPending } = useEnvironmentQuery(
    composerPullRequests.artifacts(target),
  );
  return (
    <View className="gap-3">
      {error ? (
        <PullRequestCardGroup>
          <PullRequestCardRow
            title={gt`Could not load artifacts`}
            detail={error}
            value={gt`Retry`}
            icon="arrow.clockwise"
            onPress={isPending ? undefined : refresh}
            last
          />
        </PullRequestCardGroup>
      ) : !data || !data.items.length ? (
        <Text className="py-6 text-center text-sm text-foreground-muted">
          {data ? gt`No artifacts for this revision` : gt`Loading…`}
        </Text>
      ) : null}
      {data?.items.map((item) => {
        const expandable = item.markdown !== null || item.htmlUpdatedAt !== undefined;
        const open = expandable && expanded === item.number;
        const artifactUrl = `${url}/${item.number}`;
        const openLink = () => void tryOpenExternalUrl(artifactUrl, "pull-request");
        return (
          <PullRequestCardGroup key={item.number}>
            <PullRequestCardRow
              title={item.name}
              icon={expandable ? "doc.text" : "arrow.up.right"}
              detail={[item.author && `@${item.author}`, item.commitSha?.slice(0, 7)]
                .filter(Boolean)
                .join(" · ")}
              expanded={expandable ? open : undefined}
              onPress={expandable ? () => select(page, open ? null : item.number) : openLink}
              last={!open}
            />
            {open ? (
              <View className="gap-3 p-4">
                {item.htmlUpdatedAt !== undefined ? (
                  <HtmlArtifact
                    key={item.htmlUpdatedAt}
                    target={target}
                    number={item.number}
                    updatedAt={item.htmlUpdatedAt}
                  />
                ) : item.markdown !== null ? (
                  <PullRequestMarkdown markdown={item.markdown} artifactUrl={artifactUrl} />
                ) : null}
                <Button
                  label={openOnProviderLabel(view.provider, messages)}
                  tone="text"
                  icon="arrow.up.right"
                  onPress={openLink}
                />
              </View>
            ) : null}
          </PullRequestCardGroup>
        );
      })}
      {page > 1 || data?.hasNextPage ? (
        <View className="flex-row justify-between">
          <Button
            label={gt`Previous`}
            disabled={page === 1}
            onPress={() => select(page - 1, null)}
          />
          <Button
            label={gt({ context: "pagination" })`Next`}
            disabled={!data?.hasNextPage}
            onPress={() => select(page + 1, null)}
          />
        </View>
      ) : null}
    </View>
  );
}

const NO_TAB_ROWS: ReadonlyArray<{ readonly key: string; readonly content: ReactNode }> = [];

export function PullRequestRouteScreen({ route }: StaticScreenProps<PullRequestParams>) {
  const gt = useGT();
  const messages = useMessages();
  const returnToList = useAndroidWorkspaceBack();
  const { layout } = useAdaptiveWorkspaceLayout();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [toolbarHeight, setToolbarHeight] = usePullRequestToolbarHeight(insets.bottom);
  const contentTopInset = useContentTopInset();
  // Only iOS lists run under the bottom safe area; Android's floating toolbar pads its own.
  const contentBottomInset = Platform.OS === "ios" ? insets.bottom : 0;
  // A link's query lands on this route; only the pull request's own fields go further.
  const params = useMemo(() => pullRequestParams(route.params), [route.params]);
  usePullRequestEnvironmentFallback(params);
  const connected = usePullRequestConnected(params.environmentId);
  const [chosenSection, setSection] = useState<"overview" | "artifacts" | "activity" | "guide">(
    () => {
      const kind = parsePullRequestAnchor(params.navigationUrl, false)?.kind;
      return kind === "timeline" || kind === "commits" ? "activity" : "overview";
    },
  );
  const requestedSection = useRef(chosenSection);
  const [listAnimationsReady, setListAnimationsReady] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const filesContent = usePullRequestFilesSection(params);
  const target = useMemo(() => requestTarget(params), [params]);
  const detailAtom = composerPullRequests.detail(target);
  const result = useEnvironmentQuery(detailAtom);
  const settingsProvider = pullRequestAuthenticationSettingsProvider(result.failure);
  const pullRefresh = usePullToRefresh(detailAtom);
  const { refresh: refreshDetail } = result;
  useFocusEffect(refreshDetail);
  const pr = usePullRequestLiveChecks(params, result.data);
  const summary = params.initialSummary;
  const identity = pr ?? summary;
  const [pickedArtifact, setPickedArtifact] = useState<PullRequestArtifactSelection | null>(null);
  const artifacts = useMemo(
    () => pullRequestArtifactPage(target, result.data, pickedArtifact),
    [target, result.data, pickedArtifact],
  );
  const guidesEnabled = useReviewGuidesEnabled(params);
  // The guide tab goes away while guides are off and overview stands in. The pick is kept, so
  // guides coming back (a settings reload, a reconnect) return to the guide the user chose.
  const shown = (tab: typeof chosenSection) =>
    (tab === "guide" && !guidesEnabled) || (tab === "artifacts" && !artifacts) ? "overview" : tab;
  const section = shown(chosenSection);
  const activity = usePullRequestActivityFilter(parsePullRequestAnchor(params.navigationUrl)?.kind);
  const activityFilter = activity.filter;
  const project = useProject(
    scopeProjectRef(EnvironmentId.make(params.environmentId), ProjectId.make(params.projectId)),
  );
  const repositoryIdentity = project?.repositoryIdentity;
  const fallback = pullRequestReferenceHostTarget(params, repositoryIdentity);
  const permissions = usePullRequestPermissions(params, pr);
  const activityContent = usePullRequestActivityRows(
    params,
    activityFilter,
    identity?.provider ?? repositoryIdentity?.provider,
    permissions,
  );
  const scrollOffsets = useRef<Record<string, number>>({});
  // The offset of the tab last shown, and which tab that was: a tab standing in for a hidden guide
  // has its own offset, which only its next scroll would record here.
  const currentScrollOffset = useRef<{ tab: typeof section; offset: number }>({
    tab: "overview",
    offset: -contentTopInset,
  });
  const bodyY = useRef(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const scrollViews = useRef<Partial<Record<typeof section, LegendListRef | null>>>({});
  const artifactRestoreOffset = useRef(0);
  // AnimatedLegendList re-attaches its handle and sets state whenever its ref changes,
  // so an inline ref in the tab map loops the screen into "Maximum update depth exceeded".
  const [listRefs] = useState(() => {
    const listRef = (tab: typeof section) => (list: LegendListRef | null) => {
      scrollViews.current[tab] = list;
    };
    return {
      overview: listRef("overview"),
      artifacts: listRef("artifacts"),
      guide: listRef("guide"),
      activity: listRef("activity"),
    };
  });
  const linkKey = `${params.navigationUrl}:${params.navigationId ?? 0}`;
  const followedLink = useRef<string | null>(null);
  const selectSection = (next: typeof section) => {
    // A tab picked while a link waits for the pull request wins over it.
    followedLink.current = linkKey;
    const from = shown(requestedSection.current);
    requestedSection.current = next;
    setSection(next);
    if (next === section) return;
    const current =
      currentScrollOffset.current.tab === from
        ? currentScrollOffset.current.offset
        : (scrollOffsets.current[from] ?? -contentTopInset);
    scrollOffsets.current[section] = current;
    const headerEnd = Math.max(-contentTopInset, bodyY.current - contentTopInset);
    const offset = pullRequestTabOffset(current, scrollOffsets.current[next], headerEnd);
    scrollOffsets.current[next] = offset;
    currentScrollOffset.current = { tab: next, offset };
    if (next === "artifacts") artifactRestoreOffset.current = offset;
    else scrollViews.current[next]?.scrollToOffset({ offset, animated: false });
  };
  const followLink = useEffectEvent(() => {
    const target = parsePullRequestAnchor(params.navigationUrl, !pr || !!artifacts);
    // Only the loaded pull request says whether it has an Artifacts tab.
    if (followedLink.current === linkKey || (target?.kind === "artifacts" && !pr)) return;
    followedLink.current = linkKey;
    if (target?.kind === "diff" || target?.kind === "code") {
      const commit = pullRequestLinkCommit(params.navigationUrl);
      navigation.navigate("PullRequestFile", {
        ...params,
        path: "",
        ...(commit ? { commit } : {}),
      });
    } else if (target?.kind === "timeline") {
      selectSection("activity");
      activity.showTimeline();
    } else if (target?.kind === "commits") {
      selectSection("activity");
      activity.showCommits();
    } else if (target?.kind === "artifacts") {
      selectSection("artifacts");
    } else if (target?.kind === "checks" || target?.kind === "summary") {
      selectSection("overview");
      // Checks and the description head Overview, which a reused screen may have scrolled past.
      scrollViews.current.overview?.scrollToOffset({ offset: -contentTopInset, animated: false });
    }
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a link selects its native PR section or diff even when the route is reused
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- URL navigation selects the PR section and makes its target visible
    followLink();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each clicked URL is a fresh navigation request
  }, [linkKey, !pr]);

  const activityTargetIndex = activityContent.rows.findIndex(
    (row) => row.key === activityContent.targetKey,
  );
  const openedDiscussion = useRef<string | null>(null);
  const positionedActivity = useRef<string | null>(null);
  // Rows above the target measure in after the first jump, so it is held until the user scrolls.
  const heldActivityRow = useRef<number | null>(null);
  const positionActivityRow = (index: number) =>
    void scrollViews.current.activity?.scrollToIndex({
      index,
      viewPosition: 0,
      viewOffset: contentTopInset + 12,
      animated: false,
    });
  const revealActivity = useEffectEvent(() => {
    const key = `${params.navigationUrl}:${params.navigationId ?? 0}`;
    if (activityContent.targetThread && openedDiscussion.current !== key) {
      openedDiscussion.current = key;
      navigation.navigate("PullRequestDiscussion", {
        ...params,
        discussionId: activityContent.targetThread.id,
      });
      return;
    }
    // Later filter or refresh changes move the row; they must not pull the user back to it.
    if (activityTargetIndex >= 0 && positionedActivity.current !== key) {
      positionedActivity.current = key;
      // Its top sits under the app bar; centering a long comment pushed its start off screen.
      heldActivityRow.current = activityTargetIndex + 1;
      positionActivityRow(activityTargetIndex + 1);
    }
  });
  const targetThreadId = activityContent.targetThread?.id;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- reveals the requested activity once its asynchronous rows arrive
  useEffect(() => {
    revealActivity();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- reruns when activity resolves the URL target, even a thread the filter hides
  }, [params.navigationUrl, params.navigationId, activityTargetIndex, targetThreadId]);
  const tabContent = activityContent;
  const filesY = useRef(0);
  const descriptionY = useRef(0);
  const pendingDescriptionJump = useRef(false);
  const pendingFilesJump = useRef(false);
  const link =
    identity ??
    (fallback.provider && fallback.url
      ? {
          provider: fallback.provider,
          url: fallback.url,
          title: `${params.repository}#${params.number}`,
        }
      : null);
  const definition = sourceControlClients.get(identity?.provider);
  const terminology = definition.changeRequest;
  const description = usePullRequestDescription(params, pr, permissions.canEditChangeRequest);
  const action = usePullRequestAction(params, pr);
  const maintainerEdits = usePullRequestMaintainerEdits(
    params,
    pr,
    permissions.canEditMaintainerEdits,
  );
  const showsDeleteBranch = pr !== null && canPerformPullRequestAction(pr, "delete-branch");
  const stateAction = action.available("close")
    ? "close"
    : action.available("reopen")
      ? "reopen"
      : null;
  const runStateAction = () =>
    stateAction === "close" ? action.confirmClose() : void action.perform("reopen");
  const confirmDeleteBranch = () =>
    pr &&
    action.confirm(
      "delete-branch",
      pullRequestActionLabel("delete-branch", terminology, messages),
      gt`Delete ${{ branch: pr.headBranch }} from ${{ repository: pr.headRepositoryNameWithOwner ?? pr.repository }}? Local branches and worktrees are not changed.`,
    );
  const stack = usePullRequestStack(params, pr);
  const refreshActivity = useAtomRefresh(composerPullRequests.activity(target));
  const refreshGuide = useAtomRefresh(composerPullRequests.reviewGuide(target));
  const registry = use(RegistryContext);
  const refresh = async () => {
    await pullRefresh.onRefresh(async (signal) => {
      await runAtomCommand(
        registry,
        composerPullRequests.invalidate,
        { environmentId: target.environmentId, input: { reference: target.input } },
        { reportFailure: false },
      );
      if (signal.aborted) return;
      if (guidesEnabled) refreshGuide();
      stack.refresh();
      refreshActivity();
      filesContent.refresh();
    });
    if (section !== "artifacts" || !artifacts) return;
    const latest = registry.get(detailAtom);
    if (latest._tag === "Success" && latest.value.headSha === artifacts.target.input.headSha)
      registry.refresh(composerPullRequests.artifacts(artifacts.target));
  };
  const jumpToFiles = () => {
    scrollViews.current.overview?.scrollToIndex({
      index: 0,
      viewPosition: 0,
      viewOffset: -filesY.current,
      animated: true,
    });
    pendingFilesJump.current = false;
  };
  const openFiles = () => {
    if (section === "overview") jumpToFiles();
    else {
      pendingFilesJump.current = true;
      selectSection("overview");
      if (filesY.current > 0) requestAnimationFrame(jumpToFiles);
    }
  };
  const verticalControls = usePullRequestVerticalControls();
  const draftKey = useNavigationState(selectedThreadKey);
  const pullRequestMenu: AppBarMenu = {
    title: gt`${select(
      { term: changeRequestTermKind(terminology) },
      {
        mr: "Merge request",
        cr: "Change request",
        other: "Pull request",
      },
    )} actions`,
    icon: "ellipsis",
    items: [
      ...(permissions.verdicts.length
        ? [
            {
              id: "submit-review",
              title: gt`Submit review`,
              icon: "text.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", {
                  ...params,
                  mode: "review",
                  reviewedHeadSha: pr?.headSha,
                }),
            },
          ]
        : []),
      ...(permissions.canComment
        ? [
            {
              id: "add-comment",
              title: gt`Add comment`,
              icon: "plus.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", { ...params, mode: "comment" }),
            },
          ]
        : []),
      ...(permissions.canEditChangeRequest
        ? [
            {
              id: "edit-title",
              title: gt`Edit title`,
              icon: "pencil",
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "title" }),
            },
            {
              id: "edit-description",
              title: gt`Edit description`,
              icon: "doc.text",
              disabled: description.pending,
              subtitle: description.pending ? gt`Saving…` : undefined,
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "body" }),
            },
          ]
        : []),
      ...(maintainerEdits.visible
        ? [
            {
              id: "maintainer-edits",
              title: gt`Allow edits from maintainers`,
              icon: "pencil",
              selected: maintainerEdits.value,
              disabled: maintainerEdits.saving,
              subtitle: maintainerEdits.subtitle,
              onPress: maintainerEdits.toggle,
            },
          ]
        : []),
      ...(link
        ? [
            {
              id: "open-on-provider",
              title: openOnProviderLabel(link.provider, messages),
              icon: "arrow.up.right",
              onPress: () => void tryOpenExternalUrl(link.url, "pull-request"),
            },
            ...(draftKey
              ? [
                  {
                    id: "add-to-message",
                    title: gt`Add to message`,
                    icon: "plus.bubble",
                    onPress: () =>
                      addMessageReference(
                        draftKey,
                        pr
                          ? {
                              type: "pull-request",
                              pullRequest: {
                                number: pr.number,
                                title: pr.title,
                                url: pr.url,
                                headBranch: pr.headBranch,
                                baseBranch: pr.baseBranch,
                                state: pr.state,
                                isDraft: pr.isDraft,
                              },
                            }
                          : { type: "link", url: link.url, title: "" },
                      ),
                  },
                ]
              : []),
            {
              id: "copy-link",
              title: gt`Copy link`,
              icon: "link",
              onPress: () => copyPullRequestLink(link),
            },
            {
              id: "share",
              title: gt`Share…`,
              icon: "square.and.arrow.up",
              onPress: () => sharePullRequestLink(link),
            },
          ]
        : []),
      ...(stateAction
        ? [
            {
              id: "state",
              title: pullRequestActionLabel(stateAction, terminology, messages),
              icon: PR_ACTION_ICONS[stateAction],
              destructive: stateAction === "close",
              onPress: runStateAction,
            },
          ]
        : []),
      ...(showsDeleteBranch
        ? [
            {
              id: "delete-branch",
              title: pullRequestActionLabel("delete-branch", terminology, messages),
              icon: PR_ACTION_ICONS["delete-branch"],
              destructive: true,
              disabled: !action.available("delete-branch"),
              subtitle: action.busy
                ? gt`Deleting…`
                : connected
                  ? pr.headBranch
                  : gt`Reconnect to delete this branch.`,
              onPress: confirmDeleteBranch,
            },
          ]
        : []),
    ],
  };
  // Built outside the tab map: an update that leaves a tab's body as it was hands its list the
  // same element, so the list skips re-rendering the body.
  const overviewBody = (
    <View>
      {identity ? (
        <View>
          {pr ? (
            <PullRequestOverview
              pr={pr}
              description={description}
              params={params}
              stack={stack}
              descriptionExpanded={descriptionExpanded}
              onDescriptionExpandedChange={setDescriptionExpanded}
              onDescriptionLayout={(y) => {
                descriptionY.current = y;
              }}
              onDescriptionCollapse={() => {
                pendingDescriptionJump.current = true;
              }}
            />
          ) : summary ? (
            <PullRequestOverviewLoading summary={summary} params={params} stack={stack} />
          ) : null}
          <View
            className="mt-8 border-t border-border-subtle pt-3"
            onLayout={(event) => {
              filesY.current = event.nativeEvent.layout.y;
              if (pendingFilesJump.current) {
                requestAnimationFrame(() => {
                  if (shown(requestedSection.current) === "overview") jumpToFiles();
                });
              }
            }}
          >
            {filesContent.header}
          </View>
        </View>
      ) : null}
    </View>
  );
  const artifactBody =
    section === "artifacts" && artifacts ? (
      <PullRequestArtifacts view={artifacts} onSelect={setPickedArtifact} />
    ) : null;
  const guideBody = guidesEnabled ? (
    <View>
      <PullRequestGuideContent params={params} visible={section === "guide"} />
    </View>
  ) : null;
  const activityBody = (
    <View>
      <PullRequestActivityFilters
        value={activityFilter}
        onChange={activity.setFilter}
        hiddenCount={tabContent.hiddenCount}
      />
      <PullRequestReadStatus
        pending={tabContent.pending}
        error={tabContent.error}
        terminology={terminology}
      />
    </View>
  );
  const tabBodies = {
    overview: overviewBody,
    artifacts: artifactBody,
    guide: guideBody,
    activity: activityBody,
  };
  return (
    <PullRequestMarkdownRepository params={params} changeRequest={pr}>
      <View className="flex-1 android:bg-header ios:bg-screen">
        <AppBar
          title={`#${params.number}`}
          subtitle={
            connected ? params.repository : gt`${{ repository: params.repository }} · Offline`
          }
          onBack={layout.usesSplitView ? undefined : returnToList}
          menus={verticalControls ? undefined : [pullRequestMenu]}
        />
        <ScreenContent onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}>
          {/* oxlint-disable-next-line array-guardrails/no-array-filter-map -- Four tabs. */}
          {(["overview", "artifacts", "guide", "activity"] as const)
            .filter((tab) => tabBodies[tab] !== null)
            .map((tab) => (
              <View
                key={tab}
                style={[StyleSheet.absoluteFill, { opacity: section === tab ? 1 : 0 }]}
                pointerEvents={section === tab ? "auto" : "none"}
                accessibilityElementsHidden={section !== tab}
                importantForAccessibility={section === tab ? "auto" : "no-hide-descendants"}
              >
                <AnimatedLegendList
                  ref={listRefs[tab]}
                  // The scroll view owns its resting offset. LegendList keeps the first
                  // initialScrollOffset it gets, and the first render has the window's top
                  // inset (0 on the folded iPhone Duo), not the header's.
                  onScrollBeginDrag={
                    tab === "activity"
                      ? () => {
                          heldActivityRow.current = null;
                        }
                      : undefined
                  }
                  onScroll={(event) => {
                    const offset = event.nativeEvent.contentOffset.y;
                    scrollOffsets.current[tab] = offset;
                    if (shown(requestedSection.current) === tab)
                      currentScrollOffset.current = { tab, offset };
                  }}
                  className="flex-1"
                  renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
                  contentInsetAdjustmentBehavior="never"
                  contentInset={
                    Platform.OS === "ios"
                      ? { top: contentTopInset, bottom: contentBottomInset }
                      : undefined
                  }
                  refreshControl={
                    <RefreshControl
                      refreshing={section === tab && pullRefresh.refreshing}
                      onRefresh={refresh}
                    />
                  }
                  alwaysBounceVertical
                  scrollsToTop={section === tab}
                  onItemSizeChanged={({ itemKey }) => {
                    const held = heldActivityRow.current;
                    if (tab === "activity" && held !== null) {
                      // A filter or refresh that moved the row ends the hold.
                      if (held !== activityTargetIndex + 1) heldActivityRow.current = null;
                      else positionActivityRow(held);
                      return;
                    }
                    if (
                      tab !== "overview" ||
                      section !== "overview" ||
                      itemKey !== "overview:body" ||
                      !pendingDescriptionJump.current
                    )
                      return;
                    pendingDescriptionJump.current = false;
                    scrollViews.current.overview?.scrollToIndex({
                      index: 0,
                      viewPosition: 0,
                      viewOffset: -descriptionY.current,
                      animated: false,
                    });
                  }}
                  contentContainerStyle={{
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 24 + (Platform.OS === "android" ? toolbarHeight : 0),
                    // Short tabs must still be tall enough to preserve the collapsed header.
                    minHeight: Math.max(
                      0,
                      viewportHeight + headerHeight - contentTopInset - contentBottomInset,
                    ),
                  }}
                  data={[
                    {
                      key: `${tab}:body`,
                      content: tabBodies[tab],
                    },
                    // Each tab has its own list, so rows keep their own keys and, unchanged,
                    // their identity: a list re-renders only the rows that changed.
                    ...(tab === "overview"
                      ? identity
                        ? filesContent.rows
                        : NO_TAB_ROWS
                      : tab === "activity"
                        ? tabContent.rows
                        : NO_TAB_ROWS),
                  ]}
                  keyExtractor={(row) => row.key}
                  getItemType={(row) => (row.key === `${tab}:body` ? row.key : tab)}
                  // Animating overview fights clipped markdown and collapse scroll correction; file rows can still fade.
                  itemLayoutAnimation={
                    tab === "overview" || tab === "artifacts" ? undefined : PR_ROW_LAYOUT
                  }
                  onLoad={() => {
                    setListAnimationsReady(true);
                    if (tab === "artifacts")
                      scrollViews.current[tab]?.scrollToOffset({
                        offset: artifactRestoreOffset.current,
                        animated: false,
                      });
                  }}
                  renderItem={({ item }) => (
                    <Animated.View
                      key={item.key}
                      entering={
                        listAnimationsReady && item.key !== `${tab}:body` ? PR_ROW_ENTER : undefined
                      }
                      exiting={
                        listAnimationsReady && item.key !== `${tab}:body` ? PR_ROW_EXIT : undefined
                      }
                    >
                      <PullRequestMediaVisibleContext value={section === tab}>
                        {item.content}
                      </PullRequestMediaVisibleContext>
                    </Animated.View>
                  )}
                  recycleItems={false}
                  estimatedItemSize={tab === "overview" ? 64 : 220}
                  maintainVisibleContentPosition={false}
                  ListHeaderComponent={
                    <>
                      <PullRequestReadStatus
                        pending={result.isPending && !identity}
                        error={result.error}
                        notFoundNumber={
                          isPullRequestNotFound(result.failure) ? params.number : undefined
                        }
                        terminology={terminology}
                        {...(settingsProvider === undefined
                          ? {}
                          : {
                              onOpenSettings: () =>
                                navigation.navigate("SettingsEnvironmentSourceControl"),
                            })}
                      />
                      {identity ? (
                        <View
                          className="gap-5 pb-5"
                          onLayout={(event) => {
                            bodyY.current = event.nativeEvent.layout.height;
                            setHeaderHeight(event.nativeEvent.layout.height);
                          }}
                        >
                          <PullRequestIdentity pr={identity} params={params} />
                          {/* UIKit draws the tapped control's glass lens outside the hidden
                              tab's opacity, so only the visible tab mounts the control. */}
                          {Platform.OS !== "ios" || section === tab ? (
                            // UIKit sends nothing for a tap on the selected tab, which is a pick too.
                            <View onTouchStart={() => selectSection(section)}>
                              <SegmentedControl
                                options={[
                                  { value: "overview", label: gt`Overview` },
                                  ...(artifacts
                                    ? [{ value: "artifacts" as const, label: gt`Artifacts` }]
                                    : []),
                                  ...(guidesEnabled
                                    ? [
                                        {
                                          value: "guide" as const,
                                          label: gt({ context: "review guide tab" })`Guide`,
                                        },
                                      ]
                                    : []),
                                  { value: "activity", label: gt`Activity` },
                                ]}
                                selected={section}
                                onSelect={selectSection}
                                role="tab"
                                size="compact"
                              />
                            </View>
                          ) : (
                            <View style={{ height: 32 }} />
                          )}
                        </View>
                      ) : null}
                    </>
                  }
                  ListFooterComponent={tab === "overview" ? filesContent.footer : null}
                />
              </View>
            ))}
        </ScreenContent>
        <PullRequestActionToolbar
          pr={pr}
          params={params}
          menu={pullRequestMenu}
          onOpenFiles={openFiles}
          onHeightChange={setToolbarHeight}
        />
      </View>
    </PullRequestMarkdownRepository>
  );
}
