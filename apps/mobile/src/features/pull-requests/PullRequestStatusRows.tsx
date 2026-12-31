import { updatedAgo } from "@supaterm/client-runtime/relative-time";
import { RelativeTime } from "../../components/RelativeTime";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { parsePullRequestAnchor } from "@supaterm/shared/pullRequestAnchor";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type {
  PullRequestAction,
  PullRequestDetail,
  PullRequestSummary,
  PullRequestListEntry,
} from "@supaterm/contracts/pullRequest";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import Animated from "react-native-reanimated";
import { PR_ROW_LAYOUT, PR_DISCLOSURE_ENTER, PR_ROW_EXIT } from "./pullRequestAnimations";
import { T, useGT, useMessages, plural, select, part } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useInlineConfirm } from "../../lib/useInlineConfirm";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { PullRequestAvatar, PullRequestDiffStats } from "./PullRequestPresentation";
import { PullRequestCardRow } from "./PullRequestControls";
import { PullRequestAgentRow } from "./PullRequestAgentRow";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { allowedPullRequestUpdateMethods } from "@supaterm/client-runtime/pull-request-actions";
import { PR_ACTION_ICONS, pullRequestActionLabel } from "./pullRequestActions";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import {
  checkStatus,
  isFailingCheck,
  pullRequestBranchSummary,
  pullRequestChecksSummary,
  pullRequestReviewSummary,
  pullRequestStatus,
} from "./pullRequestStatus";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";
import { usePullRequestAction } from "./usePullRequestAction";
import { usePullRequestAgentActions } from "./usePullRequestAgentActions";

type RowProps = { readonly pr: PullRequestDetail; readonly params: PullRequestParams };
const STATUS_ACTIONS: readonly PullRequestAction[] = [
  "ready",
  "draft",
  "close",
  "reopen",
  "revert",
];
const CHECK_PRIORITY = {
  failure: 0,
  "action-required": 1,
  pending: 2,
  cancelled: 3,
  neutral: 4,
  skipped: 5,
  success: 6,
};

type IdentityProps = {
  readonly pr: PullRequestDetail | PullRequestListEntry | PullRequestSummary;
  readonly action: ReturnType<typeof usePullRequestAction>;
};

function BranchChip({ branch, side }: { readonly branch: string; readonly side: "base" | "head" }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        side === "base" ? gt`Copy base branch ${{ branch }}` : gt`Copy head branch ${{ branch }}`
      }
      onPress={() => copyTextWithHaptic(branch, { target: `${side} branch` })}
      className={`${side === "base" ? "max-w-[50%]" : "shrink"} min-h-[44px] min-w-[44px] justify-center active:opacity-70 android:min-h-[48px] android:min-w-[48px]`}
    >
      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        className="rounded-md bg-subtle px-2 py-1 text-center font-mono text-2xs text-foreground-muted"
      >
        {branch}
      </Text>
    </Pressable>
  );
}

export function PullRequestIdentity(props: IdentityProps) {
  const gt = useGT();
  const { pr } = props;
  return (
    <View className="gap-2.5">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <PullRequestStatusMenu {...props} />
        <View className="max-w-full flex-row flex-wrap items-center gap-2">
          <PullRequestDiffStats
            additions={pr.additions ?? 0}
            deletions={pr.deletions ?? 0}
            compact
          />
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
          ) : null}
        </View>
      </View>
      <Text selectable className="text-lg font-supaterm-semibold leading-6">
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
      <View className="-mt-2 flex-row items-center gap-1.5">
        <BranchChip side="base" branch={pr.baseBranch} />
        <SymbolView name="arrow.left" size={11} tintColorClassName="accent-icon-muted" />
        <BranchChip side="head" branch={pr.headBranch} />
      </View>
    </View>
  );
}

