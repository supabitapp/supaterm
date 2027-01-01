import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  canHideHostPressureUntilClear,
  type HostPressureHide,
  hideHostPressure,
  hostPressureExplanation,
  hostPressureSummary,
  hostPressureTitle,
  shownHostPressureKinds,
} from "@supaterm/client-runtime/host-pressure-dismissals";
import {
  hostReportsMoveBlockers,
  threadCanMoveNow,
} from "@supaterm/client-runtime/state/peerLinks";
import { isAtomCommandInterrupted } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId, RunId } from "@supaterm/contracts/baseSchemas";
import {
  hostPressureRanking,
  type HostPressure,
  type HostPressureAgent,
  type HostPressureKind,
} from "@supaterm/contracts/resourceTelemetry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { createContext, type ReactNode, use, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { SwipeableNotice } from "./SwipeableNotice";
import { Toast } from "../../components/ui/Toast";
import { formatBytes } from "../../lib/formatBytes";
import { useNowMinuteMs } from "../../lib/clock";
import { useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { useCanMoveThreads } from "../../state/threadHandoff";
import { useAtomCommand } from "../../state/use-atom-command";
import { hostPressureAgentUsage } from "./hostPressureAgentUsage";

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
  readonly canMove: boolean;
};

// Leaving the warning for another screen collapses it, as opening a thread does.
const CollapseWarning = createContext<() => void>(() => {});

export function HostPressurePill(props: {
  readonly onOpenThread: OpenThread;
  readonly onCollapsedHeightChange: (height: number | null) => void;
  /** Includes the open details, so undo notices stay above them. */
  readonly onHeightChange: (height: number) => void;
  /** Shown while no machine is strained. It reports a null height when it shows nothing. */
  readonly fallback: ReactNode;
}) {
  const m = useMessages();
  const { height } = useWindowDimensions();
  const configs = useServerConfigs();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const now = useNowMinuteMs();
  const [showDetails, setShowDetails] = useState(false);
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
                  canMove: hostReportsMoveBlockers(config),
                },
              ]
            : [];
        });
  if (strained.length === 0) return props.fallback;
  const only = strained.length === 1 ? strained[0]! : null;
  const summary = hostPressureSummary(strained);
  const title = m(summary.title);
  const description =
    summary.kinds.length > 1
      ? summary.kinds
          .slice(only ? 1 : 0)
          .map((kind) => m(hostPressureTitle(kind, null)))
          .join(" · ")
      : undefined;
  const hasDetails =
    only === null ||
    only.pressure.heaviestAgents.length > 0 ||
    only.kinds.some((kind) => hostPressureExplanation(kind, only.pressure, formatBytes) !== null);
  const expanded = hasDetails && showDetails;
  const canHideUntilClear = canHideHostPressureUntilClear(strained);
  const hide = (choice: HostPressureHide) => {
    setShowDetails(false);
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
  const openThread: OpenThread = (target) => {
    setShowDetails(false);
    props.onOpenThread(target);
  };
  return (
    <SwipeableNotice
      label={description ? `${title} · ${description}` : title}
      onHeightChange={props.onHeightChange}
      onDismiss={() => hide(canHideUntilClear ? "untilClear" : "hour")}
      key={strained.map((entry) => `${entry.environmentId}:${entry.kinds.join()}`).join(" ")}
    >
      <Toast
        message={title}
        description={description}
        tone="warning"
        variant="compact"
        action={<DismissMenu canHideUntilClear={canHideUntilClear} onHide={hide} />}
        expanded={expanded}
        onExpandedChange={hasDetails ? setShowDetails : undefined}
        onCollapsedHeightChange={expanded ? undefined : props.onCollapsedHeightChange}
      >
        <CollapseWarning value={() => setShowDetails(false)}>
          <ScrollView
            alwaysBounceVertical={false}
            style={{ maxHeight: height * 0.45 }}
            contentContainerClassName="gap-2 py-1"
          >
            {only === null ? (
              <MachinesDetails
                kinds={summary.kinds}
                strained={strained}
                onOpenThread={openThread}
              />
            ) : (
              <SingleMachineDetails entry={only} onOpenThread={openThread} />
            )}
          </ScrollView>
        </CollapseWarning>
      </Toast>
    </SwipeableNotice>
  );
}

function DismissMenu(props: {
  readonly canHideUntilClear: boolean;
  readonly onHide: (choice: HostPressureHide) => void;
}) {
  const gt = useGT();
  const choices = [
    ...(props.canHideUntilClear
      ? [{ id: "untilClear" as const, title: gt`Until it clears`, image: "checkmark.circle" }]
      : []),
    { id: "hour", title: gt`For 1 hour`, image: "clock" },
    { id: "tomorrow", title: gt`Until tomorrow`, image: "calendar.badge.clock" },
  ] as const;
  return (
    <Menu
      accessible
      accessibilityRole="button"
      title={gt`Dismiss notice`}
      accessibilityLabel={gt`Dismiss`}
      actions={[...choices]}
      onPressAction={({ nativeEvent }) => {
        const choice = choices.find(({ id }) => id === nativeEvent.event);
        if (choice) props.onHide(choice.id);
      }}
    >
      <View className="size-[44px] items-center justify-center android:size-[48px]">
        <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground-muted" />
      </View>
    </Menu>
  );
}

function Explanation(props: { readonly children: string }) {
  return (
    <AppText textRole="label" className="pe-2.5 pt-1 text-foreground-muted">
      {props.children}
    </AppText>
  );
}

