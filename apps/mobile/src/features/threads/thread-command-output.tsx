import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ProjectedTurnItem } from "@supaterm/contracts/orchestrationV2";
import { useAtomValue } from "@effect/atom-react";
import {
  commandOutputUnavailable,
  type CommandOutputView,
  NO_COMMAND_OUTPUT,
} from "@supaterm/client-runtime/state/command-output";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { TERMINAL_PALETTES, terminalOutputSpans } from "@supaterm/shared/terminalOutput";
import type React from "react";
import { useMemo, useRef, useState } from "react";
import { ScrollView, View, useWindowDimensions } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { clamp, useAnimatedStyle, useSharedValue } from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useDeadlinePassed } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { T, useGT } from "gt-react-native";

// Within this many points of the end still counts as following the output.
const FOLLOW_SLACK = 8;

/**
 * True for a command row whose output streams from the server. Older servers
 * reject the subscription, and their rows show the fetched item's output.
 */
export function useCommandOutputStreaming(
  environmentId: EnvironmentId,
  projectedItem: OrchestrationV2ProjectedTurnItem,
): boolean {
  const isCommand = projectedItem.item.type === "command_execution";
  // Shares the panel's subscription, and re-renders only when availability changes.
  const unavailable = useAtomValue(
    isCommand
      ? orchestrationEnvironment.v2.commandOutput({
          environmentId,
          input: { threadId: projectedItem.sourceThreadId, itemId: projectedItem.sourceItemId },
        })
      : NO_COMMAND_OUTPUT,
    commandOutputUnavailable,
  );
  return isCommand && !unavailable;
}

/**
 * Output of one command: streams while it runs, then shows its final output. For a timeline
 * row, mount it only when `useCommandOutputStreaming` holds. It subscribes only while mounted,
 * so collapsed rows and other threads receive nothing.
 */
export function ThreadCommandOutput(props: {
  readonly output: Atom.Atom<AsyncResult.AsyncResult<CommandOutputView, unknown>>;
  /** Shown while the command runs without output; rows whose header says it runs omit it. */
  readonly waitingLabel?: string;
  readonly resizeLabel?: string;
  readonly themeAppearance: "light" | "dark";
}) {
  const gt = useGT();
  const { data, error } = useEnvironmentQuery(props.output);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  // Follow new output until the reader scrolls up; scrolling back down resumes.
  const followRef = useRef(true);
  const text = data?.output.text ?? "";
  const spans = useMemo(
    () =>
      terminalOutputSpans(text.replaceAll("\t", "    "), TERMINAL_PALETTES[props.themeAppearance]),
    [text, props.themeAppearance],
  );
  if (text.length === 0 && data?.savedOutputPath === undefined) {
    const message = error
      ? gt`Couldn't load output: ${{ error }}`
      : data === null
        ? gt`Loading output…`
        : data.running
          ? (props.waitingLabel ?? null)
          : gt`No output.`;
    return message === null ? null : (
      <Text className="pt-1.5 font-mono text-2xs leading-normal text-foreground-muted">
        {message}
      </Text>
    );
  }
  const output = (
    <ScrollView
      ref={scrollRef}
      nestedScrollEnabled
      directionalLockEnabled
      showsVerticalScrollIndicator
      className={props.resizeLabel ? "shrink" : "max-h-60"}
      onLayout={() => {
        if (followRef.current) scrollRef.current?.scrollToEnd({ animated: false });
      }}
      contentContainerStyle={{ paddingRight: 8 }}
      scrollEventThrottle={100}
      onScroll={(event) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        followRef.current =
          contentSize.height - contentOffset.y - layoutMeasurement.height <= FOLLOW_SLACK;
      }}
      onContentSizeChange={() => {
        if (followRef.current) scrollRef.current?.scrollToEnd({ animated: false });
      }}
    >
      {data?.output.truncated ? (
        <Text className="pb-0.5 text-3xs text-foreground-muted">
          <T>Earlier output not shown</T>
        </Text>
      ) : null}
      <Text
        selectable
        className={cn(
          "font-mono text-2xs text-foreground-muted",
          !props.resizeLabel && "leading-normal",
        )}
      >
        {spans.map((span, index) =>
          span.style === null ? (
            span.text
          ) : (
            // Spans are rebuilt from scratch on every update and never reorder.
            // oxlint-disable-next-line react/no-array-index-key
            <Text key={index} style={span.style}>
              {span.text}
            </Text>
          ),
        )}
      </Text>
    </ScrollView>
  );
  return (
    <>
      {props.resizeLabel ? (
        <ResizableOutput label={props.resizeLabel}>{output}</ResizableOutput>
      ) : (
        <View className="pt-1.5">{output}</View>
      )}
      {data?.savedOutputPath !== undefined ? (
        <CommandOutputNotice path={data.savedOutputPath} />
      ) : null}
    </>
  );
}

export function CommandOutputNotice({ path }: { path: string | null }) {
  const gt = useGT();
  const [until, setUntil] = useState<number | null>(null);
  const expired = useDeadlinePassed(until);
  return (
    <View className="flex-row flex-wrap items-center">
      <Text className="text-xs text-foreground-muted">{gt`Output truncated`}</Text>
      {path ? (
        <Button
          tone="text"
          label={until !== null && !expired ? gt`Copied` : gt`Copy log path`}
          onPress={async () => {
            if (await tryCopyTextWithHaptic(path)) setUntil(Date.now() + 1500);
            else Dialog.alert(gt`Could not copy`, gt`Try again.`);
          }}
        />
      ) : null}
    </View>
  );
}

function ResizableOutput({ label, children }: { label: string; children: React.ReactNode }) {
  const gt = useGT();
  const max = Math.max(64, Math.floor(useWindowDimensions().height * 0.5));
  const height = useSharedValue(64);
  const start = useSharedValue(0);
  const gesture = usePanGesture({
    onBegin: () => {
      start.set(Math.min(height.value, max));
    },
    onUpdate: (event) => {
      height.set(clamp(start.value + event.translationY, 32, max));
    },
  });
  const style = useAnimatedStyle(() => ({ maxHeight: Math.min(max, height.value) }));
  return (
    <View className="border-t border-border-subtle pt-1.5">
      <Animated.View className="pl-3" style={style}>
        {children}
      </Animated.View>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={[gt`Resize command output`, label].join(", ")}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={(event) => {
            const delta = event.nativeEvent.actionName === "increment" ? 32 : -32;
            height.set(clamp(Math.min(height.value, max) + delta, 32, max));
          }}
          className="-mt-8 h-14 w-24 self-center items-center justify-end pb-2"
        >
          <View className="h-1 w-9 rounded-full bg-foreground-muted/40" />
        </View>
      </GestureDetector>
    </View>
  );
}