function PullRequestStatusMenu({ pr, action }: IdentityProps) {
  const actions = STATUS_ACTIONS.filter(action.available);
  const gt = useGT();
  const m = useMessages();
  const status = pullRequestStatus({ state: pr.state, isDraft: pr.isDraft === true }, m);
  const terminology = sourceControlClients.get(pr.provider).changeRequest;
  const term = changeRequestTermKind(terminology);
  const trigger = (
    <Pressable
      accessibilityRole={actions.length ? "button" : undefined}
      accessibilityLabel={gt`${select(
        { term },
        {
          mr: "Merge request",
          cr: "Change request",
          other: "Pull request",
        },
      )} status, ${{ status: status.label }}`}
      disabled={!actions.length}
      hitSlop={8}
      className={`min-h-7 flex-row items-center gap-1.5 rounded-full px-2.5 active:opacity-70 ${status.background}`}
    >
      <SymbolView name={status.icon} size={14} tintColorClassName={status.tint} />
      <Text className={`text-xs font-supaterm-medium ${status.text}`}>{status.label}</Text>
      {actions.length ? (
        <SymbolView name="chevron.down" size={9} tintColorClassName={status.tint} />
      ) : null}
    </Pressable>
  );
  if (!actions.length) return trigger;
  return (
    <Menu
      title={gt`${select(
        { term },
        {
          mr: "Merge request",
          cr: "Change request",
          other: "Pull request",
        },
      )} status`}
      actions={actions.map((id) => ({
        id,
        title: pullRequestActionLabel(id, terminology, m),
        image: PR_ACTION_ICONS[id],
        attributes: { destructive: id === "close" },
      }))}
      onPressAction={({ nativeEvent }) => {
        const selected = actions.find((id) => id === nativeEvent.event);
        if (!selected) return;
        if (selected === "close") action.confirmClose();
        else if (selected === "revert")
          action.confirm(
            selected,
            pullRequestActionLabel("revert", terminology, m),
            gt`Open a new ${select(
              { term },
              {
                mr: "merge request",
                cr: "change request",
                other: "pull request",
              },
            )} that reverses these changes?`,
          );
        else void action.perform(selected);
      }}
    >
      {trigger}
    </Menu>
  );
}

function ApproveWorkflowsRow(props: { readonly count: number; readonly onApprove: () => void }) {
  const gt = useGT();
  const confirm = useInlineConfirm<"approve">();
  const { ref, onTouchStart, ...approval } = confirm.bind("approve", props.onApprove);
  return (
    <View ref={ref} onTouchStart={onTouchStart}>
      <PullRequestCardRow
        title={confirm.armed ? gt`Confirm approval` : gt`Approve workflows`}
        icon="checkmark"
        detail={
          confirm.armed
            ? gt`Review the workflow changes first.`
            : gt`${plural(
                { count: props.count },
                {
                  one: part`${{ count: props.count }} waiting for approval`,
                  other: part`${{ count: props.count }} waiting for approval`,
                },
              )}`
        }
        {...approval}
      />
    </View>
  );
}

