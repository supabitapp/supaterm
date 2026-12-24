import {
  removeMcpServerCopy,
  removeMcpServerPatch,
  type McpServerSource,
} from "@supaterm/client-runtime/tools-settings";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** Confirms, then removes a server or turns an agent's own one off. */
export function useRemoveMcpServer(environmentId: EnvironmentId) {
  const gt = useGT();
  const m = useMessages();
  const save = useAtomCommand(serverEnvironment.updateSettings);
  const alertFailure = useFailureAlert();
  const [removing, setRemoving] = useState(false);
  const remove = (name: string, source: McpServerSource, projectLabel?: string) =>
    void Dialog.confirm({
      title: gt`Remove ${{ server: name }}?`,
      message: [...(projectLabel ? [projectLabel] : []), m(removeMcpServerCopy(source))].join("\n"),
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: async () => {
        setRemoving(true);
        alertFailure(
          await save({ environmentId, input: { patch: removeMcpServerPatch(name, source) } }),
        );
        setRemoving(false);
      },
    });
  return { removing, remove };
}

/** The commands here only log a failure, so the user hears about it this way. */
export function useFailureAlert() {
  const gt = useGT();
  const m = useMessages();
  return (result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      gt`The settings could not be saved.`,
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        gt`The environment request failed.`,
    );
  };
}

export function StatusRow(props: { readonly children: ReactNode }) {
  return (
    <View
      accessibilityRole="progressbar"
      className="min-h-[44px] flex-row items-center gap-3 px-4 py-2.5 android:min-h-[48px]"
    >
      {props.children}
    </View>
  );
}

export function ToolRow(props: {
  readonly startup?: ReactNode;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly mono?: boolean;
  readonly note?: string | undefined;
  readonly locked?: string | undefined;
  readonly dimmed?: boolean;
  readonly trailing?: ReactNode;
  /** Opens the row; its text takes the tap, so the switch and the actions keep theirs. */
  readonly press?: { readonly label: string; readonly onPress: () => void };
}) {
  const className = cn(
    "min-w-0 flex-1 justify-center gap-0.5 pl-4",
    props.detail === undefined && props.note === undefined && props.locked === undefined
      ? "min-h-[44px] py-2.5 android:min-h-[48px]"
      : "min-h-16 py-3",
  );
  const text = (
    <>
      <Text
        textRole="body"
        numberOfLines={1}
        className={props.dimmed ? "text-foreground-muted" : "text-foreground"}
      >
        {props.title}
      </Text>
      {props.detail === undefined ? null : (
        <Text
          textRole="footnote"
          numberOfLines={2}
          className={cn("text-foreground-muted", props.mono && "font-mono")}
        >
          {props.detail}
        </Text>
      )}
      {props.note === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.note}
        </Text>
      )}
      {props.locked === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.locked}
        </Text>
      )}
    </>
  );
  return (
    <View>
      <View className="flex-row items-center gap-3 pr-4">
        {props.press ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.press.label}
            accessibilityHint={[props.detail, props.note].filter(Boolean).join(", ")}
            className={cn(className, "active:opacity-60")}
            onPress={props.press.onPress}
          >
            {text}
          </Pressable>
        ) : (
          <View className={className}>{text}</View>
        )}
        {props.trailing}
      </View>
      {props.startup ? <View className="px-4 pb-3">{props.startup}</View> : null}
    </View>
  );
}
