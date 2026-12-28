import { toastManager } from "../ui/toast";
import { useAtomValue } from "@effect/atom-react";
import { agentRequestDisplayIsLogRow } from "@supaterm/client-runtime/agent-request";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  HANDOFF_LINK_DEFAULT_ACCESS,
  handoffLinkCandidates,
  handoffRequestDisplay,
  type HandoffRequestItem,
  handoffRequestTarget,
  sameHandoffLink,
} from "@supaterm/client-runtime/handoff-request";
import { machineLinkInput, linkRequestFailureMessage } from "@supaterm/client-runtime/link-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AuthAccessWriteScope, type AuthMcpClientAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@supaterm/contracts/orchestrationV2";
import * as Result from "effect/Result";
import { T, msg, useGT, useMessages } from "gt-react";
import { CheckIcon, LockIcon, MinusIcon, MonitorIcon } from "@supaterm/icons";
import { useRef, useState } from "react";

import { canMoveComposerDraft } from "~/composerDraftStore";
import { mintPairingCodeOn } from "~/state/peerPairingCode";
import { peerLinkEnvironment, useLinkableMachines } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentsWithScope } from "~/state/session";
import {
  canMoveThreadsAtom,
  REMOVE_PASTED_KEYS_BEFORE_HANDOFF,
  threadHandoffEnvironment,
} from "~/state/threadHandoff";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { LinkAccessPicker } from "../settings/LinkAccessPicker";
import { useHandoffProject } from "./useHandoffProject";
import { WorkLogRow } from "./WorkLog";

const TITLE = msg("Move this thread");

export function HandoffRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly item: HandoffRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
}) {
  const m = useMessages();
  const display = handoffRequestDisplay(props.item, props.visibility, m);
  if (!agentRequestDisplayIsLogRow(display)) {
    return <PendingHandoffRequest environmentId={props.environmentId} item={props.item} />;
  }
  const Icon =
    display.kind === "pending-elsewhere" ? LockIcon : display.accepted ? CheckIcon : MinusIcon;
  return (
    <WorkLogRow
      data-v2-item-type={props.item.type}
      icon={<Icon className="size-3.5 text-icon-muted" aria-hidden />}
      label={
        <>
          {m(TITLE)} · {display.label}
        </>
      }
    />
  );
}

function PendingHandoffRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: HandoffRequestItem;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props;
  const threadRef = { environmentId: props.environmentId, threadId: item.threadId };
  const canMove = useAtomValue(canMoveThreadsAtom(props.environmentId));
  const targets = useEnvironmentQuery(
    threadHandoffEnvironment.options({
      environmentId: props.environmentId,
      input: { threadId: item.threadId },
    }),
  );
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const cancel = useAtomCommand(threadHandoffEnvironment.cancel, { reportFailure: false });
  const link = useAtomCommand(peerLinkEnvironment.link, {
    reportFailure: false,
    reportDefect: false,
  });
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const [access, setAccess] = useState<AuthMcpClientAccess>(HANDOFF_LINK_DEFAULT_ACCESS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const options = targets.data?.options ?? [];
  const candidates = handoffLinkCandidates(useLinkableMachines(props.environmentId, true));
  const mayLink = useEnvironmentsWithScope(candidates, AuthAccessWriteScope);
  const mayLinkHere = useAtomValue(peerLinkEnvironment.link.permissionAtom(props.environmentId));
  const linkable = candidates.filter(
    (machine) =>
      targets.data !== null &&
      mayLinkHere &&
      mayLink.has(machine.environmentId) &&
      !options.some((option) => option.environmentId === machine.environmentId),
  );
  const wanted = picked ?? item.environmentId;
  const toLink = linkable.find((machine) => machine.environmentId === wanted);
  const chosen = toLink === undefined ? handoffRequestTarget(options, wanted) : undefined;
  const target = toLink ?? chosen;
  const mayRemember = useAtomValue(
    peerLinkEnvironment.setAutomaticMoves.permissionAtom(props.environmentId),
  );
  const eligible =
    mayRemember && canMove && chosen?.rememberLink !== undefined ? chosen : undefined;
  const [remembered, setRemembered] = useState<typeof eligible>();
  const remember = sameHandoffLink(eligible, remembered);
  const pick = (id: EnvironmentId) => {
    setPicked(id);
    setRemembered(undefined);
  };
  const suggestedProject =
    target?.environmentId === item.environmentId ? item.projectId : undefined;
  const needsProject =
    suggestedProject === undefined &&
    (toLink !== undefined
      ? targets.data?.scratch !== true
      : chosen?.projectSelectionRequired === true);
  const project = useHandoffProject(
    threadRef,
    target?.environmentId,
    needsProject,
    submitting || !canMove,
    chosen?.projectChoices,
  );

  const answer = async (send: () => ReturnType<typeof start> | ReturnType<typeof cancel>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const result = await send().finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success" && result.value && "rememberFailed" in result.value) {
      toastManager.add({ type: "warning", title: gt`Could not update automatic thread moves` });
    }
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    setError(
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        gt`The thread could not be moved.`,
    );
  };
  const disabled = submitting || !canMove;

  const move = (environmentId: EnvironmentId, projectId?: ProjectId) =>
    start({
      environmentId: props.environmentId,
      input: {
        threadId: item.threadId,
        environmentId,
        turnItemId: item.id,
        ...(remember && eligible?.rememberLink ? { rememberLink: eligible.rememberLink } : {}),
        ...(projectId === undefined ? {} : { projectId }),
      },
    });

  const linkTo = async (machine: (typeof linkable)[number]): Promise<unknown> => {
    const code = await mintPairingCodeOn(machine.environmentId, access);
    if (Result.isFailure(code)) return code.failure;
    const input = machineLinkInput(machine, code.success, access);
    if (input === null) return "interrupted";
    const linked = await link({
      environmentId: props.environmentId,
      input,
    });
    if (linked._tag !== "Failure") return null;
    return isAtomCommandInterrupted(linked) ? "interrupted" : squashAtomCommandFailure(linked);
  };

  const linkAndMove = async (machine: (typeof linkable)[number], projectId?: ProjectId) => {
    if (inFlight.current) return;
    if (!canMoveComposerDraft(threadRef)) {
      setError(m(REMOVE_PASTED_KEYS_BEFORE_HANDOFF));
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const failure = await linkTo(machine);
    inFlight.current = false;
    setSubmitting(false);
    if (failure !== null) {
      if (failure !== "interrupted") setError(linkRequestFailureMessage(failure, m));
      return;
    }
    targets.refresh();
    await answer(() => move(machine.environmentId, projectId));
  };

  const moveToTarget = (projectId?: ProjectId) => {
    if (toLink !== undefined) void linkAndMove(toLink, projectId);
    else if (chosen !== undefined) void answer(() => move(chosen.environmentId, projectId));
  };

  return (
    <section
      data-v2-item-type={item.type}
      aria-label={m(TITLE)}
      className="flex min-w-0 flex-col rounded-xl border border-border/60 bg-card p-1"
    >
      <div className="flex min-h-9 min-w-0 items-center gap-2 px-2.5 pb-1">
        <MonitorIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        <h3 className="min-w-0 flex-1 text-sm font-medium text-foreground">
          <T>Move this thread to another machine?</T>
        </h3>
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-background px-2.5 pt-2 pb-2.5">
        <p className="min-w-0 px-1 text-xs text-muted-foreground">
          <T>
            It moves with its conversation and its code, uncommitted changes included. This copy
            becomes read-only.
          </T>
        </p>
        <Select
          value={target?.environmentId ?? null}
          disabled={disabled || (options.length === 0 && linkable.length === 0)}
          onValueChange={(value) => {
            if (value) pick(value);
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Machine to continue on`}>
            <SelectValue>
              {target?.label ??
                (targets.data === null && targets.error === null
                  ? gt`Asking linked machines…`
                  : gt`Choose a machine`)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {options.map((option) => (
              <SelectItem
                key={option.environmentId}
                value={option.environmentId}
                disabled={option.reason !== null && !option.projectSelectionRequired}
              >
                {option.reason === null || option.projectSelectionRequired
                  ? option.label
                  : `${option.label}: ${option.reason}`}
              </SelectItem>
            ))}
            {linkable.map((machine) => (
              <SelectItem key={machine.environmentId} value={machine.environmentId}>
                {gt`${{ machine: machine.label }} (not linked yet)`}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {toLink !== undefined ? (
          <div className="flex min-w-0 flex-col gap-2">
            <p className="px-1 text-xs text-muted-foreground">
              {gt`This machine is not linked to ${{ machine: toLink.label }} yet. Moving the thread links them first, with a code this device creates there. Choose what agents here may do there.`}
            </p>
            <LinkAccessPicker value={access} onChange={setAccess} disabled={disabled} forWriting />
          </div>
        ) : null}
        {project.picker}
        {needsProject && project.picker === null && project.clone === undefined ? (
          <p className="px-1 text-xs text-muted-foreground">
            {chosen?.reason ?? gt`No project is available on this machine.`}
          </p>
        ) : null}
        {(error ?? targets.error) !== null ? (
          <p role="alert" className="px-1 text-xs text-destructive">
            {error ?? targets.error}
          </p>
        ) : !canMove ? (
          <p className="px-1 text-xs text-muted-foreground">
            <T>Only someone who can run agents on this machine can move it or decline.</T>
          </p>
        ) : null}
        {eligible !== undefined ? (
          <label className="flex cursor-pointer items-center gap-2 px-1 py-1 text-xs text-foreground">
            <Checkbox
              checked={remember}
              onCheckedChange={(checked) => setRemembered(checked ? eligible : undefined)}
              disabled={disabled}
            />
            <span className="min-w-0 wrap-anywhere">{gt`Always allow moves to ${{ machine: eligible.label }}`}</span>
          </label>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Button
            type="button"
            disabled={
              disabled ||
              target === undefined ||
              (needsProject && !project.projectId && !project.clone)
            }
            onClick={() => {
              if (project.clone) project.clone(moveToTarget);
              else moveToTarget(project.projectId ?? suggestedProject);
            }}
          >
            {project.clone ? (
              gt`Add project and move`
            ) : toLink === undefined ? (
              <T>Move</T>
            ) : (
              <T>Link and move</T>
            )}
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            disabled={disabled}
            onClick={() =>
              void answer(() =>
                cancel({
                  environmentId: props.environmentId,
                  input: { threadId: item.threadId, turnItemId: item.id },
                }),
              )
            }
          >
            <T>Not now</T>
          </Button>
        </div>
      </div>
    </section>
  );
}
