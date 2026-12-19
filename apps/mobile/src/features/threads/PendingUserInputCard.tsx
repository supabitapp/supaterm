import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import * as Haptics from "expo-haptics";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@supaterm/contracts";
import type { ThreadUserInputQuestion } from "@supaterm/client-runtime/state/thread-requests";
import {
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@supaterm/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  LayoutAnimationConfig,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type DerivedValue,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
  type LayoutAnimation,
  type SharedValue,
} from "react-native-reanimated";

import { QuestionAutoDismissToggle } from "./QuestionAutoDismissTimer";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { ListSection } from "../../components/ui/ListSection";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { ControlPill } from "../../components/ui/ControlPill";
import { cn } from "../../lib/cn";
import { playDecisionHaptic } from "../../lib/decisionHaptic";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { appAtomRegistry } from "../../state/atom-registry";
import { useLiveThreadLinkLabels } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import {
  isPendingUserInputOptionSelected,
  isPendingUserInputQuestionAnswered,
  resumePendingUserInputQuestionIndex,
  type PendingUserInputDraftAnswer,
} from "@supaterm/client-runtime/state/pending-user-input";
import type { PendingUserInput } from "../../lib/threadActivity";
import { T, useGT, plural, part } from "gt-react-native";

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onPauseTimer: (requestId: RuntimeRequestId) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
  readonly supportsQuestionAutoDismiss?: boolean;
}

/** Long enough to see the picked option highlight before the next question replaces it. */
const SINGLE_SELECT_ADVANCE_DELAY_MS = 200;

/**
 * Both pages travel the window width on one curve, so they move as a unit and
 * sit side by side instead of overlapping; the card clips whatever is outside it.
 */
const QUESTION_PUSH_TIMING = {
  duration: 300,
  easing: Easing.bezier(0.32, 0.72, 0, 1),
  reduceMotion: ReduceMotion.System,
};

/**
 * Keyed by question so paging pushes the old question out and the new one in.
 * The config skips both when the card itself mounts or unmounts, so only a
 * page change animates.
 */
function QuestionPage(props: {
  readonly questionId: string | undefined;
  /** 1 when paging forward (pages move left), -1 when paging back. */
  readonly direction: SharedValue<number>;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const { direction } = props;
  // The worklets read the direction when they run, because the outgoing page
  // keeps the exiting prop it last rendered with.
  const pushIn = useCallback(
    (values: EntryAnimationsValues): LayoutAnimation => {
      "worklet";
      return {
        initialValues: { transform: [{ translateX: values.windowWidth * direction.get() }] },
        animations: { transform: [{ translateX: withTiming(0, QUESTION_PUSH_TIMING) }] },
      };
    },
    [direction],
  );
  const pushOut = useCallback(
    (values: ExitAnimationsValues): LayoutAnimation => {
      "worklet";
      return {
        initialValues: { transform: [{ translateX: 0 }] },
        animations: {
          transform: [
            { translateX: withTiming(-values.windowWidth * direction.get(), QUESTION_PUSH_TIMING) },
          ],
        },
      };
    },
    [direction],
  );
  return (
    <LayoutAnimationConfig skipEntering skipExiting>
      <Animated.View
        key={props.questionId}
        entering={pushIn}
        exiting={pushOut}
        className={props.className}
        style={props.style}
      >
        {props.children}
      </Animated.View>
    </LayoutAnimationConfig>
  );
}

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(
      props.workspaceRoot,
      link.path,
      appAtomRegistry.get(serverEnvironment.configValueAtom(props.environmentId))?.homeDirectory,
    );
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path,
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  const textStyle = useMemo(
    () => ({ ...styles.nativeTextStyle, fontWeight: "500" }),
    [styles.nativeTextStyle],
  );
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={textStyle}
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
    />
  );
}

