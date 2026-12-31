import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import type {
  PullRequestActionInput,
  PullRequestDetail,
  PullRequestMergeMethod,
} from "@supaterm/contracts/pullRequest";
import { resolveProjectSettings } from "@supaterm/shared/projectSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SplitButton } from "../../components/ui/SplitButton";
import { useEnvironmentServerConfig } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { composerPullRequests } from "../../state/pull-requests";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  allowedPullRequestMergeMethods,
  canPerformPullRequestAction,
} from "@supaterm/client-runtime/pull-request-actions";
import {
  mergeMethodKind,
  mergeUnavailableReason,
  MERGE_METHODS,
  PR_ACTION_ICONS,
  pullRequestActionLabel,
  resolveMergeMethod,
} from "./pullRequestActions";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import {
  pullRequestStackMerge,
  pullRequestStackMergeLabel,
  singlePullRequestMergeAllowed,
} from "./pullRequestStack";
import { pullRequestTarget, type PullRequestParams } from "./usePullRequestDiff";
import { usePullRequestAction } from "./usePullRequestAction";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { PullRequestGlyph } from "./pullRequestGlyphs";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import type { PullRequestStackState } from "./usePullRequestStack";
import { playOutcomeHaptic } from "../../lib/outcomeHaptic";
import * as Haptics from "expo-haptics";
import { useInlineConfirm } from "../../lib/useInlineConfirm";
import { useGT, useMessages, select, part } from "gt-react-native";

