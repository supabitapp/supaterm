import { THREAD_JUMP_SLOTS, threadJumpHintLabel } from "@supaterm/client-runtime/thread-jump-hints";
import type { EnvironmentThreadSearchMatch } from "@supaterm/client-runtime/state/thread-search";
import { splitSearchText } from "@supaterm/shared/paletteSearch";
import { searchMatchHintLabel } from "@supaterm/shared/paletteSearchCopy";
import { POP_DIRECTIONAL_ISOLATE, textDirectionIsolate } from "@supaterm/shared/textDirection";
import { Platform, Text as NativeText, View } from "react-native";
import { useGT, useMessages } from "gt-react-native";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { RowPressable } from "../../components/ui/RowPressable";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { ThreadStatusGlyph } from "../threads/ThreadStatusGlyph";
import { resolveThreadListRowStatusLabel } from "../threads/thread-list-row-status";
import { ThreadSearchMatchExcerpt } from "../threads/thread-search-match";
import type { CommandPaletteItem, CommandPaletteResult } from "./commandPaletteItems";

export const ROW_MIN_HEIGHT = 50;

const ACTION_ICONS: Record<string, AppSymbolName> = {
  newTask: "square.and.pencil",
  newThread: "square.and.pencil",
  addProject: "folder.badge.plus",
  settings: "gearshape",
  appearance: "paintbrush",
  environments: "desktopcomputer",
  usage: "chart.bar.xaxis",
  archive: "archivebox",
  files: "doc.text",
  agents: "robot",
  terminal: "terminal",
  review: PullRequestGlyph.pullRequest,
  copyThreadReference: "link",
  forkThread: "arrow.triangle.branch",
  sideChat: "bubble.left.and.bubble.right",
  sendFeedback: "text.bubble",
};

function itemIcon(item: CommandPaletteItem): AppSymbolName {
  if (item.kind === "thread") return "text.bubble";
  return ACTION_ICONS[item.key] ?? "ellipsis";
}

