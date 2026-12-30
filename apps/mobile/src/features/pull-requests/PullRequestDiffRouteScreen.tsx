import {
  isFileDiffCollapsed,
  withFileDiffFold,
  type FileDiffFoldChoices,
} from "@supaterm/client-runtime/pull-request-diff-fold";
import {
  parsePullRequestAnchor,
  pullRequestDiffPathMatches,
  pullRequestLinkCommit,
  resolvePullRequestAnchorRange,
} from "@supaterm/shared/pullRequestAnchor";
import { guideFocusedRows, type GuideDiffFocus } from "./guide/guideDiffFocus";

import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { diffFilesCollapsedAtom } from "../../state/diff-preferences";
import { T, useGT, useLocale, useMessages, plural, select, part } from "gt-react-native";
import { Button } from "../../components/ui/Button";
import { usePullRequestReviewDraft } from "./usePullRequestReviewDraft";
import { usePullRequestFilesViewed } from "./usePullRequestFilesViewed";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { annotatePullRequestDiff, reviewPosition } from "./pullRequestDiffComments";
import { usePullRequestFileFilter } from "./usePullRequestFileFilter";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import {
  handlePullRequestDiffDebugEvent,
  pullRequestDiffInitialPosition,
} from "./pullRequestDiffDebug";
import { usePullRequestDiffHighlightFiles } from "./usePullRequestDiffHighlightFiles";
import { isTestChangedFile } from "@supaterm/shared/changedFileKind";
import { subscribePullRequestFileJump } from "./pullRequestFileJump";
import {
  useFocusEffect,
  useNavigation,
  useRoute,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";

import {
  pullRequestReviewKey,
  reviewDraftReplacement,
} from "@supaterm/client-runtime/pull-request-review-drafts";

import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { runAtomCommand } from "@supaterm/client-runtime/state/runtime";
import { use, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";

import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AppBar, type AppBarMenu } from "../../components/ui/AppBar";

import { EmptyState } from "../../components/ui/EmptyState";

import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";

import {
  resolveNativeReviewDiffView,
  type NativeReviewDiffViewHandle,
  type NativeReviewDiffViewProps,
} from "../diffs/nativeReviewDiffSurface";
import {
  getCachedNativeReviewDiffData,
  NATIVE_REVIEW_DIFF_CONTENT_WIDTH,
} from "../review/nativeReviewDiffAdapter";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useAppearanceCodeSurface } from "../settings/appearance/useAppearanceCodeSurface";
import { useNativeReviewDiffBridge } from "../review/useNativeReviewDiffBridge";

import { PullRequestActionToolbar, usePullRequestVerticalControls } from "./PullRequestControls";
import {
  pullRequestTarget as requestTarget,
  usePullRequestDiff,
  usePullRequestDiffEntry,
  type PullRequestDiffParams,
} from "./usePullRequestDiff";
import { PullRequestReadStatus } from "./PullRequestPresentation";

import { usePullRequestToolbarHeight } from "./usePullRequestToolbarHeight";
import * as Haptics from "expo-haptics";

import { useContentTopInset } from "../../components/ui/useBarInset";

type PullRequestFileRouteProps = StaticScreenProps<
  PullRequestDiffParams & {
    readonly path: string;
    readonly replacingDraftId?: string;
    readonly focus?: GuideDiffFocus;
  }
>;

export function PullRequestFileRouteScreen(props: PullRequestFileRouteProps) {
  const navigation =
    useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList, "PullRequestFile">>();
  const ready = usePullRequestDiffEntry(navigation);
  const gt = useGT();
  if (ready) return <PullRequestFileRouteContent {...props} />;
  const title = props.route.params.commit ? gt`Commit changes` : gt`Changes`;
  return (
    <View className="flex-1 bg-screen">
      <AppBar title={title} onBack={() => navigation.goBack()} />
      <View className="flex-1 items-center justify-center">
        <AppActivityIndicator accessibilityLabel={gt`Loading changes`} />
      </View>
    </View>
  );
}

