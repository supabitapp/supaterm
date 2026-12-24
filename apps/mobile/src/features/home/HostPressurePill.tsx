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
import { useEffect, useEffectEvent, createContext, use, useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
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

/**
 * One pill however many machines are strained. It expands in place to explain and offer hide
 * options; swiping it away hides it until the problem clears.
 */
export function HostPressurePill(props: {
  readonly onOpenThread: OpenThread;
  readonly onCollapsedHeightChange: (height: number | null) => void;
}) {
  const m = useMessages();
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
                  canMove: hostReportsMoveBlockers(config),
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
  const title = m(
    only === null ? hostPressureSummary(strained) : hostPressureTitle(only.kinds[0]!, only.label),
  );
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
        description={
          expanded
            ? only?.kinds
                .slice(1)
                .map((kind) => m(hostPressureTitle(kind, null)))
                .join(" · ")
            : undefined
        }
        tone="warning"
        singleLine={!expanded}
        expanded={expanded}
        onExpandedChange={setExpanded}
        onCollapsedHeightChange={expanded ? undefined : props.onCollapsedHeightChange}
      >
        <CollapseWarning value={() => setExpanded(false)}>
          <Details
            strained={strained}
            canHideUntilClear={canHideUntilClear}
            onHide={hide}
            onOpenThread={(target) => {
              setExpanded(false);
              props.onOpenThread(target);
            }}
          />
        </CollapseWarning>
      </Toast>
    </SwipeableNotice>
  );
}

function Details(props: {
  readonly strained: ReadonlyArray<Strained>;
  readonly canHideUntilClear: boolean;
  readonly onHide: (choice: HostPressureHide) => void;
  readonly onOpenThread: OpenThread;
}) {
  const { height } = useWindowDimensions();
  const only = props.strained.length === 1 ? props.strained[0]! : null;
  return (
    <View>
      <ScrollView
        alwaysBounceVertical={false}
        style={{ maxHeight: height * 0.45 }}
        contentContainerClassName="ml-[20px] gap-3 pl-3"
      >
        {only === null ? (
          <MachinesDetails strained={props.strained} onOpenThread={props.onOpenThread} />
        ) : (
          <SingleMachineDetails entry={only} onOpenThread={props.onOpenThread} />
        )}
      </ScrollView>
      <DismissMenu canHideUntilClear={props.canHideUntilClear} onHide={props.onHide} />
    </View>
  );
}

function DismissMenu(props: {
  readonly canHideUntilClear: boolean;
  readonly onHide: (choice: HostPressureHide) => void;
}) {
  const gt = useGT();
  const label = gt`Dismiss notice`;
  const choices: ReadonlyArray<{ readonly id: HostPressureHide; readonly title: string }> = [
    ...(props.canHideUntilClear ? [{ id: "untilClear" as const, title: gt`Until it clears` }] : []),
    { id: "hour", title: gt`For 1 hour` },
    { id: "tomorrow", title: gt`Until tomorrow` },
  ];
  return (
    <View className="mt-2 border-t border-border pt-1">
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        actions={[...choices]}
        onPressAction={({ nativeEvent }) => {
          const choice = choices.find(({ id }) => id === nativeEvent.event);
          if (choice) props.onHide(choice.id);
        }}
      >
        <View className="min-h-[44px] flex-row items-center gap-3">
          <View className="w-[20px] items-center">
            <SymbolView name="clock" size={16} tintColorClassName="accent-foreground-muted" />
          </View>
          <AppText textRole="footnote" className="text-foreground-muted">
            {label}
          </AppText>
        </View>
      </Menu>
    </View>
  );
}

function Explanation(props: { readonly children: string }) {
  return (
    <AppText textRole="footnote" className="text-foreground-muted">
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
  readonly strained: ReadonlyArray<Strained>;
  readonly onOpenThread: OpenThread;
}) {
  const m = useMessages();
  const kinds = HOST_PRESSURE_KINDS.filter((kind) =>
    props.strained.some((entry) => entry.kinds.includes(kind)),
  );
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
      {props.strained.map((entry) => (
        <View key={entry.environmentId} className="gap-1 border-t border-border pt-3">
          <View className="gap-0.5">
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
    <View className="flex-row items-center">
      <Pressable
        accessibilityRole={threadId === null ? undefined : "link"}
        disabled={threadId === null}
        onPress={() =>
          threadId === null
            ? undefined
            : props.onOpenThread({ environmentId: props.environmentId, threadId })
        }
        className="min-h-[44px] min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
      >
        <AppText
          textRole="footnote"
          numberOfLines={1}
          className={`min-w-0 flex-1 ${threadId === null ? "text-foreground-muted" : "text-foreground"}`}
        >
          {name}
        </AppText>
        <AppText textRole="footnote" className="text-foreground-muted tabular-nums">
          {usage}
        </AppText>
      </Pressable>
      <View className="w-12 items-center justify-center android:w-[48px]">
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
            <View pointerEvents="none">
              <IconButton
                icon="ellipsis"
                accessibilityLabel={actionsLabel}
                tintColorClassName="accent-foreground-muted"
              />
            </View>
          </Menu>
        )}
      </View>
    </View>
  );
}
