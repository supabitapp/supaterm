import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import { WorkLogStaticRow } from "./work-log-layout";
import { agentRequestDisplayIsLogRow } from "@supaterm/client-runtime/agent-request";
import {
  HANDOFF_LINK_DEFAULT_ACCESS,
  handoffLinkCandidates,
  handoffRequestDisplay,
  type HandoffRequestItem,
  handoffRequestTarget,
  sameHandoffLink,
} from "@supaterm/client-runtime/handoff-request";
import {
  machineLinkInput,
  linkRequestFailureMessage,
  type LinkableMachine,
} from "@supaterm/client-runtime/link-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AuthAccessWriteScope, type AuthMcpClientAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@supaterm/contracts/orchestrationV2";
import * as Result from "effect/Result";
import { T, msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { SettingsSection } from "../settings/components/SettingsSection";
import { peerLinkEnvironment, useLinkableMachines } from "../../state/peerLinks";
import { mintPairingCodeOn } from "../../state/peerPairingCode";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { threadHandoffEnvironment, useCanMoveThreads } from "../../state/threadHandoff";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadHasQueuedMessages, useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useHandoffProject } from "./useHandoffProject";
import { LINK_ACCESS_CHOICES } from "./thread-settings-options";

const TITLE = msg("Move this thread");
const LOCK_SYMBOL: AppSymbolName = { ios: "lock", android: "lock" };

export function HandoffRequestCard(props: {
  readonly environmentId: EnvironmentId;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly iconColor: ColorValue;
  readonly continuesWorkLog?: boolean | undefined;
}) {
  const m = useMessages();
  const { item, visibility } = props.projectedItem;
  if (item.type !== "handoff_request") return null;
  const display = handoffRequestDisplay(item, visibility, m);
  if (!agentRequestDisplayIsLogRow(display)) {
    return <PendingHandoffRequest environmentId={props.environmentId} item={item} />;
  }
  const icon: AppSymbolName =
    display.kind === "pending-elsewhere" ? LOCK_SYMBOL : display.accepted ? "checkmark" : "minus";
  return (
    <WorkLogStaticRow symbol={icon} iconColor={props.iconColor} continues={props.continuesWorkLog}>
      {m(TITLE)} · {display.label}
    </WorkLogStaticRow>
  );
}

function PendingHandoffRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: HandoffRequestItem;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props;
  const canMove = useCanMoveThreads(props.environmentId);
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
  const [busy, setBusy] = useState<"move" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const outboxWaiting = useQueuedThreadKeys().has(
    scopedThreadKey(props.environmentId, item.threadId),
  );
  const options = targets.data?.options ?? [];
  const mayLinkHere = useAtomValue(peerLinkEnvironment.link.permissionAtom(props.environmentId));
  const linkable = handoffLinkCandidates(useLinkableMachines(props.environmentId, true)).filter(
    (machine) =>
      targets.data !== null &&
      mayLinkHere &&
      !options.some((option) => option.environmentId === machine.environmentId),
  );
  const wanted = picked ?? item.environmentId;
  const pickedLinkable = linkable.find((machine) => machine.environmentId === wanted);
  const mayLink = useEnvironmentScope(pickedLinkable?.environmentId ?? null, AuthAccessWriteScope);
  const toLink = mayLink ? pickedLinkable : undefined;
  const chosen = pickedLinkable === undefined ? handoffRequestTarget(options, wanted) : undefined;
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
    { environmentId: props.environmentId, threadId: item.threadId },
    target?.environmentId,
    needsProject,
    busy !== null || !canMove,
    chosen?.projectChoices,
    item.id,
  );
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

  const answer = async (
    key: "move" | "decline",
    send: () => ReturnType<typeof start> | ReturnType<typeof cancel>,
  ) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(key);
    setError(null);
    const result = await send().finally(() => {
      inFlight.current = false;
      setBusy(null);
    });
    if (result._tag === "Success" && result.value && "rememberFailed" in result.value) {
      Dialog.alert(gt`Could not update automatic thread moves`);
    }
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`The thread could not be moved.`);
  };

  const linkTo = async (machine: LinkableMachine): Promise<unknown> => {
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

  const linkAndMove = async (machine: LinkableMachine) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy("move");
    setError(null);
    const failure = await linkTo(machine);
    inFlight.current = false;
    setBusy(null);
    if (failure !== null) {
      if (failure !== "interrupted") setError(linkRequestFailureMessage(failure, m));
      return;
    }
    if (threadHasQueuedMessages(scopedThreadKey(props.environmentId, item.threadId))) return;
    targets.refresh();
    if (project.clone) project.clone();
    else
      await answer("move", () =>
        move(machine.environmentId, project.projectId ?? suggestedProject),
      );
  };

  return (
    <View className="mb-3 gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <View className="gap-1">
        <Text
          accessibilityRole="header"
          className="font-supaterm-semibold text-base text-foreground"
        >
          <T>Move this thread to another machine?</T>
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {outboxWaiting
            ? gt`A message is still waiting to send from this device. Send or discard it first.`
            : targets.data === null
              ? (targets.error ?? gt`Asking linked machines…`)
              : options.length === 0 && linkable.length === 0
                ? gt`This machine has no linked machines.`
                : gt`Your conversation, code, and uncommitted changes move together. This copy becomes read-only.`}
        </Text>
      </View>
      {error !== null ? (
        <Text accessibilityRole="alert" className="font-sans text-sm text-danger-foreground">
          {error}
        </Text>
      ) : !canMove ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>Only someone who can run agents on this machine can move it or decline.</T>
        </Text>
      ) : null}
      {options.length > 0 || linkable.length > 0 ? (
        <SettingsSection>
          {options.map((option, index) => (
            <ListChoiceRow
              key={option.environmentId}
              icon="desktopcomputer"
              label={option.label}
              {...(option.reason === null ? {} : { description: option.reason })}
              selected={chosen?.environmentId === option.environmentId}
              separated={index > 0}
              disabled={
                busy !== null ||
                (option.reason !== null && !option.projectSelectionRequired) ||
                !canMove
              }
              onPress={() => pick(option.environmentId)}
            />
          ))}
          {linkable.map((machine, index) => (
            <ListChoiceRow
              key={machine.environmentId}
              icon="desktopcomputer"
              label={machine.label}
              description={gt`Not linked yet`}
              selected={pickedLinkable?.environmentId === machine.environmentId}
              separated={options.length + index > 0}
              disabled={busy !== null || !canMove}
              onPress={() => pick(machine.environmentId)}
            />
          ))}
        </SettingsSection>
      ) : null}
      {pickedLinkable !== undefined && !mayLink ? (
        <Text className="font-sans text-xs text-foreground-muted">
          {gt`This device may not create a link on ${{ machine: pickedLinkable.label }}. Link it from Settings on a device that can.`}
        </Text>
      ) : null}
      {toLink !== undefined ? (
        <>
          <Text className="font-sans text-xs text-foreground-muted">
            {gt`This machine is not linked to ${{ machine: toLink.label }} yet. Moving the thread links them first, with a code this device creates there. Choose what agents here may do there.`}
          </Text>
          <SettingsSection title={gt`What agents here may do there`}>
            {LINK_ACCESS_CHOICES.filter((choice) => choice.access !== "read-only").map(
              (choice, index) => (
                <ListChoiceRow
                  key={choice.access}
                  label={m(choice.label)}
                  description={m(choice.description)}
                  selected={choice.access === access}
                  separated={index > 0}
                  disabled={busy !== null}
                  onPress={() => setAccess(choice.access)}
                />
              ),
            )}
          </SettingsSection>
        </>
      ) : null}
      {project.picker}
      {needsProject && project.picker === null && project.clone === undefined ? (
        <Text className="font-sans text-xs text-foreground-muted">
          {chosen?.reason ?? gt`No project is available on this machine.`}
        </Text>
      ) : null}
      {eligible !== undefined ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: remember, disabled: busy !== null }}
          disabled={busy !== null}
          className="-my-1.5 min-h-[44px] flex-row items-center gap-2.5 py-1 active:opacity-70 android:min-h-[48px]"
          onPress={() => setRemembered(remember ? undefined : eligible)}
        >
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className={
              remember
                ? "size-5 items-center justify-center rounded-md bg-primary"
                : "size-5 rounded-md border border-foreground/55"
            }
          >
            {remember ? (
              <SymbolView
                name="checkmark"
                size={13}
                tintColorClassName="accent-primary-foreground"
              />
            ) : null}
          </View>
          <Text className="flex-1 text-sm text-foreground">{gt`Always allow moves to ${{ machine: eligible.label }}`}</Text>
        </Pressable>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <View className="max-w-full">
          <Button
            label={gt`Not now`}
            tone="text"
            loading={busy === "decline"}
            disabled={busy !== null || !canMove}
            onPress={() =>
              void answer("decline", () =>
                cancel({
                  environmentId: props.environmentId,
                  input: { threadId: item.threadId, turnItemId: item.id },
                }),
              )
            }
          />
        </View>
        <View className="grow basis-1/2">
          <Button
            label={
              project.clone
                ? gt`Add project and move`
                : toLink === undefined
                  ? gt`Move`
                  : gt`Link and move`
            }
            tone="primary"
            fullWidth
            loading={busy === "move"}
            disabled={
              busy !== null ||
              outboxWaiting ||
              !canMove ||
              target === undefined ||
              (needsProject && !project.projectId && !project.clone)
            }
            onPress={() => {
              if (toLink !== undefined) void linkAndMove(toLink);
              else if (project.clone) project.clone();
              else if (chosen !== undefined)
                void answer("move", () =>
                  move(chosen.environmentId, project.projectId ?? suggestedProject),
                );
            }}
          />
        </View>
      </View>
    </View>
  );
}
