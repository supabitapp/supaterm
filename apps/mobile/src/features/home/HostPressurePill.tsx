import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  canHideHostPressureUntilClear,
  type HostPressureHide,
  hideHostPressure,
  macOSMemoryMessage,
  shownHostPressureKinds,
} from "@supaterm/client-runtime/host-pressure-dismissals";
import { isAtomCommandInterrupted } from "@supaterm/client-runtime/state/runtime";
import {
  type EnvironmentId,
  HOST_PRESSURE_KINDS,
  type HostPressure,
  type HostPressureAgent,
  type HostPressureKind,
  type RunId,
  hostPressureRanking,
} from "@supaterm/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";

import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { SwipeableNotice } from "./SwipeableNotice";
import { Toast } from "../../components/ui/Toast";
import { formatBytes } from "../../lib/formatBytes";
import { useNowMinuteMs } from "../../lib/clock";
import { useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { hostPressureAgentUsage } from "./hostPressureAgentUsage";

type GT = ReturnType<typeof useGT>;
export type OpenThread = (target: {
  readonly environmentId: string;
  readonly threadId: string;
}) => void;
type Strained = {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly pressure: HostPressure;
  readonly kinds: ReadonlyArray<HostPressureKind>;
  readonly canForceStop: boolean;
};

export function HostPressurePill(props: {
  readonly onOpenThread: OpenThread;
  readonly onCollapsedHeightChange: (height: number | null) => void;
}) {
  const gt = useGT();
  const configs = useServerConfigs();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const now = useNowMinuteMs();
  const [expanded, setExpanded] = useState(false);
  const dismissals = AsyncResult.isSuccess(preferences)
    ? (preferences.value.hostPressureDismissals ?? [])
    : null;
  const strained =
    dismissals === null
      ? []
      : [...configs].flatMap(([environmentId, config]): ReadonlyArray<Strained> => {
          const pressure = config.hostPressure;
          const connected = presentations.get(environmentId)?.connection.phase === "connected";
          if (!connected || pressure === undefined) return [];
          const kinds = shownHostPressureKinds(dismissals, { environmentId, pressure }, now);
          return kinds.length > 0
            ? [
                {
                  environmentId,
                  label: config.environment.label,
                  pressure,
                  kinds,
                  canForceStop: config.environment.capabilities.threadForceStop === true,
                },
              ]
            : [];
        });
  const shown = strained.length > 0;
  const releaseClearance = useEffectEvent(() => props.onCollapsedHeightChange(null));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the pill also leaves without an event, when pressure clears or its machine disconnects
  useEffect(() => {
    if (!shown) releaseClearance();
  }, [shown]);
  if (!shown) return null;
  const only = strained.length === 1 ? strained[0]! : null;
  const title =
    only === null ? machinesTitle(gt, strained) : kindTitle(gt, only.kinds[0]!, only.label);
  const canHideUntilClear = canHideHostPressureUntilClear(strained);
  const hide = (choice: HostPressureHide) => {
    setExpanded(false);
    void savePreferences({
      transform: (current) => ({
        hostPressureDismissals: hideHostPressure(
          current.hostPressureDismissals ?? [],
          strained,
          choice,
          Date.now(),
        ),
      }),
    });
  };
  return (
    <SwipeableNotice
      label={title}
      wide
      onDismiss={() => hide(canHideUntilClear ? "untilClear" : "hour")}
      key={strained.map((entry) => `${entry.environmentId}:${entry.kinds.join()}`).join(" ")}
    >
      <Toast
        message={title}
        tone="warning"
        singleLine
        expanded={expanded}
        onExpandedChange={setExpanded}
        onCollapsedHeightChange={props.onCollapsedHeightChange}
      >
        <Details
          strained={strained}
          machineName={only?.label ?? null}
          canHideUntilClear={canHideUntilClear}
          onHide={hide}
          onOpenThread={(target) => {
            setExpanded(false);
            props.onOpenThread(target);
          }}
        />
      </Toast>
    </SwipeableNotice>
  );
}

function Details(props: {
  readonly strained: ReadonlyArray<Strained>;
  readonly machineName: string | null;
  readonly canHideUntilClear: boolean;
  readonly onHide: (choice: HostPressureHide) => void;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const { height } = useWindowDimensions();
  const only = props.strained.length === 1 ? props.strained[0]! : null;
  const hasBody =
    only === null ||
    only.pressure.heaviestAgents.length > 0 ||
    only.kinds.some((kind) => kindExplanation(gt, kind, only.pressure) !== null);
  return (
    <View className="gap-3">
      {hasBody ? (
        <ScrollView style={{ maxHeight: height * 0.45 }} contentContainerClassName="gap-3">
          {only === null ? (
            <MachinesDetails strained={props.strained} onOpenThread={props.onOpenThread} />
          ) : (
            <SingleMachineDetails
              entry={only}
              machineName={props.machineName}
              onOpenThread={props.onOpenThread}
            />
          )}
        </ScrollView>
      ) : null}
      <AppText textRole="footnote" className="text-foreground-muted">
        {gt`Dismiss notice`}
      </AppText>
      <View className="-mt-1 flex-row flex-wrap gap-x-5 gap-y-2">
        {props.canHideUntilClear ? (
          <HideOption label={gt`Until it clears`} onPress={() => props.onHide("untilClear")} />
        ) : null}
        <HideOption label={gt`1 hour`} onPress={() => props.onHide("hour")} />
        <HideOption label={gt`Tomorrow`} onPress={() => props.onHide("tomorrow")} />
      </View>
    </View>
  );
}

function HideOption(props: { readonly label: string; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={12}
      onPress={props.onPress}
      className="active:opacity-70"
    >
      <AppText textRole="footnote" className="font-supaterm-medium text-primary-text">
        {props.label}
      </AppText>
    </Pressable>
  );
}

const titleGroup = (kind: HostPressureKind) => (kind === "io" ? "cpu" : kind);
const hasSeveralTitles = (kinds: ReadonlyArray<HostPressureKind>) =>
  new Set(kinds.map(titleGroup)).size > 1;
const startsTitleGroup = (kinds: ReadonlyArray<HostPressureKind>, index: number) =>
  index === 0 || titleGroup(kinds[index]!) !== titleGroup(kinds[index - 1]!);

function machinesTitle(gt: GT, strained: ReadonlyArray<Strained>): string {
  const count = strained.length;
  const groups = new Set(strained.map((entry) => titleGroup(entry.kinds[0]!)));
  if (groups.size > 1) return gt`${{ count }} machines need attention`;
  switch ([...groups][0]!) {
    case "memory":
      return gt`${{ count }} machines are low on memory`;
    case "disk":
      return gt`${{ count }} machines are almost out of disk space`;
    default:
      return gt`${{ count }} machines are overloaded`;
  }
}

function kindTitle(gt: GT, kind: HostPressureKind, name: string | null): string {
  switch (kind) {
    case "memory":
      return name === null ? gt`Low on memory` : gt`${{ name }} is low on memory`;
    case "disk":
      return name === null
        ? gt`Almost out of disk space`
        : gt`${{ name }} is almost out of disk space`;
    case "cpu":
    case "io":
      return name === null ? gt`Machine overloaded` : gt`${{ name }} is overloaded`;
  }
}

function kindExplanation(
  gt: GT,
  kind: HostPressureKind,
  pressure: HostPressure | null,
): string | null {
  switch (kind) {
    case "memory":
      return gt`Agents keep waiting while the system frees up memory, so they may stop responding. Stopping the largest agent helps the rest.`;
    case "disk":
      return pressure === null || pressure.diskFreeBytes === null
        ? gt`Agents fail once the disk is full. Remove worktrees you no longer need.`
        : gt`${{ free: formatBytes(pressure.diskFreeBytes) }} left where Supaterm keeps its data and worktrees. Agents fail once it is full. Remove worktrees you no longer need.`;
    case "cpu":
    case "io":
      return null;
  }
}

function SingleMachineDetails(props: {
  readonly entry: Strained;
  readonly machineName: string | null;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const m = useMessages();
  const { pressure } = props.entry;
  return (
    <>
      {props.entry.kinds.map((kind, index) => {
        const showTitle =
          hasSeveralTitles(props.entry.kinds) && startsTitleGroup(props.entry.kinds, index);
        const explanation =
          kind === "memory" && pressure?.macOSMemory
            ? m(macOSMemoryMessage(pressure.macOSMemory, formatBytes))
            : kindExplanation(gt, kind, pressure);
        if (!showTitle && explanation === null) return null;
        return (
          <View key={kind} className="gap-1">
            {showTitle ? (
              <AppText textRole="footnote" className="font-supaterm-medium text-foreground">
                {kindTitle(gt, kind, props.machineName)}
              </AppText>
            ) : null}
            {explanation === null ? null : (
              <AppText textRole="footnote" className="text-foreground-muted">
                {explanation}
              </AppText>
            )}
          </View>
        );
      })}
      <AgentRows entry={props.entry} onOpenThread={props.onOpenThread} />
    </>
  );
}

function MachinesDetails(props: {
  readonly strained: ReadonlyArray<Strained>;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const m = useMessages();
  const kinds = HOST_PRESSURE_KINDS.filter((kind) =>
    props.strained.some((entry) => entry.kinds.includes(kind)),
  );
  return (
    <>
      {kinds.map((kind, index) => {
        const showTitle = hasSeveralTitles(kinds) && startsTitleGroup(kinds, index);
        const explanation = kindExplanation(gt, kind, null);
        if (!showTitle && explanation === null) return null;
        return (
          <View key={kind} className="gap-1">
            {showTitle ? (
              <AppText textRole="footnote" className="text-foreground">
                {kindTitle(gt, kind, null)}
              </AppText>
            ) : null}
            {explanation === null ? null : (
              <AppText textRole="footnote" className="text-foreground-muted">
                {explanation}
              </AppText>
            )}
          </View>
        );
      })}
      {props.strained.map((entry) => (
        <View key={entry.environmentId} className="gap-2 border-t border-border pt-2">
          <View className="gap-0.5">
            <AppText textRole="footnote" className="font-supaterm-medium text-foreground">
              {entry.label}
            </AppText>
            {hasSeveralTitles(kinds) ? (
              <AppText textRole="caption" className="text-foreground-muted">
                {[...new Set(entry.kinds.map((kind) => kindTitle(gt, kind, null)))].join(" · ")}
              </AppText>
            ) : null}
          </View>
          {entry.kinds.includes("memory") && entry.pressure.macOSMemory ? (
            <AppText textRole="footnote" className="text-foreground-muted">
              {m(macOSMemoryMessage(entry.pressure.macOSMemory, formatBytes))}
            </AppText>
          ) : null}
          <AgentRows entry={entry} onOpenThread={props.onOpenThread} />
        </View>
      ))}
    </>
  );
}

function AgentRows(props: { readonly entry: Strained; readonly onOpenThread: OpenThread }) {
  const rankedBy = hostPressureRanking(props.entry.pressure);
  return props.entry.pressure.heaviestAgents.map((agent, index) => (
    <HostPressureAgentRow
      key={agent.threadId ?? `${agent.agent}:${index}`}
      environmentId={props.entry.environmentId}
      agent={agent}
      rankedBy={rankedBy}
      canForceStop={props.entry.canForceStop}
      onOpenThread={props.onOpenThread}
    />
  ));
}

function HostPressureAgentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly agent: HostPressureAgent;
  readonly rankedBy: "memory" | "cpu";
  readonly canForceStop: boolean;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const threadId = props.agent.threadId;
  const thread = useQuietThreadShell(
    threadId === null ? null : scopeThreadRef(props.environmentId, threadId),
  );
  const permitted = useAtomValue(
    orchestrationEnvironment.forceStopThread.permissionAtom(props.environmentId),
  );
  const forceStopThread = useAtomCommand(orchestrationEnvironment.forceStopThread, {
    reportFailure: false,
  });
  const [stopping, setStopping] = useState(false);
  const name =
    thread?.title ??
    (threadId === null ? gt`${{ agent: props.agent.agent }} (shared)` : props.agent.agent);
  const usage = hostPressureAgentUsage(gt, props.agent, props.rankedBy);
  const forceStop = async (target: NonNullable<typeof threadId>, runId: RunId | null) => {
    setStopping(true);
    const result = await forceStopThread({
      environmentId: props.environmentId,
      input: runId === null ? { threadId: target } : { threadId: target, runId },
    });
    setStopping(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not force stop the agent`);
    }
  };
  return (
    <View className="flex-row items-center gap-3">
      <Pressable
        accessibilityRole={threadId === null ? undefined : "link"}
        disabled={threadId === null}
        onPress={() =>
          threadId === null
            ? undefined
            : props.onOpenThread({ environmentId: props.environmentId, threadId })
        }
        className="min-w-0 flex-1 active:opacity-70"
      >
        <AppText textRole="footnote" numberOfLines={1} className="text-foreground">
          {name}
        </AppText>
      </Pressable>
      <AppText textRole="footnote" className="text-foreground-muted tabular-nums">
        {usage}
      </AppText>
      {threadId !== null && props.canForceStop && permitted ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Force stop ${{ name }}`}
          disabled={stopping}
          hitSlop={8}
          onPress={() => {
            const latestRun = thread?.latestRun ?? null;
            const runId =
              latestRun !== null && latestRun.status !== "queued" ? latestRun.runId : null;
            Dialog.confirm({
              title: gt`Force stop the agent?`,
              message: gt`Force stop kills ${{ name }}'s processes and ends its turn.`,
              confirmText: gt`Force stop`,
              destructive: true,
              onConfirm: () => void forceStop(threadId, runId),
            });
          }}
          className={`active:opacity-70 ${stopping ? "opacity-50" : ""}`}
        >
          <AppText textRole="footnote" className="font-supaterm-medium text-danger-foreground">
            {stopping ? gt`Stopping...` : gt`Force stop`}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