function PullRequestFileRouteContent({ route }: PullRequestFileRouteProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const [toolbarHeight, setToolbarHeight] = usePullRequestToolbarHeight(insets.bottom);
  const commit = route.params.commit;
  const detail = useEnvironmentQuery(composerPullRequests.detail(requestTarget(route.params)));
  const terminology = sourceControlClients.get(
    (detail.data ?? route.params.initialSummary)?.provider,
  ).changeRequest;
  const result = usePullRequestDiff(route.params, terminology);
  // Other screens open files with the link's params spread in; only the link's own entry follows it.
  const linkAnchor =
    route.params.path === "" &&
    (route.params.commit ?? null) === pullRequestLinkCommit(route.params.navigationUrl)
      ? parsePullRequestAnchor(route.params.navigationUrl)
      : null;
  const linkPath =
    linkAnchor?.kind === "diff" && result.parsed.kind === "files"
      ? result.parsed.files.find((file) => pullRequestDiffPathMatches(linkAnchor.digest, file.path))
          ?.path
      : undefined;
  const registry = use(RegistryContext);
  const viewed = usePullRequestFilesViewed(route.params, commit ? null : detail.data);
  const reviewDraft = usePullRequestReviewDraft(route.params);
  const [pickedPath, setJumpPath] = useState<string | null>(null);
  const filter = usePullRequestFileFilter(
    result.parsed,
    viewed,
    linkPath ?? (route.params.path || undefined),
    [
      route.params.path,
      ...reviewDraft.draft.comments.map((comment) => comment.path),
      ...(pickedPath ? [pickedPath] : []),
    ],
  );
  const { refresh: refreshDetail } = detail;
  useFocusEffect(refreshDetail);
  const { loadMore } = result;
  const parsed = filter.parsed;
  const [commitViewedPaths, setCommitViewedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const permissions = usePullRequestPermissions(route.params, detail.data);
  const scopeKey = pullRequestReviewKey(route.params);
  const [diffHead, setDiffHead] = useState({ scopeKey, sha: detail.data?.headSha ?? null });
  if (diffHead.scopeKey !== scopeKey || (!diffHead.sha && detail.data?.headSha))
    setDiffHead({ scopeKey, sha: detail.data?.headSha ?? null });
  const staleDiff = Boolean(
    !commit && diffHead.sha && detail.data?.headSha && diffHead.sha !== detail.data.headSha,
  );
  const canCommentOnDiff =
    permissions.canInlineComment &&
    !commit &&
    !staleDiff &&
    !detail.isPending &&
    !result.isPending &&
    !result.withheldRefetching &&
    !result.error;
  const activity = useEnvironmentQuery(composerPullRequests.activity(requestTarget(route.params)));
  const baseData = useMemo(
    () => getCachedNativeReviewDiffData({ parsedDiff: parsed, locale, resolve: messages }),
    [parsed, locale, messages],
  );
  const highlightFiles = usePullRequestDiffHighlightFiles(route.params, parsed, baseData.files);
  const data = useMemo(
    () =>
      annotatePullRequestDiff(
        { ...baseData, files: highlightFiles },
        staleDiff || commit ? [] : (activity.data?.reviewThreads ?? []),
        commit ? [] : reviewDraft.draft.comments,
        diffHead.sha ?? undefined,
        messages,
      ),
    [
      baseData,
      highlightFiles,
      staleDiff,
      commit,
      activity.data?.reviewThreads,
      reviewDraft.draft.comments,
      diffHead.sha,
      messages,
    ],
  );
  const viewedIds = data.files
    .filter((file) => (commit ? commitViewedPaths.has(file.path) : viewed.isViewed(file.path)))
    .map((file) => file.id);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const selectedRow = data.rows.find((row) => row.id === selectedRowId);
  const selectedFile = data.files.find((file) => file.id === selectedRow?.fileId);
  const { draftId: replacingDraftId, resetOnReload } = reviewDraftReplacement(
    reviewDraft.draft,
    reviewDraft.ready ? diffHead.sha : null,
    route.params.replacingDraftId,
  );
  const commentOnLine = (rowId = selectedRowId) => {
    const row = data.rows.find((row) => row.id === rowId);
    const file = data.files.find((file) => file.id === row?.fileId);
    if (!row || !file || !diffHead.sha || !canCommentOnDiff) return;
    const position = reviewPosition(row);
    if (!position) return;
    const oldPath =
      parsed.kind === "files"
        ? parsed.files.find((entry) => entry.id === file.id)?.previousPath
        : null;
    navigation.navigate("PullRequestInlineComment", {
      ...route.params,
      ...(replacingDraftId ? { draftId: replacingDraftId } : {}),
      path: file.path,
      ...(oldPath ? { oldPath } : {}),
      position,
      headSha: diffHead.sha,
      code: row.content ?? "",
    });
  };
  const jumpPath = pickedPath ?? linkPath ?? route.params.path;
  const requestedFile =
    result.parsed.kind === "files"
      ? result.parsed.files.find((file) => file.path === jumpPath)
      : undefined;
  const targetFile =
    data.files.find((file) => file.path === jumpPath) ??
    (linkAnchor?.kind === "diff" && !linkPath
      ? undefined
      : !jumpPath || requestedFile
        ? data.files[0]
        : undefined);
  const linkRange = pickedPath === null && linkAnchor?.kind === "diff" ? linkAnchor.range : null;
  const range =
    linkRange &&
    resolvePullRequestAnchorRange(linkRange, (line) =>
      data.rows.some(
        (row) =>
          row.fileId === targetFile?.id && row.change === "delete" && row.oldLineNumber === line,
      ),
    );
  const focus =
    (jumpPath === route.params.path ? route.params.focus : undefined) ??
    (range
      ? {
          side: range.side === "left" ? ("old" as const) : ("new" as const),
          start: range.start,
          end: range.end,
          endSide: range.endSide === "left" ? ("old" as const) : ("new" as const),
        }
      : undefined);
  const focusedRows = guideFocusedRows(data.rows, targetFile?.id, focus);
  const focusIndex = focusedRows.length
    ? data.rows.findIndex((row) => row.id === focusedRows[0]?.id)
    : -1;
  const [foldChoices, setFoldChoices] = useState<FileDiffFoldChoices>(() => new Map());
  const [foldScope, setFoldScope] = useState(`${scopeKey}:${commit ?? "all"}`);
  const [revealedFileId, setRevealedFileId] = useState<string | null>(null);
  if (foldScope !== `${scopeKey}:${commit ?? "all"}`) {
    setFoldScope(`${scopeKey}:${commit ?? "all"}`);
    setFoldChoices(new Map());
    setRevealedFileId(null);
  }
  const requestedFileId =
    (jumpPath ? data.files.find((file) => file.path === jumpPath)?.id : null) ?? null;
  // A linked file must stay open if its Viewed response arrives after the first native draw.
  if (requestedFileId !== revealedFileId) {
    setRevealedFileId(requestedFileId);
    if (requestedFileId)
      setFoldChoices((current) => withFileDiffFold(current, requestedFileId, false));
  }
  const viewedIdSet = new Set(viewedIds);
  const startsFolded = useAtomValue(diffFilesCollapsedAtom) ? "folded" : null;
  const collapsedIds = data.files
    .filter((file) =>
      isFileDiffCollapsed(file.id, startsFolded, foldChoices, viewedIdSet.has(file.id)),
    )
    .map((file) => file.id);
  const [visibleFileId, setVisibleFileId] = useState<string | null>(null);
  const nativeView = useRef<NativeReviewDiffViewHandle>(null);
  // The filters the current jump was made under. Hiding or showing files replaces the rows,
  // so a jump made under other filters has to run again. Native applies the entry
  // destination before its first viewport, so the first one counts as made.
  const filterChoice = {
    hideTestFiles: filter.hideTestFiles,
    hideViewedFiles: filter.hideViewedFiles,
  };
  const jumpedUnder = useRef<typeof filterChoice | null>(targetFile ? filterChoice : null);
  const hasTestFiles =
    result.parsed.kind === "files" &&
    result.parsed.files.some((file) => isTestChangedFile(file.path));
  const jumpStarted = () =>
    jumpedUnder.current !== null &&
    (!hasTestFiles || jumpedUnder.current.hideTestFiles === filter.hideTestFiles) &&
    (!filter.viewedCount || jumpedUnder.current.hideViewedFiles === filter.hideViewedFiles);
  const scrollToFile = (fileId: string) => {
    if (!nativeView.current) return;
    jumpedUnder.current = filterChoice;
    void nativeView.current.scrollToFile(fileId, false).catch(() => {
      jumpedUnder.current = null;
    });
  };
  const routeKey = useRoute().key;
  // Each sheet selection jumps in this reader, including reselecting its original file.
  const jumpToFile = useEffectEvent((path: string) => {
    if (route.params.focus) navigation.setParams({ focus: undefined });
    setJumpPath(path);
    setSelectedRowId(null);
    jumpedUnder.current = null;
    const file = data.files.find((entry) => entry.path === path);
    if (!file) return;
    setFoldChoices((current) => withFileDiffFold(current, file.id, false));
    scrollToFile(file.id);
  });
  // Subscribed for the whole screen, so a pick made while the diff is still loading is kept for
  // the first draw.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to file jumps picked in the files sheet for this pull request's scope
  useEffect(() => subscribePullRequestFileJump(routeKey, (path) => jumpToFile(path)), [routeKey]);
  const { nativeReviewDiffStyle } = useAppearanceCodeSurface();
  const { themeAppearance, appearance, setCodeWordBreak } = useAppearancePreferences();
  const bridge = useNativeReviewDiffBridge({
    threadKey: null,
    sectionId: `pull-request:${route.params.repository}:${route.params.number}:${commit ?? "all"}`,
    diff: result.patch,
    data,
    collapsedFileIds: collapsedIds,
    viewedFileIds: viewedIds,
    selectedRowIds: selectedRowId ? [selectedRowId] : focusedRows.map((row) => row.id),
    canHighlight: true,
  });
  const [NativeDiffView] = useState(() => resolveNativeReviewDiffView());
  // A file picked from a later page must be fetched before we can jump to its header.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- fetches the next diff page while the picked target file has not loaded yet
  useEffect(() => {
    if (!targetFile) loadMore();
  }, [targetFile, loadMore]);
  const lastFileRowIndex = data.rows.findLastIndex((row) => row.kind === "file");
  const lastFileId = data.rows[lastFileRowIndex]?.fileId;
  const lastShownRowIndex =
    lastFileId && collapsedIds.includes(lastFileId) ? lastFileRowIndex : data.rows.length - 1;
  const onDebug: NonNullable<NativeReviewDiffViewProps["onDebug"]> = (event) =>
    handlePullRequestDiffDebugEvent(event, {
      rowCount: data.rows.length,
      lastShownRowIndex,
      targetFileId: targetFile?.id,
      focusIndex,
      isIos: Platform.OS === "ios",
      nativeView,
      jumpStarted,
      setJumpStarted: (started) => {
        jumpedUnder.current = started ? filterChoice : null;
      },
      onDebug: bridge.onDebug,
      loadMore,
    });
  const onToggleFile: NonNullable<NativeReviewDiffViewProps["onToggleFile"]> = (event) => {
    const id = event.nativeEvent.fileId;
    if (!id) return;
    setFoldChoices((current) =>
      withFileDiffFold(
        current,
        id,
        !isFileDiffCollapsed(id, startsFolded, current, viewedIdSet.has(id)),
      ),
    );
  };
  const visibleFile = data.files.find((file) => file.id === visibleFileId) ?? targetFile;
  const keepVisibleFile = () => {
    setJumpPath(visibleFile?.path ?? route.params.path);
    setSelectedRowId(null);
  };
  const toggleTestFiles = () => {
    keepVisibleFile();
    filter.toggle();
  };
  const toggleViewedFiles = () => {
    keepVisibleFile();
    filter.toggleViewedFiles();
  };
  const title = commit ? gt`Commit changes` : gt`Changes`;
  const reportedFileCount =
    filter.hideTestFiles || filter.hiddenViewedCount
      ? undefined
      : commit
        ? activity.data?.commits.find((entry) => entry.oid === commit)?.changedFiles
        : detail.data?.changedFiles;
  const seekingFile = !targetFile && result.nextCursor !== null;
  const loadingDiff = (result.isPending && !data.rows.length) || (seekingFile && !result.error);
  const verticalControls = usePullRequestVerticalControls();
  const diffMenu: AppBarMenu = {
    title: gt`Diff options`,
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
                  ...route.params,
                  mode: "review",
                  reviewedHeadSha: diffHead.sha ?? undefined,
                }),
            },
          ]
        : []),
      ...(permissions.canComment
        ? [
            {
              id: "comment-on-pr",
              title: gt`Add comment`,
              icon: "plus.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", {
                  ...route.params,
                  mode: "comment",
                }),
            },
          ]
        : []),
      {
        id: "word-wrap",
        title: gt`Word wrap`,
        icon: "text.alignleft",
        selected: appearance.codeWordBreak,
        onPress: () => setCodeWordBreak(!appearance.codeWordBreak),
      },
      {
        id: "hide-tests",
        title: gt`Hide test files`,
        icon: "line.3.horizontal.decrease",
        selected: filter.hideTestFiles,
        onPress: toggleTestFiles,
      },
      ...(filter.canHideViewedFiles
        ? [
            {
              id: "hide-viewed",
              title: gt`Hide viewed files`,
              icon: "eye.slash",
              selected: filter.hideViewedFiles,
              onPress: toggleViewedFiles,
            },
          ]
        : []),
      ...(selectedRow && selectedFile && canCommentOnDiff
        ? [
            {
              id: "comment",
              title: replacingDraftId ? gt`Move draft to this line` : gt`Add review comment`,
              icon: "bubble.left",
              onPress: () => commentOnLine(),
            },
          ]
        : []),
      ...(selectedRow && selectedFile
        ? [
            {
              id: "copy",
              title: gt`Copy line`,
              icon: "doc.on.doc",
              onPress: () => copyTextWithHaptic(selectedRow.content ?? "", { target: "diff line" }),
            },
          ]
        : []),
    ],
  };
  return (
    <View className="flex-1 android:bg-header ios:bg-screen">
      <AppBar
        title={title}
        subtitle={`${commit ? commit.slice(0, 7) : `#${route.params.number}`} · ${gt`${plural(
          { count: Math.max(reportedFileCount ?? 0, data.files.length) },
          {
            one: part`${{ count: Math.max(reportedFileCount ?? 0, data.files.length) }} file`,
            other: part`${{ count: Math.max(reportedFileCount ?? 0, data.files.length) }} files`,
          },
        )}`}${
          filter.hideTestFiles && filter.hiddenCount
            ? ` · ${gt`${plural(
                { count: filter.hiddenCount },
                {
                  one: part`${{ count: filter.hiddenCount }} test hidden`,
                  other: part`${{ count: filter.hiddenCount }} tests hidden`,
                },
              )}`}`
            : ""
        }${
          filter.hiddenViewedCount
            ? ` · ${gt`${plural(
                { count: filter.hiddenViewedCount },
                {
                  one: part`${{ count: filter.hiddenViewedCount }} viewed hidden`,
                  other: part`${{ count: filter.hiddenViewedCount }} viewed hidden`,
                },
              )}`}`
            : ""
        }`}
        onBack={() => navigation.goBack()}
        menus={verticalControls ? undefined : [diffMenu]}
      />
      {replacingDraftId ? (
        <Text className="px-4 py-2 text-xs text-foreground-muted">
          <T>Select a current line, then choose “Move draft to this line” from its menu.</T>
        </Text>
      ) : null}
      {viewed.error ? (
        <Text className="px-4 py-2 text-xs text-danger-foreground">{viewed.error}</Text>
      ) : null}
      {staleDiff ? (
        <View
          className="flex-row items-center gap-2 px-4 py-2"
          style={{ paddingTop: contentTopInset + 8 }}
        >
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
            <T>The branch changed. Reload before adding line comments.</T>
          </Text>
          <Button
            label={gt`Reload changes`}
            onPress={() => {
              if (resetOnReload) navigation.setParams(resetOnReload);
              const target = requestTarget(route.params);
              // The host keeps answers from before the push, viewed marks among them.
              void runAtomCommand(
                registry,
                composerPullRequests.invalidate,
                { environmentId: target.environmentId, input: { reference: target.input } },
                { reportFailure: false },
              ).finally(() => {
                result.refresh();
                registry.refresh(composerPullRequests.filesViewed(target));
                // Set with the diff refresh, not before it: until then the old rows are on screen
                // and must stay stale so a line comment cannot anchor to them under the new head.
                const head = AsyncResult.getOrElse(
                  registry.get(composerPullRequests.detail(target)),
                  () => null,
                )?.headSha;
                setDiffHead({ scopeKey, sha: head ?? null });
                jumpedUnder.current = null;
                setSelectedRowId(null);
                setFoldChoices(new Map());
              });
            }}
          />
        </View>
      ) : null}
      <ScreenContent>
        <View className="flex-1" collapsable={false}>
          {loadingDiff || result.error ? (
            <View style={{ paddingTop: staleDiff ? 0 : contentTopInset }}>
              <PullRequestReadStatus
                pending={loadingDiff}
                error={result.error}
                terminology={terminology}
              />
            </View>
          ) : null}
          {NativeDiffView && data.rows.length && !seekingFile ? (
            <View className="flex-1" collapsable={false}>
              <NativeDiffView
                {...pullRequestDiffInitialPosition(targetFile?.id, focusIndex)}
                nativeViewRef={nativeView}
                refreshing={result.refreshing}
                onPullToRefresh={result.onPullRefresh}
                style={StyleSheet.absoluteFill}
                loadingFallback={
                  <PullRequestReadStatus pending error={null} terminology={terminology} />
                }
                rowsJson={bridge.rowsJson}
                themeJson={bridge.themeJson}
                styleJson={bridge.styleJson}
                tokensPatchJson={bridge.tokensPatchJson}
                tokensResetKey={bridge.tokensResetKey}
                collapsedFileIdsJson={bridge.collapsedFileIdsJson}
                onDebug={onDebug}
                viewedFileIdsJson={bridge.viewedFileIdsJson}
                selectedRowIdsJson={bridge.selectedRowIdsJson}
                onPressLine={(event) => {
                  const rowId = event.nativeEvent.rowId ?? null;
                  setSelectedRowId(rowId);
                  if (event.nativeEvent.gesture !== "longPress") commentOnLine(rowId);
                }}
                onToggleViewedFile={(event) => {
                  const file = data.files.find((file) => file.id === event.nativeEvent.fileId);
                  if (!file || (!commit && !viewed.canToggle)) return;
                  void Haptics.selectionAsync();
                  const opens = startsFolded !== null && viewedIdSet.has(file.id);
                  setFoldChoices((current) =>
                    withFileDiffFold(current, file.id, opens ? false : undefined),
                  );
                  if (commit)
                    setCommitViewedPaths((current) => {
                      const next = new Set(current);
                      if (next.has(file.path)) next.delete(file.path);
                      else next.add(file.path);
                      return next;
                    });
                  else void viewed.toggle(file.path);
                }}
                onPressNotice={(event) => {
                  const file = data.files.find((file) => file.id === event.nativeEvent.fileId);
                  if (file) result.loadWithheldFile(file.path);
                }}
                onToggleComment={(event) => {
                  const id = event.nativeEvent.commentId;
                  if (id?.startsWith("discussion:"))
                    navigation.navigate("PullRequestDiscussion", {
                      ...route.params,
                      discussionId: id.slice("discussion:".length),
                    });
                  if (id?.startsWith("draft:")) {
                    const draft = reviewDraft.draft.comments.find(
                      (draft) => draft.id === id.slice("draft:".length),
                    );
                    if (draft)
                      navigation.navigate("PullRequestInlineComment", {
                        ...route.params,
                        ...draft,
                        draftId: draft.id,
                      });
                  }
                }}
                onToggleFile={onToggleFile}
                onVisibleFileChange={(event) => setVisibleFileId(event.nativeEvent.fileId ?? null)}
                appearanceScheme={themeAppearance}
                rowHeight={nativeReviewDiffStyle.rowHeight}
                contentWidth={NATIVE_REVIEW_DIFF_CONTENT_WIDTH}
                contentInsetTop={staleDiff ? 0 : contentTopInset}
                contentInsetBottom={Platform.OS === "android" ? toolbarHeight : insets.bottom}
                contentResetKey={`pull-request:${route.params.environmentId}:${route.params.repository}:${route.params.number}:${commit ?? "all"}`}
              />
            </View>
          ) : filter.hiddenViewedCount > 0 &&
            !data.rows.length &&
            !result.isPending &&
            !result.error &&
            !seekingFile ? (
            <View style={{ paddingTop: contentTopInset }}>
              <EmptyState
                title={gt`All files are hidden`}
                detail={gt`Viewed files are hidden from this review.`}
                action={
                  <Button
                    label={gt`Show viewed files`}
                    tone="contrast"
                    onPress={filter.showViewedFiles}
                  />
                }
                variant="plain"
              />
            </View>
          ) : filter.hiddenCount > 0 &&
            !data.rows.length &&
            !result.isPending &&
            !result.error &&
            !seekingFile ? (
            <View style={{ paddingTop: contentTopInset }}>
              <EmptyState
                title={gt`Only test files changed`}
                detail={gt`Test files are hidden from this review.`}
                action={
                  <Button label={gt`Show test files`} tone="contrast" onPress={filter.showAll} />
                }
                variant="plain"
              />
            </View>
          ) : !result.isPending && !result.error && !seekingFile ? (
            <EmptyState
              title={gt`Diff unavailable`}
              detail={gt`Open this ${select({ term: changeRequestTermKind(terminology) }, { mr: "merge request", cr: "change request", other: "pull request" })} on its provider to view the changes.`}
              variant="plain"
            />
          ) : null}
          {result.nextCursor && result.isPending && data.rows.length && !seekingFile ? (
            <View className="flex-row items-center justify-center gap-2 py-2">
              <AppActivityIndicator size="small" />
              <Text className="text-xs text-foreground-muted">
                <T>Loading more files…</T>
              </Text>
            </View>
          ) : null}
          {result.error && result.nextCursor ? (
            <View className="self-center">
              <Button
                label={gt`Retry loading remaining files`}
                tone="text"
                onPress={result.retry}
              />
            </View>
          ) : null}
          {parsed.kind === "files" && parsed.notice ? (
            <Text className="px-4 py-2 text-2xs text-foreground-muted">{parsed.notice}</Text>
          ) : null}
        </View>
      </ScreenContent>
      <PullRequestActionToolbar
        pr={detail.data}
        params={route.params}
        reviewedHeadSha={diffHead.sha ?? undefined}
        filePath={visibleFile?.path}
        menu={diffMenu}
        onOpenFiles={() => navigation.navigate("PullRequestFiles", route.params)}
        onHeightChange={setToolbarHeight}
      />
    </View>
  );
}
