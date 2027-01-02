import type { RuntimeRequestId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { ChevronLeftIcon } from "@supaterm/icons";
import { markdownFieldsDirection, markdownProseDirection, textDirection } from "~/textDirection";
import {
  memo,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { BackgroundThreadContext } from "./backgroundThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { type PendingUserInput } from "../../session-logic";
import type { PendingUserInputDraftAnswer } from "@supaterm/client-runtime/state/pending-user-input";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import { Button } from "../ui/button";
import { CheckboxMark } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Kbd } from "../ui/kbd";
import { cn, isMacPlatform } from "~/lib/utils";
import { isEditableFocused } from "~/lib/editableFocus";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { ComposerBanner } from "./ComposerBanner";
import {
  QuestionAutoDismissAnnouncer,
  QuestionAutoDismissCountdown,
} from "./QuestionAutoDismissTimer";
import { ESCAPE_LAYER_SELECTOR } from "./composerFocusRedirect";
import ChatMarkdown from "../ChatMarkdown";
import { useIsPaneInputOwner, usePaneInputOwner } from "../../chatPanes/paneScope";
import { useGT } from "gt-react";

interface PendingUserInputPanelProps {
  pendingUserInputs: PendingUserInput[];
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled?: boolean;
  respondingRequestIds: RuntimeRequestId[];
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  /** False when the option could not be taken; the panel then neither selects nor advances. */
  onToggleOption: (questionId: string, optionValue: string) => boolean;
  onAdvance: () => void;
  onPrevious: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
  supportsQuestionAutoDismiss?: boolean | undefined;
  /** False where a card around the question has a header of its own. */
  showHeader?: boolean;
}

export const ComposerPendingUserInputPanel = memo(function ComposerPendingUserInputPanel({
  pendingUserInputs,
  cwd,
  threadRef,
  disabled = false,
  respondingRequestIds,
  answers,
  questionIndex,
  onToggleOption,
  onAdvance,
  onPrevious,
  onDismiss,
  supportsQuestionAutoDismiss = false,
  showHeader = true,
}: PendingUserInputPanelProps) {
  if (pendingUserInputs.length === 0) return null;
  const activePrompt = pendingUserInputs[0];
  if (!activePrompt) return null;

  return (
    <ComposerPendingUserInputCard
      key={activePrompt.requestId}
      prompt={activePrompt}
      cwd={cwd}
      threadRef={threadRef}
      disabled={disabled}
      isResponding={respondingRequestIds.includes(activePrompt.requestId)}
      answers={answers}
      questionIndex={questionIndex}
      onToggleOption={onToggleOption}
      onAdvance={onAdvance}
      onPrevious={onPrevious}
      onDismiss={onDismiss}
      timerDeadline={supportsQuestionAutoDismiss ? (activePrompt.autoDismissAt ?? null) : null}
      showHeader={showHeader}
    />
  );
});

const ComposerPendingUserInputCard = memo(function ComposerPendingUserInputCard({
  prompt,
  cwd,
  threadRef,
  disabled,
  isResponding,
  answers,
  questionIndex,
  onToggleOption,
  onAdvance,
  onPrevious,
  onDismiss,
  timerDeadline,
  showHeader,
}: {
  prompt: PendingUserInput;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled: boolean;
  isResponding: boolean;
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  onToggleOption: (questionId: string, optionValue: string) => boolean;
  onAdvance: () => void;
  onPrevious: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
  timerDeadline: string | null;
  showHeader: boolean;
}) {
  const gt = useGT();
  // Message-mode requests remain answerable after their provider turn ends.
  const canRespond = prompt.responseCapability !== "not_resumable";
  const responseDisabled = disabled || isResponding || !canRespond;
  const autoAdvanceTimerRef = useRef<number | null>(null);
  // The auto-advance timer fires after the render that armed it.
  const optionsRef = useRef<HTMLDivElement>(null);
  const questionTextId = useId();
  const advance = useStableCallback(onAdvance);
  const [optimisticSingleSelect, setOptimisticSingleSelect] = useState<{
    questionId: string;
    optionValue: string;
  } | null>(null);
  const [collapsedQuestionId, setCollapsedQuestionId] = useState<string | null>(null);
  const [summaryFadesIn, setSummaryFadesIn] = useState(false);
  // The active question keys the shortcut listener, so it must keep its identity across renders.
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const customAnswerActive = progress.customAnswer.trim().length > 0;
  // Read here, before the hooks below, so the compiler can keep `activeQuestion` cached.
  const draftSelectedOptions = activeQuestion?.options.map(
    (option) =>
      !customAnswerActive && progress.selectedOptionValues.includes(option.value ?? option.label),
  );
  const isCollapsed = collapsedQuestionId !== null && collapsedQuestionId === activeQuestion?.id;

  if (
    activeQuestion &&
    !activeQuestion.multiSelect &&
    optimisticSingleSelect &&
    (optimisticSingleSelect.questionId !== activeQuestion.id ||
      (!customAnswerActive &&
        progress.selectedOptionValues.includes(optimisticSingleSelect.optionValue)))
  ) {
    setOptimisticSingleSelect(null);
  }

  const cancelAutoAdvance = useStableCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- cancel the scheduled selection when its question changes, becomes disabled, or unmounts
  useEffect(() => {
    if (responseDisabled || activeQuestion?.id === undefined) cancelAutoAdvance();
    return cancelAutoAdvance;
  }, [activeQuestion?.id, responseDisabled, cancelAutoAdvance]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- typing replaces the picked option, so it stops that option's auto-advance timer
  useEffect(() => {
    if (progress.customAnswer.length === 0 || autoAdvanceTimerRef.current === null) return;
    window.clearTimeout(autoAdvanceTimerRef.current);
    autoAdvanceTimerRef.current = null;
  }, [progress.customAnswer]);

  // The panel's own window: a thread pop-out has its own keys and focus.
  const ownerWindow = useOwnerWindow();
  const ownerDocument = ownerWindow.document;

  const handleOptionSelection = (questionId: string, optionValue: string) => {
    if (responseDisabled) return;
    if (activeQuestion?.multiSelect) {
      onToggleOption(questionId, optionValue);
      return;
    }
    if (!onToggleOption(questionId, optionValue)) return;
    setOptimisticSingleSelect({ questionId, optionValue });
    cancelAutoAdvance();
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      const hadFocus = optionsRef.current?.contains(ownerDocument.activeElement) ?? false;
      flushSync(advance);
      // The next question's options replace the focused one, so focus would fall to <body>.
      const options = optionsRef.current;
      if (!hadFocus || !options || options.contains(ownerDocument.activeElement)) return;
      (
        options.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        options.querySelector<HTMLElement>("button")
      )?.focus();
    }, 200);
  };

  const selectOptionFromShortcut = useEffectEvent(handleOptionSelection);
  const isPaneInputOwner = usePaneInputOwner();
  const ownsPaneInput = useIsPaneInputOwner();
  const backgroundThread = use(BackgroundThreadContext);
  const shortcutOptionCount =
    activeQuestion && !responseDisabled && !isCollapsed && !backgroundThread && ownsPaneInput
      ? Math.min(activeQuestion.options.length, 9)
      : 0;
  const answerBoxFocused = useSyncExternalStore(
    (onChange) => subscribeToDocumentFocus(ownerDocument, onChange),
    () => isComposerEditorElement(ownerDocument.activeElement),
  );
  const shortcutBadgePrefix =
    shortcutOptionCount > 0 && answerBoxFocused
      ? isMacPlatform(navigator.platform)
        ? "⌥"
        : "Alt+"
      : "";

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts while a question is answerable
  useEffect(() => {
    if (!activeQuestion || shortcutOptionCount === 0) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !isPaneInputOwner()) return;
      const target = event.target;
      // Focus starts in the answer box, where a bare digit types, so a modifier selects there.
      let digit: number;
      if (isComposerEditorElement(target)) {
        digit = answerBoxShortcutDigit(event);
      } else {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (isEditableFocused(target)) return;
        if (
          isElementOfAnyWindow(target) &&
          target.closest(
            '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
          )
        ) {
          return;
        }
        digit = Number.parseInt(event.key, 10);
      }
      if (Number.isNaN(digit) || digit < 1 || digit > 9) return;
      const optionIndex = digit - 1;
      if (optionIndex >= activeQuestion.options.length) return;
      const option = activeQuestion.options[optionIndex];
      if (!option) return;
      if (
        isCommandPaletteOpen(ownerWindow) ||
        ownerDocument.querySelector(ESCAPE_LAYER_SELECTOR) !== null
      )
        return;
      event.preventDefault();
      if (event.repeat) return;
      selectOptionFromShortcut(activeQuestion.id, option.value ?? option.label);
    };
    ownerDocument.addEventListener("keydown", handler);
    return () => ownerDocument.removeEventListener("keydown", handler);
  }, [activeQuestion, isPaneInputOwner, ownerDocument, ownerWindow, shortcutOptionCount]);

  if (!activeQuestion) {
    return null;
  }

  const promptDirection = markdownFieldsDirection(
    prompt.questions.flatMap((question) => [
      question.header,
      question.question,
      ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
    ]),
  );
  const questionTextAlign = promptDirection === "rtl" ? "text-right" : "text-left";
  const canGoBack = questionIndex > 0 && !isResponding;
  const header = activeQuestion.header.trim();
  const hasOwnHeader = header !== "" && header !== activeQuestion.question.trim();

  return (
    <Collapsible
      dir={promptDirection}
      open={!isCollapsed}
      data-pending-user-input-options={shortcutOptionCount > 0 ? shortcutOptionCount : undefined}
      onOpenChange={(open) => {
        setCollapsedQuestionId(open ? null : activeQuestion.id);
        setSummaryFadesIn(!open);
      }}
    >
      {showHeader ? (
        <div className="flex items-center gap-2 px-2 py-1 text-muted-foreground">
          <CollapsibleTrigger
            render={<ComposerBanner.Row render={<button type="button" />} />}
            title={
              isCollapsed
                ? gt`Show the question and its options`
                : gt`Hide the question and its options`
            }
            data-pending-user-input-toggle={isCollapsed ? "collapsed" : "expanded"}
            className="min-h-8 flex-1 hover:text-foreground pointer-coarse:min-h-11"
          >
            <ComposerBanner.Icon>
              <ComposerBanner.ToggleIcon expanded={!isCollapsed} />
            </ComposerBanner.Icon>
            <ComposerBanner.Content className="gap-2">
              {hasOwnHeader || !isCollapsed ? (
                <span
                  className={cn(
                    "min-w-0 font-medium",
                    isCollapsed ? "max-w-1/2 truncate" : "wrap-anywhere",
                  )}
                  dir={hasOwnHeader ? textDirection(header) : undefined}
                >
                  {hasOwnHeader ? header : gt`Needs input`}
                </span>
              ) : null}
              {isCollapsed ? (
                <span
                  data-enter={summaryFadesIn ? "" : undefined}
                  onTransitionEnd={() => setSummaryFadesIn(false)}
                  className={cn(
                    "min-w-0 flex-1 truncate text-secondary-label transition-opacity duration-200 ease-drawer data-enter:starting:opacity-0 motion-reduce:transition-none",
                    questionTextAlign,
                  )}
                  dir={markdownProseDirection(activeQuestion.question)}
                >
                  {activeQuestion.question}
                </span>
              ) : null}
            </ComposerBanner.Content>
          </CollapsibleTrigger>
          <ComposerBanner.Actions className="flex-nowrap gap-2">
            {timerDeadline !== null ? (
              <QuestionAutoDismissCountdown deadline={timerDeadline} />
            ) : null}
            {prompt.questions.length > 1 ? (
              <span className="flex items-center gap-1 font-medium tabular-nums">
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`Previous question`}
                  title={gt`Previous question`}
                  aria-disabled={!canGoBack}
                  disabled={!canGoBack}
                  onClick={onPrevious}
                >
                  <ChevronLeftIcon className="size-3.5 rtl:rotate-180" />
                </Button>
                {questionIndex + 1}/{prompt.questions.length}
              </span>
            ) : null}
            {prompt.dismissible ? (
              <Button
                variant="ghost-muted"
                size="sm"
                title={gt`Dismiss question without answering`}
                disabled={responseDisabled}
                data-pending-user-input-dismiss
                onClick={() => {
                  cancelAutoAdvance();
                  onDismiss(prompt.requestId);
                }}
              >
                {gt`Skip`}
              </Button>
            ) : null}
          </ComposerBanner.Actions>
        </div>
      ) : null}
      {timerDeadline !== null ? <QuestionAutoDismissAnnouncer deadline={timerDeadline} /> : null}
      <CollapsiblePanel>
        <ComposerBanner.ScrollGroup key={activeQuestion.id}>
          <div className="flex h-[min(5rem,20dvh)] shrink-999 basis-[content] flex-col">
            <ComposerBanner.Scroll className="flex flex-col">
              <ComposerBanner.Body className="px-3 pb-2 wrap-anywhere sm:ps-3">
                <div id={questionTextId} className="px-1 pb-1 text-pretty">
                  <ChatMarkdown
                    text={activeQuestion.question}
                    cwd={cwd}
                    threadRef={threadRef}
                    lineBreaks
                    className={cn("font-semibold text-foreground", questionTextAlign)}
                  />
                </div>
              </ComposerBanner.Body>
            </ComposerBanner.Scroll>
          </div>
          <ComposerBanner.Scroll className="flex flex-col">
            <ComposerBanner.Body className="px-3 pb-2 wrap-anywhere sm:ps-3">
              <div
                ref={optionsRef}
                role="group"
                aria-labelledby={questionTextId}
                className="mt-2 flex flex-col gap-1 empty:hidden"
              >
                {activeQuestion.options.map((option, index) => {
                  const optionValue = option.value ?? option.label;
                  const isOptimisticallySelected =
                    optimisticSingleSelect?.questionId === activeQuestion.id &&
                    optimisticSingleSelect.optionValue === optionValue;
                  const isSelected =
                    isOptimisticallySelected || draftSelectedOptions?.[index] === true;
                  const className = cn(
                    questionTextAlign,
                    "flex min-h-9 w-full items-start gap-2.5 rounded-lg px-3 py-2.5 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none pointer-coarse:min-h-11",
                    isSelected
                      ? "bg-foreground/10 text-foreground"
                      : "bg-foreground/4 text-foreground enabled:hover:bg-foreground/8 enabled:active:bg-foreground/12",
                    responseDisabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                  );
                  // The h-5 slots match the label's line box, so the indicator and shortcut stay on its first line.
                  const content = (
                    <>
                      <span className="pointer-events-none flex h-5 shrink-0 items-center">
                        {activeQuestion.multiSelect ? (
                          <CheckboxMark checked={isSelected} />
                        ) : (
                          <OptionRadio checked={isSelected} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                        <span className="text-sm" dir={textDirection(option.label)}>
                          {option.label}
                        </span>
                        {option.description && option.description !== option.label ? (
                          <span
                            className="text-xs/4.5 text-muted-foreground"
                            dir={textDirection(option.description)}
                          >
                            {option.description}
                          </span>
                        ) : null}
                      </div>
                      {index < 9 ? (
                        <span className="flex h-5 min-w-7 shrink-0 items-center justify-end pointer-coarse:hidden">
                          <Kbd>{`${shortcutBadgePrefix}${index + 1}`}</Kbd>
                        </span>
                      ) : null}
                    </>
                  );
                  // The preview sits outside the button: it can hold links, and a click on a single-select option advances.
                  return (
                    <div key={`${activeQuestion.id}:${optionValue}`}>
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        disabled={responseDisabled}
                        onClick={() => {
                          handleOptionSelection(activeQuestion.id, optionValue);
                        }}
                        className={className}
                      >
                        {content}
                      </button>
                      {option.preview ? (
                        <ChatMarkdown
                          text={option.preview}
                          cwd={cwd}
                          threadRef={threadRef}
                          lineBreaks
                          className="ps-10 pe-3 py-2 text-xs text-muted-foreground"
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </ComposerBanner.Body>
          </ComposerBanner.Scroll>
        </ComposerBanner.ScrollGroup>
      </CollapsiblePanel>
    </Collapsible>
  );
});

// Drawn with ui/radio-group's look instead of using its Radio: Radio only checks inside a
// RadioGroup, whose arrow keys select options and would trip the single-select auto-advance.
function OptionRadio({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding sm:size-4 dark:bg-input/32",
        checked ? "shadow-none" : "shadow-xs/5",
      )}
    >
      {checked ? (
        <span className="-inset-px absolute flex items-center justify-center rounded-full bg-primary before:size-2 before:rounded-full before:bg-primary-foreground sm:before:size-1.5 forced-colors:bg-[Highlight]" />
      ) : null}
    </span>
  );
}

function isComposerEditorElement(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-testid="composer-editor"]') !== null;
}

function subscribeToDocumentFocus(ownerDocument: Document, onChange: () => void) {
  ownerDocument.addEventListener("focusin", onChange);
  ownerDocument.addEventListener("focusout", onChange);
  return () => {
    ownerDocument.removeEventListener("focusin", onChange);
    ownerDocument.removeEventListener("focusout", onChange);
  };
}

// Option+digit, plus Control+digit on macOS; the digit comes from event.code. Numpad is excluded
// (Alt+numpad enters character codes on Windows). On macOS, Option+digit that types printable
// ASCII (UK `#`, German `[`) keeps typing; AZERTY Alt+Digit1 reports `&` off macOS and still picks.
function answerBoxShortcutDigit(event: globalThis.KeyboardEvent): number {
  if (event.metaKey || event.shiftKey) return Number.NaN;
  const isMac = isMacPlatform(navigator.platform);
  const optionDigit = event.altKey && !event.ctrlKey;
  const controlDigit = event.ctrlKey && !event.altKey && isMac;
  if (!optionDigit && !controlDigit) return Number.NaN;
  if (optionDigit && isMac && /^[!-/:-~]$/.test(event.key)) return Number.NaN;
  const match = /^Digit([1-9])$/.exec(event.code);
  return match ? Number(match[1]) : Number.NaN;
}