export function PaletteRow(props: {
  readonly item: CommandPaletteResult;
  readonly threadsOnly: boolean;
  readonly index: number;
  readonly selected: boolean;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery: string;
  readonly onSelect: () => void;
}) {
  const foregroundClassName = props.selected
    ? "text-thread-selected-foreground"
    : "text-foreground";
  const mutedForegroundClassName = props.selected
    ? "text-thread-selected-foreground-muted"
    : "text-foreground-muted";
  const m = useMessages();
  const gt = useGT();
  const current =
    props.threadsOnly && props.item.secondary
      ? gt({ context: "the thread you are on now" })`Current`
      : null;
  const shortcut =
    props.index < THREAD_JUMP_SLOTS &&
    (Platform.OS === "android" || (Platform.OS === "ios" && Platform.isPad))
      ? threadJumpHintLabel(props.index, Platform.OS === "android" ? "android" : "ios")
      : null;
  const status = props.item.status;
  const detail = props.searchMatch ? (
    <ThreadSearchMatchExcerpt
      match={props.searchMatch}
      query={props.searchQuery}
      selected={props.selected}
      compact
    />
  ) : props.item.matchHint ? (
    <Text numberOfLines={1} className={cn("text-sm", mutedForegroundClassName)}>
      {searchMatchHintLabel(props.item.matchHint.field, m)}:{" "}
      {textDirectionIsolate(props.item.matchHint.text)}
      {splitSearchText(props.item.matchHint.text, props.item.matchHint.ranges).map((part) => (
        <Text key={part.start} className={cn("text-sm", part.highlighted && "font-supaterm-bold")}>
          {part.text}
        </Text>
      ))}
      {POP_DIRECTIONAL_ISOLATE}
    </Text>
  ) : !props.threadsOnly && props.item.detail ? (
    <Text numberOfLines={1} className={cn("text-sm", mutedForegroundClassName)}>
      {props.item.detail}
    </Text>
  ) : null;

  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={
        props.threadsOnly
          ? [
              props.item.title,
              current,
              props.item.detail,
              props.item.matchHint?.text,
              status
                ? resolveThreadListRowStatusLabel(
                    { status, isUnread: status === "ready", goalActive: false },
                    m,
                  )
                : null,
              shortcut,
            ]
              .filter(Boolean)
              .join(", ")
          : undefined
      }
      interactionOpacity={props.selected ? 0 : 1}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onSelect}
      className={cn(
        "mx-2 flex-row items-center gap-3 rounded-xl px-3 py-1",
        props.selected && "bg-thread-selected",
      )}
      style={{ minHeight: ROW_MIN_HEIGHT }}
    >
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center">
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className={cn("shrink-0 items-center", props.threadsOnly ? "w-8 pe-2.5" : "w-10 pe-3")}
          >
            {props.item.project ? (
              <ProjectFavicon
                environmentId={props.item.project.environmentId}
                faviconPath={props.item.project.faviconPath}
                projectIcon={props.item.project.projectIcon}
                projectTitle={props.item.project.title}
                size={20}
                workspaceRoot={props.item.project.workspaceRoot}
              />
            ) : (
              <SymbolView
                name={
                  props.threadsOnly && props.item.kind === "action"
                    ? "square.and.pencil"
                    : itemIcon(props.item)
                }
                size={20}
                tintColorClassName={
                  props.selected ? "accent-thread-selected-foreground" : "accent-icon"
                }
              />
            )}
            {props.item.machine ? (
              <View className="absolute start-3 -bottom-1.5 size-3.5 items-center justify-center rounded-full bg-thread-selected">
                <EnvironmentMachineSymbol
                  kind={props.item.machine}
                  size={10}
                  tintColorClassName={
                    props.selected ? "accent-thread-selected-foreground" : "accent-foreground"
                  }
                />
              </View>
            ) : null}
          </View>
          <View className="min-w-0 flex-1 flex-row items-baseline gap-2">
            <Text numberOfLines={1} className={cn("shrink text-base", foregroundClassName)}>
              {props.item.titleRanges?.length
                ? splitSearchText(props.item.title, props.item.titleRanges).map((part) => (
                    <Text
                      key={part.start}
                      className={cn("text-base", part.highlighted && "font-supaterm-bold")}
                    >
                      {part.text}
                    </Text>
                  ))
                : props.item.title}
            </Text>
            {current ? (
              <Text numberOfLines={1} className={cn("shrink-0 text-sm", mutedForegroundClassName)}>
                {current}
              </Text>
            ) : null}
            {/* The second line shows the snippet or hint, so keep where the thread
              lives, unless the hint already names it. */}
            {((props.threadsOnly && !props.item.matchHint) ||
              props.searchMatch ||
              (props.item.matchHint &&
                props.item.matchHint.field !== "project" &&
                props.item.matchHint.field !== "environment")) &&
            props.item.detail ? (
              <Text
                numberOfLines={1}
                className={cn(
                  "max-w-[45%] shrink-0 text-sm",
                  props.threadsOnly && "ms-auto",
                  mutedForegroundClassName,
                )}
              >
                {props.item.detail}
              </Text>
            ) : null}
          </View>
        </View>
        {detail ? <View className={props.threadsOnly ? "ps-8" : "ps-10"}>{detail}</View> : null}
      </View>
      {props.item.offline ? (
        <Text className={cn("shrink-0 text-sm", mutedForegroundClassName)}>
          {gt({ context: "connection status" })`Offline`}
        </Text>
      ) : null}
      {props.threadsOnly ? (
        <View className="w-3.5 shrink-0">
          {status ? <ThreadStatusGlyph status={status} selected={props.selected} /> : null}
        </View>
      ) : null}
      {shortcut ? (
        <NativeText
          numberOfLines={1}
          className={cn(
            "min-w-8 shrink-0 text-right text-sm tabular-nums",
            mutedForegroundClassName,
          )}
        >
          {shortcut}
        </NativeText>
      ) : null}
    </RowPressable>
  );
}