export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const { colorScheme } = useControlTheme();
  const { requestId, questions } = props.pendingUserInput;
  const questionCount = questions.length;
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === requestId;
  const responseDisabled = !canRespond || isResponding;
  const setDirection = markdownProseDirection(
    questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );

  // One question per page, like the desktop composer. Drafts outlive the card,
  // so a reopened request resumes at its first unanswered question.
  const [page, setPage] = useState(() => ({
    requestId,
    index: resumePendingUserInputQuestionIndex(questions, props.drafts),
  }));
  if (page.requestId !== requestId) {
    setPage({ requestId, index: resumePendingUserInputQuestionIndex(questions, props.drafts) });
  }
  const questionIndex = Math.min(page.index, Math.max(questionCount - 1, 0));
  const question = questions[questionIndex];
  const activeDraft = question ? props.drafts[question.id] : undefined;
  const isLastQuestion = questionIndex >= questionCount - 1;
  const questionAnswered =
    question !== undefined && isPendingUserInputQuestionAnswered(question, activeDraft);
  const attachmentsPreparing = activeDraft?.attachmentsPreparing === true;
  const canSubmit = props.canOperateThread && !responseDisabled && props.answers !== null;

  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAutoAdvance = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- clears the pending auto-advance timer on unmount
  useEffect(() => cancelAutoAdvance, [cancelAutoAdvance]);
  const pushDirection = useSharedValue(1);
  const describeQuestion = (index: number) => {
    const header = questions[index]?.header ?? gt`Fill in the pending answers`;
    return questionCount > 1
      ? gt`${{ header }}, question ${{ index: index + 1 }} of ${{ count: questionCount }}`
      : header;
  };
  const goToQuestion = (index: number) => {
    cancelAutoAdvance();
    // Leaving unmounts the page's answer field, which would drop a paste or
    // pick that is still converting.
    if (attachmentsPreparing) {
      return;
    }
    Keyboard.dismiss();
    pushDirection.set(index > questionIndex ? 1 : -1);
    setPage({ requestId, index });
    AccessibilityInfo.announceForAccessibility(describeQuestion(index));
  };
  const advance = (scheduledRequestId: RuntimeRequestId) => {
    if (scheduledRequestId !== requestId) {
      return;
    }
    if (!isLastQuestion) {
      goToQuestion(questionIndex + 1);
    } else if (canSubmit) {
      void props.onSubmit();
    }
  };
  // The delayed advance must see the answer the tap just recorded, so it reads
  // the latest render's advance instead of the one that scheduled it, and skips
  // a request that replaced the one tapped.
  const advanceRef = useRef(advance);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes the committed advance to a ref read by the delayed auto-advance timer
  useLayoutEffect(() => {
    advanceRef.current = advance;
  });
  const selectOption = (selectedQuestion: ThreadUserInputQuestion, optionValue: string) => {
    // A transcript landing after the tap would replace the option and could ride its auto-submit.
    if (attachmentsPreparing) return;
    props.onSelectOption(requestId, selectedQuestion, optionValue);
    if (selectedQuestion.multiSelect) {
      return;
    }
    cancelAutoAdvance();
    advanceTimerRef.current = setTimeout(() => {
      advanceTimerRef.current = null;
      advanceRef.current(requestId);
    }, SINGLE_SELECT_ADVANCE_DELAY_MS);
  };

  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const notifyCoverage = () => {
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  // Android hit-tests inside the parent; its height is also the space the card takes below the feed.
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const autoDismissAt = props.supportsQuestionAutoDismiss
    ? (props.pendingUserInput.autoDismissAt ?? null)
    : null;
  const stopButton = props.onStopThread ? (
    <ControlPill
      accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
      icon="stop.fill"
      variant="danger"
      iconNode={
        props.collapsed ? (
          <SymbolView name="stop.fill" size={13} tintColorClassName="accent-danger-foreground" />
        ) : undefined
      }
      className={props.collapsed ? "bg-transparent" : undefined}
      disabled={!props.canOperateThread}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        props.onStopThread?.();
      }}
    />
  ) : null;
  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center justify-center gap-2"
    >
      <QuestionAutoDismissToggle
        deadline={autoDismissAt}
        accessibilityLabel={gt`${plural({ count: questionCount }, { one: part`Expand user input, ${{ count: questionCount }} question`, other: part`Expand user input, ${{ count: questionCount }} questions` })}`}
        onPress={props.onToggleCollapsed}
        className="min-h-[44px] shrink flex-row items-center gap-2 active:opacity-70"
      >
        {(timer) => (
          <>
            <Chip
              glass
              colorScheme={colorScheme}
              label={gt`${plural({ count: questionCount }, { one: part`${{ count: questionCount }} question`, other: part`${{ count: questionCount }} questions` })}`}
              trailingIcon="chevron.up"
            />
            {timer}
          </>
        )}
      </QuestionAutoDismissToggle>
      {props.collapsed ? stopButton : null}
    </View>
  );
  const inlineActions = questionCount === 1 && autoDismissAt === null;
  const actions = (
    <View className={cn("min-w-0 flex-row gap-2.5", inlineActions && "flex-1")}>
      {questionIndex > 0 ? (
        <Button
          label={gt`Back`}
          tone="secondary"
          disabled={attachmentsPreparing}
          onPress={() => goToQuestion(questionIndex - 1)}
        />
      ) : null}
      <View className="flex-1">
        {isLastQuestion ? (
          <Button
            label={questionCount > 1 ? gt`Submit answers` : gt`Submit answer`}
            fullWidth
            tone={props.answers ? "primary" : "secondary"}
            disabled={!canSubmit}
            onPress={() => {
              cancelAutoAdvance();
              playDecisionHaptic(true);
              void props.onSubmit();
            }}
          />
        ) : (
          <Button
            label={gt`Next question`}
            tone={questionAnswered ? "primary" : "secondary"}
            disabled={!questionAnswered}
            onPress={() => goToQuestion(questionIndex + 1)}
          />
        )}
      </View>
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
    >
      {/* Remounting per question also starts each page scrolled to its top. */}
      <QuestionPage
        questionId={question?.id}
        direction={pushDirection}
        className="min-h-0"
        style={{ flexShrink: 1 }}
      >
        <ScrollView
          bounces={false}
          className="min-h-0"
          contentContainerClassName="gap-2 pb-1"
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator
          style={{ flexShrink: 1 }}
        >
          {!canRespond ? (
            <Text className="font-sans text-sm leading-5 text-foreground-muted">
              <T>
                The provider process for this request is no longer available. Interrupt or restart
                the run to continue.
              </T>
            </Text>
          ) : null}
          {question ? (
            <>
              <QuestionText
                markdown={question.question}
                environmentId={props.environmentId}
                threadId={props.threadId}
                workspaceRoot={props.workspaceRoot}
                setDirection={setDirection}
                preserveSoftBreaks
              />
              {question.header.trim() && question.header.trim() !== question.question.trim() ? (
                <Text
                  textRole="footnote"
                  className="font-supaterm-medium text-foreground-secondary"
                  style={proseDirectionStyle(question.header, setDirection)}
                >
                  {question.header}
                </Text>
              ) : null}
              {question.multiSelect ? (
                <Text textRole="footnote" className="text-foreground-secondary">
                  <T>Select all that apply</T>
                </Text>
              ) : null}
              <ListSection>
                {question.options.map((option, index) => {
                  const optionValue = option.value ?? option.label.trim();
                  const selected = isPendingUserInputOptionSelected(
                    question,
                    activeDraft,
                    optionValue,
                  );
                  const description =
                    option.description !== option.label ? option.description : undefined;
                  return (
                    <View
                      key={optionValue}
                      className={index > 0 ? "border-t border-border-subtle" : undefined}
                    >
                      <Pressable
                        accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                        accessibilityState={{ checked: selected, disabled: responseDisabled }}
                        disabled={responseDisabled}
                        className={cn(
                          "min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-subtle",
                          responseDisabled && "opacity-45",
                        )}
                        onPress={() => selectOption(question, optionValue)}
                      >
                        <View className="min-w-0 flex-1 gap-0.5">
                          <Text
                            textRole="body"
                            style={proseDirectionStyle(option.label, setDirection)}
                          >
                            {option.label}
                          </Text>
                          {description ? (
                            <Text
                              textRole="footnote"
                              className="text-foreground-secondary"
                              style={proseDirectionStyle(description, setDirection)}
                            >
                              {description}
                            </Text>
                          ) : null}
                        </View>
                        <View
                          accessibilityElementsHidden
                          importantForAccessibility="no-hide-descendants"
                          className="size-6 items-center justify-center"
                        >
                          {selected ? (
                            <SymbolView
                              name="checkmark"
                              size={18}
                              tintColorClassName="accent-primary-text"
                              type="monochrome"
                              weight="semibold"
                            />
                          ) : null}
                        </View>
                      </Pressable>
                      {option.preview ? (
                        <View className="px-4 pb-3">
                          <QuestionText
                            markdown={option.preview}
                            environmentId={props.environmentId}
                            threadId={props.threadId}
                            workspaceRoot={props.workspaceRoot}
                            setDirection={setDirection}
                            preserveSoftBreaks
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </ListSection>
              {question.allowCustomAnswer !== false ? (
                <QuestionAttachments
                  key={`${requestId}:${question.id}`}
                  requestId={requestId}
                  question={question}
                  questions={questions}
                  disabled={responseDisabled}
                  value={activeDraft?.customAnswer ?? ""}
                  onChangeText={(value) =>
                    props.onChangeCustomAnswer(requestId, question.id, value)
                  }
                  onInputFocusChange={props.onInputFocusChange}
                  onStartDictation={() => props.onPauseTimer(requestId)}
                />
              ) : null}
            </>
          ) : null}
        </ScrollView>
      </QuestionPage>
      <View className="flex-row items-center gap-2">
        <QuestionAutoDismissToggle
          deadline={autoDismissAt}
          accessibilityLabel={describeQuestion(questionIndex)}
          accessibilityHint={gt`Collapses user input`}
          onPress={props.onToggleCollapsed}
          className={cn(
            "min-h-[44px] flex-row items-center gap-2 active:opacity-70",
            !inlineActions && "flex-1",
          )}
        >
          {(timer) => (
            <>
              <View className="size-11 items-center justify-center rounded-full bg-subtle-strong">
                <SymbolView
                  name="chevron.down"
                  size={13}
                  tintColorClassName="accent-icon-subtle"
                  type="monochrome"
                />
              </View>
              {questionCount > 1 ? (
                <Text className="font-sans text-xs tabular-nums text-foreground-muted">
                  {gt`${{ index: questionIndex + 1 }} of ${{ count: questionCount }}`}
                </Text>
              ) : null}
              {timer}
            </>
          )}
        </QuestionAutoDismissToggle>
        {inlineActions ? actions : null}
        {props.collapsed ? null : stopButton}
      </View>
      {inlineActions ? null : actions}
      {props.pendingUserInput.dismissible ? (
        <Button
          label={gt`Skip`}
          tone="text"
          disabled={isResponding || !props.canOperateThread}
          onPress={() => {
            cancelAutoAdvance();
            playDecisionHaptic(false);
            void props.onDismiss();
          }}
        />
      ) : null}
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-tertiary">
          <T>This connection cannot submit answers.</T>
        </Text>
      ) : null}
    </Animated.View>
  );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}