export function PullRequestMergeControls(props: {
  readonly pr: PullRequestDetail;
  readonly params: PullRequestParams;
  readonly stack: PullRequestStackState;
}) {
  const gt = useGT();
  const m = useMessages();
  const { pr, stack } = props;
  const terminology = sourceControlClients.get(pr.provider).changeRequest;
  const target = pullRequestTarget(props.params);
  const permissions = usePullRequestPermissions(props.params, pr);
  const stateAction = usePullRequestAction(props.params, pr);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const serverSettings = useEnvironmentServerConfig(target.environmentId)?.settings;
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const { busy, perform } = useMergeAction(props.params, stack, pr.provider);
  const [selectedMethod, setSelectedMethod] = useState<PullRequestMergeMethod | null>(null);
  const methods = allowedPullRequestMergeMethods(pr);
  const method = resolveMergeMethod(
    pr,
    selectedMethod,
    serverSettings
      ? resolveProjectSettings(serverSettings, target.input.projectId).settings
          .pullRequestMergeMethod
      : null,
    AsyncResult.isSuccess(preferences) ? preferences.value.pullRequestMergeMethod : undefined,
  );
  const scope = stack.stack ? pullRequestStackMerge(stack.stack, pr.number, terminology, m) : null;
  const canMergeSingle = singlePullRequestMergeAllowed({
    supportsStackActions: stack.supportsStackActions,
    hasStack: stack.stack !== null,
    isFresh: stack.isFresh,
  });
  const checkingStack =
    permissions.connected && stack.supportsStackActions && !stack.isFresh && !stack.error;
  const reason =
    (!permissions.connected
      ? gt`Reconnect to merge.`
      : mergeUnavailableReason(pr, permissions.canWrite, terminology, m)) ??
    (stack.stack
      ? !stack.supportsStackActions
        ? gt`This environment can display stacks but cannot merge them.`
        : !stack.isFresh
          ? gt`Refresh the stack before merging.`
          : scope?.reason
      : !canMergeSingle
        ? stack.error
          ? gt`Couldn't check stack membership. Refresh before merging.`
          : gt`Checking stack membership…`
        : null);
  const canMerge = !pr.mergeQueue && !busy && method !== undefined && !reason;
  const label = method
    ? scope && scope.layers.length > 1
      ? gt`${select(
          { kind: mergeMethodKind(method) },
          {
            squash: part`Squash and merge stack (${{ count: scope.layers.length }})`,
            merge: part`Create a merge commit stack (${{ count: scope.layers.length }})`,
            rebase: part`Rebase and merge stack (${{ count: scope.layers.length }})`,
            other: part`Fast-forward merge stack (${{ count: scope.layers.length }})`,
          },
        )}`
      : m(MERGE_METHODS[method].title)
    : gt`Merge unavailable`;
  const nextAction =
    pr.state === "closed" ? "reopen" : pr.state === "open" && pr.isDraft ? "ready" : null;
  // States the button itself names, instead of a reason line under it. Draft and
  // closed offer their way forward when the viewer can take it.
  const status: {
    label: string;
    icon: AppSymbolName;
    final?: boolean;
    action?: "ready" | "reopen";
  } | null =
    nextAction && stateAction.available(nextAction)
      ? {
          label: pullRequestActionLabel(nextAction, terminology, m),
          icon: PR_ACTION_ICONS[nextAction],
          final: nextAction === "reopen",
          action: nextAction,
        }
      : pr.state === "merged"
        ? {
            label: gt({ context: "pull request state" })`Merged`,
            icon: PullRequestGlyph.merged,
            final: true,
          }
        : pr.state === "closed"
          ? {
              label: gt({ context: "pull request state" })`Closed`,
              icon: PullRequestGlyph.closed,
              final: true,
            }
          : pr.isDraft
            ? {
                label: gt({ context: "pull request state" })`Draft`,
                icon: PullRequestGlyph.draft,
              }
            : pr.mergeQueue
              ? {
                  label: gt`Queued (#${{ position: pr.mergeQueue.position }}, ${select({ state: pr.mergeQueue.state }, { queued: "waiting", mergeable: "ready to merge", unmergeable: "cannot merge", locked: "locked", other: "awaiting checks" })})`,
                  icon: "clock",
                }
              : pr.mergeability === "conflicting"
                ? { label: gt`Resolve conflicts to merge`, icon: PullRequestGlyph.conflicting }
                : pr.autoMergeEnabled
                  ? {
                      label: pr.autoMergeMethod
                        ? gt`Auto-merge pending (${select(
                            { kind: mergeMethodKind(pr.autoMergeMethod) },
                            {
                              squash: "squash",
                              merge: "merge",
                              rebase: "rebase",
                              fastForward: "fast-forward",
                              other: part`${{ method: pr.autoMergeMethod }}`,
                            },
                          )})`
                        : gt`Auto-merge pending`,
                      icon: "clock",
                    }
                  : checkingStack && !busy
                    ? { label: gt`Checking stack…`, icon: PullRequestGlyph.merged }
                    : null;
  const cancelLabel = pr.mergeQueue ? gt`Remove from queue` : gt`Disable auto-merge`;
  const autoAction = pr.autoMergeEnabled ? "disable-auto-merge" : "enable-auto-merge";
  // A stack auto-merge request on this layer also covers the open layers below it.
  const stackAutoMerge =
    stack.stack !== null &&
    stack.supportsStackActions &&
    stack.isFresh &&
    pr.capabilities.stackAutoMerge === true;
  const canAutoMerge =
    !busy &&
    !stateAction.busy &&
    (autoAction === "disable-auto-merge" ||
      (stack.stack ? stackAutoMerge && scope !== null && !scope.reason : canMergeSingle)) &&
    permissions.canWrite &&
    canPerformPullRequestAction(pr, autoAction);
  const confirm = useInlineConfirm<string>({ screenReaderTimeoutMs: 30_000 });
  const mergeInput = {
    ...target.input,
    ...(pr.headSha ? { expectedHeadSha: pr.headSha } : {}),
    ...(method ? { mergeMethod: method } : {}),
    ...(stack.stack && scope
      ? { stackNumber: stack.stack.number, expectedStackHeads: scope.heads }
      : {}),
  };
  const autoInput =
    autoAction === "enable-auto-merge"
      ? ({ ...mergeInput, action: autoAction } as const)
      : ({
          ...target.input,
          action: autoAction,
          ...(stack.stack &&
          !pr.mergeQueue &&
          stack.supportsStackActions &&
          pr.capabilities.stackAutoMerge
            ? { stackNumber: stack.stack.number }
            : {}),
        } as const);
  const base = stack.stack?.base ?? pr.baseBranch;
  const autoKey = JSON.stringify([target.environmentId, autoInput, base, Boolean(pr.mergeQueue)]);
  const input =
    canAutoMerge && confirm.armed === autoKey
      ? autoInput
      : ({ ...mergeInput, action: "merge" } as const);
  const action = input.action;
  const primaryStatus = action === "merge" ? status : null;
  const actionKey =
    action === "merge"
      ? JSON.stringify([target.environmentId, input, base, canMerge && !status])
      : autoKey;
  const stateChange = primaryStatus?.action;
  const disabled = stateChange ? stateAction.busy : action === "merge" && (!canMerge || !!status);
  const { ref, onTouchStart, accessibilityHint, onPress } = confirm.bind(actionKey, () => {
    if (!disabled) void perform(input);
  });
  const confirming = confirm.armed === actionKey;
  const autoLabel =
    autoAction === "enable-auto-merge"
      ? gt`Enable auto-merge?`
      : pr.mergeQueue
        ? gt`Remove from queue?`
        : gt`Disable auto-merge?`;
  const autoMessage = () =>
    autoAction === "disable-auto-merge"
      ? gt`Stop the provider from automatically merging this ${select({ term: changeRequestTermKind(terminology) }, { mr: "merge request", cr: "change request", other: "pull request" })}.`
      : stackAutoMerge && scope
        ? gt`Merge ${{ layers: scope.layers.map((layer) => `#${layer.number}`).join(" → ") }} into ${{ base: stack.stack?.base ?? "" }} using ${select({ kind: mergeMethodKind(method) }, { squash: "squash", merge: "merge", rebase: "rebase", fastForward: "fast-forward", other: part`${{ method: method ?? "" }}` })} once their requirements are met. This may happen immediately.`
        : gt`Merge #${{ number: pr.number }} using ${select({ kind: mergeMethodKind(method) }, { squash: "squash", merge: "merge", rebase: "rebase", fastForward: "fast-forward", other: part`${{ method: method ?? "" }}` })} when its requirements are met. This may happen immediately.`;
  const confirmationLabel = action === "merge" ? gt`Confirm merge` : autoLabel;
  const message = !confirming
    ? null
    : action !== "merge"
      ? autoMessage()
      : scope
        ? gt`Merge ${{ layers: scope.layers.map((layer) => `#${layer.number}`).join(" → ") }} into ${{ base: stack.stack?.base ?? "" }} using ${select({ kind: mergeMethodKind(method) }, { squash: "squash", merge: "merge", rebase: "rebase", fastForward: "fast-forward", other: part`${{ method: method ?? "" }}` })}. Layers above #${{ number: pr.number }} stay open.`
        : gt`Merge #${{ number: pr.number }} into ${{ branch: pr.baseBranch }} using ${select({ kind: mergeMethodKind(method) }, { squash: "squash", merge: "merge", rebase: "rebase", fastForward: "fast-forward", other: part`${{ method: method ?? "" }}` })}.`;
  if (
    status?.final &&
    !stateChange &&
    !stateAction.busy &&
    !busy &&
    !(stack.error && stack.supportsStackActions)
  )
    return null;
  const buttonLabel =
    busy || stateAction.busy
      ? gt`Working…`
      : !permissions.connected
        ? gt`Reconnect to merge`
        : confirming
          ? confirmationLabel
          : (status?.label ?? label);
  return (
    <View className="gap-2 border-t border-border-subtle p-3">
      <View ref={ref} onTouchStart={onTouchStart}>
        <SplitButton
          label={buttonLabel}
          accessibilityHint={accessibilityHint}
          accessibilityLabel={
            message
              ? `${buttonLabel}\n${message}`
              : scope && !status && !busy && permissions.connected
                ? pullRequestStackMergeLabel(label, scope.layers.length, pr.number, m)
                : buttonLabel
          }
          icon={confirming ? "checkmark" : (status?.icon ?? PullRequestGlyph.merged)}
          disabled={disabled}
          loading={
            busy || stateAction.busy || (action === "merge" && !stateChange && checkingStack)
          }
          onPress={stateChange ? () => void stateAction.perform(stateChange) : onPress}
          onOpenMenu={() => confirm.disarm()}
          menuTitle={gt`Merge options`}
          actions={
            status?.final
              ? []
              : [
                  ...(pr.mergeQueue ? [] : methods).map((id) => ({
                    id,
                    title: m(MERGE_METHODS[id].title),
                    state: id === method ? ("on" as const) : ("off" as const),
                    attributes: { disabled: !canMerge && !canAutoMerge },
                  })),
                  ...(canAutoMerge
                    ? [
                        {
                          id: autoAction,
                          title: pr.autoMergeEnabled ? cancelLabel : gt`Enable auto-merge`,
                        },
                      ]
                    : []),
                ]
          }
          onPressAction={(id) => {
            const selected = methods.find((method) => method === id);
            if (selected) {
              if (selected !== method) void Haptics.selectionAsync();
              setSelectedMethod(selected);
              void savePreferences({ pullRequestMergeMethod: selected });
            } else if (id === autoAction && canAutoMerge) {
              const hint = gt`To confirm, activate the button before Merge options.`;
              confirm.arm(autoKey, `${autoLabel} ${hint} ${autoMessage()}`);
            }
          }}
        />
      </View>
      {message ? (
        <Text
          accessible={false}
          importantForAccessibility="no"
          className="px-1 text-xs text-foreground-muted"
        >
          {message}
        </Text>
      ) : permissions.connected && !status && reason ? (
        <Text className="px-1 text-xs text-foreground-muted">{reason}</Text>
      ) : null}
      {stack.error && stack.supportsStackActions ? (
        <Button label={gt`Retry stack lookup`} tone="text" onPress={stack.refresh} />
      ) : null}
    </View>
  );
}

