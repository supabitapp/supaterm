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
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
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
      className="min-h-14 flex-row items-center gap-3 px-4 py-3"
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
  const className = "min-h-14 min-w-0 flex-1 justify-center gap-0.5 py-3 pl-4 pr-3";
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
          className={`text-foreground-muted ${props.mono ? "font-mono" : ""}`}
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
      <View className="flex-row items-start pr-1">
        {props.press ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.press.label}
            accessibilityHint={[props.detail, props.note].filter(Boolean).join(", ")}
            className={`${className} active:opacity-60`}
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

export interface ToolAction {
  readonly id: string;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  /** Shown as a button; the others wait in the row's menu. */
  readonly primary?: boolean;
  readonly onPress: () => void;
}

/** One button for what the row needs now, and a menu with the rest. A lone action needs no menu. */
export function RowActions(props: {
  readonly name: string;
  readonly actions: readonly ToolAction[];
  /** The tap does the row's main thing, so even a lone Remove waits in the menu. */
  readonly opensOnTap?: boolean;
}) {
  const gt = useGT();
  const buttons =
    props.actions.length === 1 && !props.opensOnTap
      ? props.actions
      : props.actions.filter((action) => action.primary);
  const rest = props.actions.filter((action) => !buttons.includes(action));
  return (
    <View className="flex-row items-center">
      {buttons.map(({ id, destructive, primary: _primary, ...action }) => (
        <RowAction key={id} {...action} {...(destructive ? { tone: "danger" as const } : {})} />
      ))}
      {rest.length === 0 ? null : (
        <Menu
          actions={rest.map((action) => ({
            id: action.id,
            title: action.label,
            attributes: { destructive: action.destructive, disabled: action.disabled },
          }))}
          onPressAction={({ nativeEvent }) =>
            rest.find((action) => action.id === nativeEvent.event)?.onPress()
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Actions for ${{ title: props.name }}`}
            className="size-11 items-center justify-center active:opacity-60"
          >
            <SymbolView
              name="ellipsis"
              size={18}
              tintColorClassName="accent-icon"
              type="monochrome"
            />
          </Pressable>
        </Menu>
      )}
    </View>
  );
}

export function RowAction(props: {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly tone?: "danger";
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      className="min-h-[44px] justify-center px-3 active:opacity-60 disabled:opacity-45"
      disabled={props.disabled === true}
      onPress={props.onPress}
    >
      <Text
        className={`text-sm font-supaterm-medium ${props.tone === "danger" ? "text-danger-foreground" : "text-primary-text"}`}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}