function SingleMachineDetails(props: {
  readonly entry: Strained;
  readonly onOpenThread: OpenThread;
}) {
  const m = useMessages();
  return (
    <>
      {props.entry.kinds.map((kind) => {
        const explanation = hostPressureExplanation(kind, props.entry.pressure, formatBytes);
        return explanation === null ? null : <Explanation key={kind}>{m(explanation)}</Explanation>;
      })}
      <AgentRows entry={props.entry} onOpenThread={props.onOpenThread} />
    </>
  );
}

function MachinesDetails(props: {
  readonly kinds: ReadonlyArray<HostPressureKind>;
  readonly strained: ReadonlyArray<Strained>;
  readonly onOpenThread: OpenThread;
}) {
  const m = useMessages();
  const { kinds } = props;
  return (
    <>
      {kinds.map((kind) => {
        const explanation = hostPressureExplanation(kind, null, formatBytes);
        if (kinds.length === 1 && explanation === null) return null;
        return (
          <View key={kind} className="gap-1">
            {kinds.length > 1 ? (
              <AppText textRole="footnote">{m(hostPressureTitle(kind, null))}</AppText>
            ) : null}
            {explanation === null ? null : <Explanation>{m(explanation)}</Explanation>}
          </View>
        );
      })}
      {props.strained.map((entry, index) => (
        <View key={entry.environmentId} className="gap-1">
          {index > 0 ? <View className="me-2.5 border-t border-border" /> : null}
          <View className="gap-0.5 pe-2.5 pt-1">
            <AppText textRole="footnote" className="font-supaterm-medium text-foreground">
              {entry.label}
            </AppText>
            {kinds.length > 1 ? (
              <AppText textRole="caption" className="text-foreground-muted">
                {entry.kinds.map((kind) => m(hostPressureTitle(kind, null))).join(" · ")}
              </AppText>
            ) : null}
          </View>
          <AgentRows entry={entry} onOpenThread={props.onOpenThread} />
        </View>
      ))}
    </>
  );
}

function AgentRows(props: { readonly entry: Strained; readonly onOpenThread: OpenThread }) {
  const rankedBy = hostPressureRanking(props.entry.pressure);
  if (props.entry.pressure.heaviestAgents.length === 0) return null;
  return (
    <View>
      {props.entry.pressure.heaviestAgents.map((agent, index) => (
        <HostPressureAgentRow
          key={agent.threadId ?? `${agent.agent}:${index}`}
          environmentId={props.entry.environmentId}
          agent={agent}
          rankedBy={rankedBy}
          canForceStop={props.entry.canForceStop}
          canMove={props.entry.canMove}
          onOpenThread={props.onOpenThread}
        />
      ))}
    </View>
  );
}

function HostPressureAgentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly agent: HostPressureAgent;
  readonly rankedBy: "memory" | "cpu";
  readonly canForceStop: boolean;
  readonly canMove: boolean;
  readonly onOpenThread: OpenThread;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const collapseWarning = use(CollapseWarning);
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
  const canMove =
    useCanMoveThreads(props.environmentId) &&
    props.canMove &&
    thread !== null &&
    threadCanMoveNow(thread);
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
  const confirmForceStop = (target: NonNullable<typeof threadId>) => {
    const latestRun = thread?.latestRun ?? null;
    const runId = latestRun !== null && latestRun.status !== "queued" ? latestRun.runId : null;
    Dialog.confirm({
      title: gt`Force stop the agent?`,
      message: gt`Force stop kills ${{ name }}'s processes and ends its turn.`,
      confirmText: gt`Force stop`,
      destructive: true,
      onConfirm: () => void forceStop(target, runId),
    });
  };
  const actionsLabel = gt`Thread actions for ${{ title: name }}`;
  const actions = [
    ...(canMove ? [{ id: "move", title: gt`Move`, image: "arrow.left.arrow.right" }] : []),
    ...(props.canForceStop && permitted
      ? [
          {
            id: "force-stop",
            title: gt`Force stop`,
            image: "stop.fill",
            attributes: { destructive: true },
          },
        ]
      : []),
  ];
  return (
    <View className="flex-row flex-wrap items-center justify-end gap-x-3">
      <Pressable
        accessibilityLabel={`${name}, ${usage}`}
        accessibilityRole={threadId === null ? undefined : "link"}
        disabled={threadId === null}
        onPress={() =>
          threadId === null
            ? undefined
            : props.onOpenThread({ environmentId: props.environmentId, threadId })
        }
        className="min-h-[44px] min-w-0 flex-1 flex-row items-center gap-2 py-1 active:opacity-70 android:min-h-[48px]"
      >
        <SymbolView
          name={threadId === null ? "robot" : "bubble.left"}
          size={15}
          tintColorClassName="accent-foreground-muted"
        />
        <AppText
          textRole="label"
          numberOfLines={2}
          className={`min-w-0 flex-1 ${threadId === null ? "text-foreground-muted" : "text-foreground"}`}
        >
          {name}
        </AppText>
        <AppText textRole="label" className="font-supaterm-medium text-foreground tabular-nums">
          {usage}
        </AppText>
      </Pressable>
      <View className="w-[44px] items-center justify-center android:w-[48px]">
        {stopping ? (
          <AppActivityIndicator accessibilityLabel={gt`Force stopping...`} />
        ) : threadId === null || actions.length === 0 ? null : (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={actionsLabel}
            actions={actions}
            onPressAction={({ nativeEvent }) => {
              if (nativeEvent.event === "force-stop") return confirmForceStop(threadId);
              collapseWarning();
              navigation.navigate("ThreadHandoff", {
                environmentId: props.environmentId,
                threadId,
              });
            }}
          >
            <View className="size-[44px] items-center justify-center android:size-[48px]">
              <SymbolView name="ellipsis" size={18} tintColorClassName="accent-foreground-muted" />
            </View>
          </Menu>
        )}
      </View>
    </View>
  );
}