export function PullRequestChecksRow(props: RowProps) {
  const linked = parsePullRequestAnchor(props.params.navigationUrl)?.kind === "checks";
  const [expanded, setExpanded] = useState(linked);
  const [seenNavigation, setSeenNavigation] = useState(props.params.navigationId);
  if (props.params.navigationId !== seenNavigation) {
    setSeenNavigation(props.params.navigationId);
    if (linked) setExpanded(true);
  }
  const gt = useGT();
  const m = useMessages();
  const checks = pullRequestChecksSummary(props.pr, m);
  const action = usePullRequestAction(props.params, props.pr);
  const definition = sourceControlClients.get(props.pr.provider);
  return (
    <Animated.View layout={PR_ROW_LAYOUT}>
      <PullRequestCardRow
        title={
          expanded && !props.pr.checks.length
            ? gt({ context: "CI checks row" })`Checks`
            : checks.title
        }
        icon={checks.icon}
        tint={checks.tint}
        value={checks.count}
        compact
        accessibilityLabel={gt`Checks, ${{ summary: checks.label }}`}
        expanded={expanded}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <Animated.View
          layout={PR_ROW_LAYOUT}
          entering={PR_DISCLOSURE_ENTER}
          exiting={PR_ROW_EXIT}
          className="border-y border-border-subtle bg-subtle"
        >
          {props.pr.state === "open" && props.pr.checks.some(isFailingCheck) ? (
            <PullRequestAgentRow {...props} task="feedback" title={gt`Fix failing checks`} />
          ) : null}
          {action.available("approve-workflows") ? (
            <ApproveWorkflowsRow
              key={JSON.stringify([
                pullRequestTarget(props.params),
                props.pr.headSha,
                props.pr.workflowApprovalsRequired,
              ])}
              count={props.pr.workflowApprovalsRequired ?? 0}
              onApprove={() => void action.perform("approve-workflows")}
            />
          ) : null}
          {[...props.pr.checks]
            .sort((a, b) => CHECK_PRIORITY[a.status] - CHECK_PRIORITY[b.status])
            .map((check, index, sorted) => {
              const status = checkStatus(check, m);
              const url = check.url;
              return (
                <View key={`${check.name}:${url}`}>
                  {sorted[index - 1]?.status !== check.status ? (
                    <View
                      accessibilityRole="header"
                      accessible
                      className="flex-row items-center gap-2.5 px-3.5 pt-3 pb-1"
                    >
                      <SymbolView name={status.icon} size={18} tintColorClassName={status.tint} />
                      <Text className="text-xs font-supaterm-medium text-foreground-muted">
                        {status.label}
                      </Text>
                    </View>
                  ) : null}
                  <Pressable
                    accessibilityRole={url ? "link" : undefined}
                    accessibilityLabel={[check.name, status.label, check.description]
                      .filter(Boolean)
                      .join(", ")}
                    onPress={url ? () => void tryOpenExternalUrl(url, "pull-request") : undefined}
                    className={`min-h-[44px] flex-row items-center gap-2 px-3.5 py-2 android:min-h-[48px] ${url ? "active:opacity-60" : ""}`}
                  >
                    <View className="min-w-0 flex-1 gap-1 pl-[27px]">
                      <Text className="text-sm">{check.name}</Text>
                      {check.description ? (
                        <Text
                          className="text-2xs text-foreground-muted"
                          numberOfLines={url ? 3 : undefined}
                        >
                          {check.description}
                        </Text>
                      ) : null}
                    </View>
                    {url ? (
                      <SymbolView
                        name="arrow.up.right"
                        size={13}
                        tintColorClassName="accent-icon-muted"
                      />
                    ) : null}
                  </Pressable>
                </View>
              );
            })}
          {!props.pr.checks.length ? (
            <Text className="px-4 py-3 text-xs text-foreground-muted">
              <T>No checks reported.</T>
            </Text>
          ) : null}
          <PullRequestCardRow
            compact
            title={gt`Open checks on provider`}
            icon="arrow.up.right"
            onPress={() =>
              void tryOpenExternalUrl(
                definition.changeRequestChecksUrl?.(props.pr.url) ?? props.pr.url,
                "pull-request",
              )
            }
          />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

export function PullRequestBranchRow(props: RowProps) {
  const action = usePullRequestAction(props.params, props.pr);
  const agent = usePullRequestAgentActions(props.params, props.pr);
  const gt = useGT();
  const m = useMessages();
  const methods = action.available("update-branch")
    ? allowedPullRequestUpdateMethods(props.pr)
    : [];
  const canResolve =
    agent.canAsk && props.pr.state === "open" && props.pr.mergeability === "conflicting";
  const summary = action.busy ? gt`Updating…` : pullRequestBranchSummary(props.pr, m);
  const clean = props.pr.mergeability === "mergeable";
  const conflicting = props.pr.mergeability === "conflicting";
  const row = (
    <PullRequestCardRow
      title={
        props.pr.mergeability === "conflicting"
          ? gt`Conflicts with ${{ branch: props.pr.baseBranch }}`
          : clean
            ? gt`No conflicts with ${{ branch: props.pr.baseBranch }}`
            : gt({ context: "git branch" })`Branch`
      }
      icon={
        conflicting ? PullRequestGlyph.conflicting : clean ? "checkmark.circle" : "arrow.branch"
      }
      tint={
        conflicting
          ? "accent-danger-foreground"
          : clean
            ? "accent-adaptive-emerald-600-400"
            : undefined
      }
      value={
        conflicting || (clean && props.pr.baseComparison !== "behind" && !action.busy)
          ? undefined
          : summary
      }
      compact
      menu={methods.length > 0 || canResolve}
      accessibilityLabel={gt`Branch, ${{ summary }}`}
    />
  );
  if (!methods.length && !canResolve) return row;
  return (
    <Menu
      title={gt({ context: "git branch" })`Branch`}
      actions={[
        ...(canResolve ? [agent.menuAction("conflicts")] : []),
        ...methods.map((id) => ({
          id,
          title: gt`Update with ${select(
            { method: id },
            {
              merge: "merge",
              rebase: "rebase",
              other: part`${{ method: id }}`,
            },
          )}`,
          image: "arrow.up.circle",
        })),
      ]}
      onPressAction={({ nativeEvent }) => {
        const method = methods.find((id) => id === nativeEvent.event);
        if (method) void action.perform("update-branch", method);
        else agent.select(nativeEvent.event);
      }}
    >
      {row}
    </Menu>
  );
}

export function PullRequestReviewersRow(props: RowProps) {
  const [expanded, setExpanded] = useState(false);
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const activity = useEnvironmentQuery(
    composerPullRequests.activity(pullRequestTarget(props.params)),
  );
  const summary = pullRequestReviewSummary(props.pr, activity.data, m);
  const canWrite = useAtomValue(
    composerPullRequests.requestReviewers.permissionAtom(
      pullRequestTarget(props.params).environmentId,
    ),
  );
  const connected = usePullRequestConnected(props.params.environmentId);
  const canRequest =
    connected &&
    canWrite &&
    props.pr.state === "open" &&
    props.pr.capabilities.reviewers.request &&
    props.pr.viewerPermissions.requestReviewers;
  return (
    <Animated.View layout={PR_ROW_LAYOUT}>
      <PullRequestCardRow
        title={summary.title}
        icon={summary.icon}
        tint={summary.tint}
        value={summary.count}
        compact
        expanded={expanded}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded ? (
        <Animated.View
          layout={PR_ROW_LAYOUT}
          entering={PR_DISCLOSURE_ENTER}
          exiting={PR_ROW_EXIT}
          className="border-y border-border-subtle bg-subtle"
        >
          {summary.reviews.map((review) => (
            <View
              key={review.id}
              accessibilityLabel={`${review.author?.login ?? gt`Unknown reviewer`}, ${
                review.reviewState === "APPROVED"
                  ? review.outdated
                    ? gt`Approved before the latest commit`
                    : gt({ context: "review state" })`Approved`
                  : review.reviewState === "CHANGES_REQUESTED"
                    ? gt`Changes requested`
                    : gt({ context: "review state" })`Commented`
              }`}
              className="min-h-[48px] flex-row items-center gap-2.5 px-3.5 py-2"
            >
              <SymbolView
                name={
                  review.reviewState === "APPROVED"
                    ? "checkmark"
                    : review.reviewState === "CHANGES_REQUESTED"
                      ? "plusminus"
                      : "bubble.left"
                }
                size={18}
                tintColorClassName={
                  review.reviewState === "APPROVED" && !review.outdated
                    ? "accent-adaptive-emerald-600-400"
                    : review.reviewState === "CHANGES_REQUESTED"
                      ? "accent-danger-foreground"
                      : "accent-icon-muted"
                }
              />
              <PullRequestAvatar actor={review.author} size={24} />
              <Text className="min-w-0 flex-1 text-sm font-supaterm-medium" numberOfLines={1}>
                {review.author?.login ?? gt`Unknown reviewer`}
              </Text>
              {review.reviewState === "APPROVED" && review.outdated ? (
                <Text className="max-w-[40%] text-2xs text-foreground-muted">{gt`Outdated`}</Text>
              ) : null}
            </View>
          ))}
          {props.pr.reviewers
            .filter(
              (reviewer) =>
                !summary.reviews.some(
                  (review) => review.author?.login.toLowerCase() === reviewer.login.toLowerCase(),
                ),
            )
            .map((reviewer) => (
              <View
                key={reviewer.login}
                accessibilityLabel={gt`${{ login: reviewer.login }}, Review requested`}
                className="min-h-[48px] flex-row items-center gap-2.5 px-3.5 py-2"
              >
                <SymbolView name="clock" size={18} tintColorClassName="accent-icon-muted" />
                <PullRequestAvatar actor={reviewer} size={24} />
                <Text className="min-w-0 flex-1 text-sm font-supaterm-medium" numberOfLines={1}>
                  {reviewer.login}
                </Text>
              </View>
            ))}
          {canRequest ? (
            <PullRequestCardRow
              compact
              title={gt`Request review`}
              icon="person.badge.plus"
              onPress={() => navigation.navigate("PullRequestReviewers", props.params)}
            />
          ) : (
            <PullRequestCardRow
              compact
              title={gt`View reviewers on provider`}
              icon="arrow.up.right"
              onPress={() => void tryOpenExternalUrl(props.pr.url, "pull-request")}
            />
          )}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