function useMergeAction(
  params: PullRequestParams,
  stack: PullRequestStackState,
  provider: PullRequestDetail["provider"],
) {
  const gt = useGT();
  const m = useMessages();
  const target = pullRequestTarget(params);
  const terminology = sourceControlClients.get(provider).changeRequest;
  const runAction = useAtomCommand(composerPullRequests.runAction, {
    reportFailure: false,
  });
  const refreshDetail = useAtomRefresh(composerPullRequests.detail(target));
  const refreshActivity = useAtomRefresh(composerPullRequests.activity(target));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const perform = async (input: PullRequestActionInput) => {
    if (pending.current) return;
    const method = input.mergeMethod;
    pending.current = true;
    setBusy(true);
    const response = await runAction({
      ...target,
      input:
        input.action === "merge" && method && input.stackNumber === undefined
          ? {
              ...input,
              resolveMergeMethod: (fresh) => {
                if (
                  !canPerformPullRequestAction(fresh, "merge") ||
                  !allowedPullRequestMergeMethods(fresh).includes(method)
                )
                  throw new Error(
                    gt`The ${select(
                      { term: changeRequestTermKind(terminology) },
                      {
                        mr: "merge request",
                        cr: "change request",
                        other: "pull request",
                      },
                    )} changed. Refresh before merging.`,
                  );
                return method;
              },
            }
          : input,
    });
    // A stack can partly merge before the provider reports a failure.
    if (!AsyncResult.isSuccess(response)) refreshDetail();
    refreshActivity();
    stack.refresh();
    pending.current = false;
    setBusy(false);
    playOutcomeHaptic(AsyncResult.isSuccess(response));
    if (AsyncResult.isFailure(response)) {
      const cause = squashAtomCommandFailure(response);
      Dialog.alert(
        gt`Couldn't complete the merge action`,
        cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : gt`Try again.`,
      );
    }
  };
  return { busy, perform };
}
