import {
  parsePullRequestAnchor,
  pullRequestAnchorMatchesUrl,
} from "@supaterm/shared/pullRequestAnchor";
import { PullRequestEntryRow } from "./PullRequestEntryRow";
import { PullRequestBodyToggle } from "./PullRequestBodyToggle";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  pullRequestConversationThreads,
  type PullRequestActivity,
  type PullRequestActor,
  type PullRequestComment,
} from "@supaterm/contracts/pullRequest";
import type { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import { StackActions, type NavigationProp } from "@react-navigation/native";
import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { parseMarkdownDocument } from "../../lib/markdownDocument";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { orderByTime } from "@supaterm/client-runtime/time-order";
import { RelativeTime } from "../../components/RelativeTime";
import { PullRequestAvatar } from "./PullRequestPresentation";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import { PullRequestCommentFooter } from "./PullRequestReactions";
import { collapsedTimelineCommentMarkdown } from "./PullRequestTimeline.logic";
import { pullRequestDescriptionContent } from "./pullRequestDescriptionContent";
import { isGitLabApprovalWithdrawal } from "./pullRequestActivityFilter";
import { normalizedReviewState } from "./pullRequestStatus";
import type { PullRequestParams } from "./usePullRequestDiff";
import { discussionCommentCountLabel } from "./pullRequestDiffComments";
import { msg, T, useGT, Var } from "gt-react-native";
import type { MessageResolver } from "../../i18n/messages";

const EVENT_BADGES = {
  success: { name: "checkmark.circle.fill", tint: "accent-adaptive-emerald-600-400" },
  changes: { name: "exclamationmark.circle", tint: "accent-danger-foreground" },
  commit: { name: "git.commit", tint: "accent-icon" },
} as const;

function TimelineEvent(props: {
  actor: PullRequestActor | null;
  badge?: keyof typeof EVENT_BADGES | undefined;
  children: ReactNode;
}) {
  const badge = props.badge && EVENT_BADGES[props.badge];
  return (
    <PullRequestEntryRow
      leading={
        <>
          <View className="absolute top-10 bottom-2 w-px bg-border-subtle" />
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <PullRequestAvatar actor={props.actor} size={32} />
            {badge ? (
              <View className="absolute -right-1 top-5 size-[18px] items-center justify-center rounded-full android:bg-header ios:bg-screen">
                <SymbolView name={badge.name} size={15} tintColorClassName={badge.tint} />
              </View>
            ) : null}
          </View>
        </>
      }
    >
      <View className="gap-1.5 pt-1 pb-5">{props.children}</View>
    </PullRequestEntryRow>
  );
}

type CommentActions = {
  readonly provider: SourceControlProviderKind | undefined;
  readonly permissions: ComponentProps<typeof PullRequestCommentFooter>["permissions"];
  readonly onChanged: () => void;
};

function TimelineComment({
  comment,
  params,
  actions,
}: {
  comment: PullRequestComment;
  params: PullRequestParams;
  actions: CommentActions;
}) {
  const gt = useGT();
  const target = parsePullRequestAnchor(params.navigationUrl);
  const linked =
    target?.kind === "timeline" && pullRequestAnchorMatchesUrl(target.anchor, comment.url);
  const [expanded, setExpanded] = useState(linked);
  const { themeVariables: colors } = useAppearancePreferences();
  const long = comment.body.length > 450 || comment.body.split("\n").length > 8;
  const content = useMemo(
    () => pullRequestDescriptionContent(parseMarkdownDocument(comment.body)),
    [comment.body],
  );
  const preview = content.preview;
  const hasBody = Boolean(preview.trim() || content.attachments.length);
  const collapsed = hasBody && long && !expanded;
  const toggle =
    hasBody && long ? (
      <PullRequestBodyToggle
        expanded={expanded}
        fadeColor={colors[Platform.OS === "android" ? "--color-sheet-solid" : "--color-screen"]}
        onPress={() => setExpanded(!expanded)}
      />
    ) : null;
  const state = normalizedReviewState(comment.reviewState);
  const approved = state === "APPROVED";
  const historical = comment.approvalConfirmed === false;
  const changes = state === "CHANGES_REQUESTED";
  return (
    <TimelineEvent
      actor={comment.author}
      badge={approved && !historical ? "success" : changes ? "changes" : undefined}
    >
      <View accessible accessibilityRole="header" className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <Text className="text-sm">
            {historical ? (
              <T>
                <Text className="font-supaterm-medium">
                  <Var>{comment.author?.login ?? gt`Unknown author`}</Var>
                </Text>
                <Text className="text-foreground-muted"> previously approved</Text>
              </T>
            ) : approved ? (
              <T>
                <Text className="font-supaterm-medium">
                  <Var>{comment.author?.login ?? gt`Unknown author`}</Var>
                </Text>
                <Text className="text-foreground-muted"> approved</Text>
              </T>
            ) : isGitLabApprovalWithdrawal(comment, actions.provider) ? (
              <T>
                <Text className="font-supaterm-medium">
                  <Var>{comment.author?.login ?? gt`Unknown author`}</Var>
                </Text>
                <Text className="text-foreground-muted"> withdrew approval</Text>
              </T>
            ) : changes ? (
              <T>
                <Text className="font-supaterm-medium">
                  <Var>{comment.author?.login ?? gt`Unknown author`}</Var>
                </Text>
                <Text className="text-foreground-muted"> requested changes</Text>
              </T>
            ) : (
              <T>
                <Text className="font-supaterm-medium">
                  <Var>{comment.author?.login ?? gt`Unknown author`}</Var>
                </Text>
                <Text className="text-foreground-muted"> commented</Text>
              </T>
            )}
          </Text>
        </View>
        <Text className="text-2xs text-foreground-muted">
          <RelativeTime timestamp={comment.createdAt} />
        </Text>
      </View>
      {comment.path ? (
        <Text className="font-mono text-2xs text-foreground-muted" numberOfLines={2}>
          {comment.path}
        </Text>
      ) : null}
      {hasBody ? (
        <View
          className={
            linked
              ? "gap-2 overflow-hidden rounded-2xl border border-primary bg-primary/10 p-3"
              : "gap-2 overflow-hidden"
          }
        >
          <View style={collapsed ? { maxHeight: 240, overflow: "hidden" } : undefined}>
            <PullRequestMarkdown
              markdown={collapsed ? collapsedTimelineCommentMarkdown(comment.body) : comment.body}
              imageGroupMarkdown={comment.body}
            />
          </View>
          {collapsed ? toggle : null}
        </View>
      ) : null}
      <PullRequestCommentFooter
        collapsed={collapsed}
        params={params}
        comment={comment}
        permissions={actions.permissions}
        onChanged={actions.onChanged}
      />
      {expanded ? toggle : null}
    </TimelineEvent>
  );
}

export function pullRequestTimelineRows(
  activity: PullRequestActivity,
  params: PullRequestParams,
  navigation: Pick<NavigationProp<ReactNavigation.RootParamList>, "navigate" | "dispatch">,
  actions: CommentActions,
  newestFirst: boolean,
  resolve: MessageResolver,
) {
  const linkTarget = parsePullRequestAnchor(params.navigationUrl);
  const threads = pullRequestConversationThreads(activity);
  const discussionIds = new Set(
    threads.flatMap((thread) => thread.comments.map((comment) => comment.id)),
  );
  const unordered = [
    ...activity.comments
      .filter((comment) => !discussionIds.has(comment.id))
      .map((comment) => ({
        key: `comment:${comment.id}`,
        date: comment.createdAt,
        content: (
          <TimelineComment
            key={
              linkTarget?.kind === "timeline" &&
              pullRequestAnchorMatchesUrl(linkTarget.anchor, comment.url)
                ? `${comment.id}:${params.navigationId ?? params.navigationUrl}`
                : comment.id
            }
            comment={comment}
            params={params}
            actions={actions}
          />
        ),
      })),
    ...threads.map((thread) => ({
      key: `discussion:${thread.id}`,
      date: thread.comments[0]?.createdAt ?? "",
      content: (
        <TimelineEvent
          actor={thread.comments[0]?.author ?? null}
          badge={thread.isResolved ? "success" : undefined}
        >
          <View accessible accessibilityRole="header" className="flex-row items-center gap-2">
            <Text className="flex-1 text-sm">
              <T>
                <Text className="font-supaterm-medium">
                  <Var>{thread.comments[0]?.author?.login ?? resolve(msg("Unknown author"))}</Var>
                </Text>
                <Text className="text-foreground-muted"> started a discussion</Text>
              </T>
            </Text>
            {thread.comments[0] ? (
              <Text className="text-2xs text-foreground-muted">
                <RelativeTime timestamp={thread.comments[0].createdAt} />
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              thread.path === null
                ? thread.isResolved
                  ? resolve(msg("Open resolved discussion in the overview"))
                  : resolve(msg("Open unresolved discussion in the overview"))
                : thread.isResolved
                  ? resolve(msg`Open resolved discussion in ${{ path: thread.path }}`)
                  : resolve(msg`Open unresolved discussion in ${{ path: thread.path }}`)
            }
            onPress={() =>
              navigation.navigate("PullRequestDiscussion", { ...params, discussionId: thread.id })
            }
            className="min-h-[48px] gap-1.5 rounded-xl border border-border-subtle bg-subtle p-3 active:opacity-70"
          >
            <View className="flex-row items-center gap-2">
              {thread.path === null ? (
                <Text className="flex-1 text-xs">
                  <T>Overview</T>
                </Text>
              ) : (
                <>
                  <SymbolView name="doc.text" size={14} tintColorClassName="accent-icon-muted" />
                  <Text className="flex-1 font-mono text-xs" ellipsizeMode="head" numberOfLines={1}>
                    {thread.path.split("/").at(-1)}
                    {thread.line ? `:${thread.line}` : ""}
                  </Text>
                </>
              )}
              <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
            </View>
            <Text className="text-xs text-foreground-muted">
              {thread.isResolved
                ? resolve(msg({ context: "review thread state" })`Resolved`)
                : resolve(msg({ context: "review thread state" })`Unresolved`)}
              {thread.isOutdated
                ? ` · ${resolve(msg({ context: "review thread state" })`Outdated`)}`
                : ""}{" "}
              ·{" "}
              {discussionCommentCountLabel(thread.commentCount ?? thread.comments.length, resolve)}
            </Text>
          </Pressable>
        </TimelineEvent>
      ),
    })),
    ...activity.commits.map((commit) => ({
      key: `commit:${commit.oid}`,
      date: commit.committedDate,
      content: (
        <TimelineEvent actor={commit.authors?.[0] ?? null} badge="commit">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[
              commit.authors?.[0]?.login,
              resolve(
                msg`View commit ${{ sha: commit.oid.slice(0, 7) }}, ${{ headline: commit.messageHeadline }}`,
              ),
            ]
              .filter(Boolean)
              .join(", ")}
            onPress={() =>
              navigation.dispatch(
                StackActions.push("PullRequestFile", { ...params, commit: commit.oid, path: "" }),
              )
            }
            className="min-h-[48px] gap-1.5 active:opacity-60"
          >
            <View className="flex-row items-center gap-2">
              <Text className="min-w-0 shrink text-sm font-supaterm-medium" numberOfLines={1}>
                {commit.authors?.[0]?.login ?? resolve(msg("Unknown author"))}
              </Text>
              <Text className="rounded-md bg-subtle px-1.5 py-0.5 font-mono text-2xs text-foreground-muted">
                {commit.oid.slice(0, 7)}
              </Text>
              <Text className="ml-auto text-2xs text-foreground-muted">
                <RelativeTime timestamp={commit.committedDate} />
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Text className="min-w-0 flex-1 text-sm leading-5" numberOfLines={3}>
                {commit.messageHeadline}
              </Text>
              <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
            </View>
          </Pressable>
        </TimelineEvent>
      ),
    })),
  ];
  const events = orderByTime(unordered, (event) => event.date, newestFirst);
  if (activity.commentsTruncated || activity.reviewThreadsTruncated)
    events.push({
      key: "truncated",
      date: "",
      content: (
        <Text className="py-3 text-xs text-foreground-muted">
          <T>More activity is available on the provider.</T>
        </Text>
      ),
    });
  return events;
}
