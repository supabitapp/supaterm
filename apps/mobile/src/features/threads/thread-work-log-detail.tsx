import { useMemo, type ReactNode } from "react";
import { ScrollView, Text as RNText, View } from "react-native";
import type { AssetImageDimensions } from "@supaterm/contracts/assets";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { withOccurrenceKeys } from "@supaterm/shared/occurrenceKeys";
import {
  isJsonToolText,
  toolArgumentLanguage,
  toolCallLines,
  turnItemOutputImages,
  turnItemOutputText,
} from "@supaterm/client-runtime/work-log/item-detail";
import {
  toolGroupAction,
  workEntryViewedImageDimensions,
  workEntryViewedImagePath,
} from "@supaterm/client-runtime/work-log/presentation";
import {
  commandHighlightLanguage,
  withVisibleControlCharacters,
} from "@supaterm/client-runtime/work-log/command-label";
import type { getQuestionAnswerHistory } from "@supaterm/client-runtime/work-log/user-input";

import { AppText as Text, type AppTextProps } from "../../components/ui/AppText";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { cn } from "../../lib/cn";
import { highlightCommand, type HighlightedLines, withTokenStarts } from "../../lib/highlights";
import { formatItemFullDetail, type ThreadFeedActivity } from "../../lib/threadActivity";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useTurnItemDetail } from "../../state/queries";
import { useMarkdownCodeHighlight } from "./markdownCodeHighlightState";
import { QuestionAnswerHistory } from "./QuestionAnswerHistory";
import {
  CommandOutputNotice,
  ThreadCommandOutput,
  useCommandOutputStreaming,
} from "./thread-command-output";
import { ThreadMarkdownImage } from "./ThreadMarkdownImage";
import { useGT } from "gt-react-native";

function ToolCodeText({
  code,
  language,
  theme,
}: {
  readonly code: string;
  readonly language: "typescript" | "html" | "json";
  readonly theme: "light" | "dark";
}) {
  const lines = useMarkdownCodeHighlight({ code, language, theme, enabled: true });
  return <HighlightedCodeText code={code} lines={lines} />;
}

export function CommandCodeText({
  command,
  theme,
  ...textProps
}: Pick<AppTextProps, "numberOfLines" | "onTextLayout"> & {
  readonly command: string;
  readonly theme: "light" | "dark";
}) {
  const code = withVisibleControlCharacters(command.trim());
  const lines = useMemo(
    () => highlightCommand(code, commandHighlightLanguage(code), theme),
    [code, theme],
  );
  return <HighlightedCodeText code={code} lines={lines} {...textProps} />;
}

function HighlightedCodeText({
  code,
  lines,
  ...textProps
}: Pick<AppTextProps, "numberOfLines" | "onTextLayout"> & {
  readonly code: string;
  readonly lines: HighlightedLines | null;
}) {
  const highlighted = (lines ? withTokenStarts(lines) : undefined)?.flatMap((line, lineIndex) => {
    const separator = lineIndex > 0 ? "\n" : "";
    return [
      separator,
      ...line.map(({ token, start }) => {
        // Plain RN Text inherits the mono font; AppText would reset it to sans.
        return (
          <RNText key={start} style={token.color ? { color: token.color } : undefined}>
            {token.content}
          </RNText>
        );
      }),
    ];
  });
  return (
    <Text selectable className="font-mono text-2xs leading-normal text-foreground" {...textProps}>
      {highlighted ?? code}
    </Text>
  );
}

export type ViewedImageRenderer = (
  path: string,
  storedSize: AssetImageDimensions | undefined,
  /** Defaults to the feed's content width, which an expanded row spans. */
  availableWidth?: number,
) => ReactNode;

/** Mounted by MotionPresence, so fetched output survives a closing or reversed fade. */
export function ThreadWorkLogDetail(props: {
  readonly row: ThreadFeedActivity;
  readonly answerEntries: ReturnType<typeof getQuestionAnswerHistory>["entries"] | undefined;
  readonly environmentId: EnvironmentId;
  readonly renderImage: ViewedImageRenderer;
  readonly renderReasoning: (text: string) => ReactNode;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly themeAppearance: "light" | "dark";
}) {
  const gt = useGT();
  const { row } = props;
  // Command rows stream their output, including the final output, from the server.
  const streamsOutput = useCommandOutputStreaming(props.environmentId, row.projectedItem);
  const fetchedDetail = useTurnItemDetail(
    row.fetchesDetail && !streamsOutput
      ? { environmentId: props.environmentId, row: row.projectedItem }
      : null,
  );
  const reasoning = row.projectedItem.item.type === "reasoning" ? row.projectedItem.item : null;
  const fetchedItem = fetchedDetail.data?.item ?? null;
  const fetchedReasoning = fetchedItem?.type === "reasoning" ? fetchedItem : null;
  const reasoningText = reasoning
    ? fetchedReasoning !== null
      ? fetchedReasoning.text
      : reasoning.text
    : null;
  const reasoningStatus =
    reasoning === null || !row.fetchesDetail || fetchedReasoning !== null
      ? null
      : fetchedDetail.error
        ? gt`Couldn't load output: ${{ error: fetchedDetail.error }}`
        : fetchedDetail.data
          ? gt`Output is no longer available.`
          : gt`Loading output…`;
  // Reads keep their path list; the fetched file contents show as output.
  const isRead = toolGroupAction(row.workEntry) === "read";
  // Tool calls show the call in the foreground and the result muted below it.
  const shownItem = fetchedItem ?? row.projectedItem.item;
  const call =
    !isRead && shownItem.type === "command_execution"
      ? toolCallLines({ command: shownItem.input })
      : !isRead && shownItem.type === "dynamic_tool"
        ? toolCallLines({ args: shownItem.input })
        : shownItem.type === "file_search"
          ? toolCallLines({ args: { pattern: shownItem.pattern } })
          : shownItem.type === "web_search"
            ? toolCallLines({ args: { query: shownItem.patterns?.join(", ") } })
            : null;
  const failedExitCode =
    call && shownItem.type === "command_execution" && shownItem.exitCode
      ? shownItem.exitCode
      : null;
  const fullDetail =
    !reasoning &&
    !call &&
    !row.workEntry.questionAnswer &&
    !(shownItem.type === "notification" && row.fetchesDetail)
      ? fetchedItem && !isRead
        ? formatItemFullDetail(row.projectedItem, fetchedItem)
        : row.getFullDetail()
      : null;
  const outputImages = fetchedItem ? turnItemOutputImages(fetchedItem) : [];
  const viewedImagePath = workEntryViewedImagePath(row.workEntry);
  const fetchedOutput =
    streamsOutput || reasoning !== null
      ? null
      : shownItem.type === "file_search" || shownItem.type === "web_search"
        ? turnItemOutputText(shownItem)
        : fetchedItem
          ? (turnItemOutputText(fetchedItem) ??
            (fetchedItem.type === "notification"
              ? fetchedItem.summary
              : fullDetail || outputImages.length > 0 || viewedImagePath
                ? null
                : gt`No output.`))
          : fetchedDetail.error
            ? gt`Couldn't load output: ${{ error: fetchedDetail.error }}`
            : row.fetchesDetail
              ? fetchedDetail.data
                ? gt`Output is no longer available.`
                : gt`Loading output…`
              : null;
  const exitLine =
    failedExitCode === null ? null : (
      <Text className="mt-1.5 font-mono text-2xs leading-normal text-danger-foreground">
        {gt({ context: "failed command exit status" })`exit ${{ code: failedExitCode }}`}
      </Text>
    );
  return (
    <View className={reasoning ? "ml-7 py-1" : "pb-1 pt-0.5"}>
      {props.answerEntries ? (
        <QuestionAnswerHistory environmentId={props.environmentId} entries={props.answerEntries} />
      ) : null}
      {viewedImagePath ? (
        <View className="pb-1.5">
          {props.renderImage(viewedImagePath, workEntryViewedImageDimensions(row.workEntry))}
        </View>
      ) : null}
      {outputImages.map((resource) => (
        <View key={resource.index} className="pb-1.5">
          <ThreadMarkdownImage
            environmentId={props.environmentId}
            resource={resource}
            alt={null}
            onPressPreview={props.onPressPreview}
          />
        </View>
      ))}
      <ScrollView
        nestedScrollEnabled
        directionalLockEnabled
        showsVerticalScrollIndicator
        className="max-h-60"
        contentContainerStyle={{ paddingRight: 8 }}
      >
        {reasoningText !== null ? (
          <>
            {reasoningText ? props.renderReasoning(reasoningText) : null}
            {reasoningStatus ? (
              <Text className="mt-1 font-mono text-2xs leading-normal text-foreground-muted">
                {reasoningStatus}
              </Text>
            ) : null}
          </>
        ) : call ? (
          [
            call.command ? (
              <CommandCodeText key="command" command={call.command} theme={props.themeAppearance} />
            ) : null,
            ...withOccurrenceKeys(
              [...(call.args ?? []), call.argsText].flatMap((line) => (line ? [line] : [])),
              (line) => (typeof line === "string" ? line : `${line.key} ${line.text}`),
            ).map(({ item: line, key }) => {
              if (typeof line === "string") {
                return (
                  <Text
                    key={key}
                    selectable
                    className="font-mono text-2xs leading-normal text-foreground"
                  >
                    {isJsonToolText(line) ? (
                      <ToolCodeText code={line} language="json" theme={props.themeAppearance} />
                    ) : (
                      line
                    )}
                  </Text>
                );
              }
              const language = toolArgumentLanguage(
                line,
                shownItem.type === "dynamic_tool" ? shownItem : undefined,
              );
              const value = language ? (
                <ToolCodeText code={line.text} language={language} theme={props.themeAppearance} />
              ) : (
                line.text
              );
              return language && !line.inlineJson ? (
                <View key={key}>
                  <Text className="font-mono text-2xs leading-normal text-foreground-muted">
                    {line.key}
                  </Text>
                  {value}
                </View>
              ) : (
                <Text
                  key={key}
                  selectable
                  className="font-mono text-2xs leading-normal text-foreground"
                >
                  {line.key} {value}
                </Text>
              );
            }),
          ]
        ) : fullDetail ? (
          <Text selectable className="font-mono text-2xs leading-normal text-foreground-muted">
            {isJsonToolText(fullDetail) ? (
              <ToolCodeText code={fullDetail} language="json" theme={props.themeAppearance} />
            ) : (
              fullDetail
            )}
          </Text>
        ) : null}
        {fetchedOutput ? (
          <Text
            selectable
            className={cn(
              "font-mono text-2xs leading-normal text-foreground-muted",
              (!call || call.command || call.args || call.argsText) && "mt-1.5",
            )}
          >
            {isJsonToolText(fetchedOutput) ? (
              <ToolCodeText code={fetchedOutput} language="json" theme={props.themeAppearance} />
            ) : (
              fetchedOutput
            )}
          </Text>
        ) : null}
        {streamsOutput ? null : exitLine}
      </ScrollView>
      {!streamsOutput &&
      shownItem.type === "command_execution" &&
      shownItem.savedOutputPath !== undefined ? (
        <CommandOutputNotice path={shownItem.savedOutputPath} />
      ) : null}
      {streamsOutput ? (
        <>
          <ThreadCommandOutput
            output={orchestrationEnvironment.v2.commandOutput({
              environmentId: props.environmentId,
              input: {
                threadId: row.projectedItem.sourceThreadId,
                itemId: row.projectedItem.sourceItemId,
              },
            })}
            themeAppearance={props.themeAppearance}
          />
          {exitLine}
        </>
      ) : null}
    </View>
  );
}
