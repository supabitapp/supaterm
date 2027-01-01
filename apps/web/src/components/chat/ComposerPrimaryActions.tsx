import {
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
  type Ref,
} from "react";
import { CheckIcon, CornerUpRightIcon, ListPlusIcon, PlayIcon } from "@supaterm/icons";
import type { ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import type { ClientSettings } from "@supaterm/contracts/settings";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, isMacPlatform } from "~/lib/utils";
import { composerSendShortcutLabels, type ComposerSendAction } from "../../composer-logic";
import { shortcutLabelForCommand } from "../../keybindings";
import { useShortcutModifierState } from "../../shortcutModifierState";
import { Kbd } from "../ui/kbd";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipShortcutLabel, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  type ActiveTurnComposerAction,
  alternateComposerDispatchAction,
  stopPressRepeatsSend,
  type ComposerPress,
} from "@supaterm/client-runtime/state/composer-dispatch";
import {
  composerStopDeadlineMs,
  expireComposerStop,
  requestComposerStop,
  resolveComposerPrimaryAction,
  stepComposerStop,
  type ComposerPrimaryAction,
  type ComposerPrimaryActionBlock,
  type ComposerPrimaryActionInput,
  type ComposerStopState,
} from "./composerPrimaryAction.logic";
import { msg, useGT, useMessages } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

interface ComposerPrimaryActionsProps extends Omit<
  ComposerPrimaryActionInput,
  "alternateModifier" | "stopPhase"
> {
  /** The run a Stop click interrupts; a new run starts its Stop afresh. */
  runId?: string | null;
  compact: boolean;
  keybindings: ResolvedKeybindingsConfig;
  sendShortcut?: ClientSettings["sendShortcut"] | undefined;
  isDraftThread?: boolean | undefined;
  hasMultilinePrompt?: boolean | undefined;
  preserveComposerFocusOnPointerDown?: boolean;
  onSubmitMessage?: MouseEventHandler<HTMLButtonElement>;
  onResume?: () => void;
  onInterrupt: () => void;
  stopRef?: Ref<ComposerStopHandle | null>;
}

const formatPendingPrimaryActionLabel = (
  input: {
    compact: boolean;
    isLastQuestion: boolean;
    isResponding: boolean;
    questionIndex: number;
  },
  resolve: MessageResolver,
) => {
  if (input.isResponding) {
    return resolve(msg("Submitting..."));
  }
  if (input.compact) {
    return input.isLastQuestion
      ? resolve(msg({ context: "verb, submits answers" })`Submit`)
      : resolve(msg({ context: "button that goes to the next question" })`Next`);
  }
  if (!input.isLastQuestion) {
    return resolve(msg("Next question"));
  }
  return input.questionIndex > 0 ? resolve(msg("Submit answers")) : resolve(msg("Submit answer"));
};

// The composer's labeled primary action shares the send button's
// message-action pill, so they are composer-owned buttons rather than restyled Buttons.
const messageActionPillClassName =
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-message-action font-medium text-base text-message-action-foreground shadow-xs shadow-message-action/24 outline-none hover:bg-message-action-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 disabled:shadow-none sm:text-sm";

export function ComposerSendButton(props: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className="flex h-9 w-9 items-center justify-center rounded-full bg-message-action text-message-action-foreground shadow-xs transition-[scale,background-color] duration-150 ease-out motion-reduce:transition-none enabled:cursor-pointer enabled:shadow-message-action/24 enabled:inset-shadow-control-highlight hover:scale-105 hover:bg-message-action-hover active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:opacity-64 disabled:shadow-none disabled:hover:scale-100 sm:h-8 sm:w-8 [&_svg]:pointer-events-none"
    />
  );
}

export function ComposerSendArrowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const preventPointerFocus: PointerEventHandler<HTMLElement> = (event) => {
  event.preventDefault();
};

const SUBMIT_ACTIONS: Record<
  Exclude<ComposerPrimaryAction["kind"], "answer" | "stop">,
  { label: string; icon: ReactNode }
> = {
  resume: {
    label: msg("Resume thread"),
    icon: <PlayIcon weight="fill" className="size-4" aria-hidden="true" />,
  },
  "update-queued": {
    label: msg("Update queued message"),
    icon: <CheckIcon className="size-4" aria-hidden="true" />,
  },
  queue: {
    label: msg("Queue message"),
    icon: <ListPlusIcon className="size-4" aria-hidden="true" />,
  },
  steer: {
    label: msg("Steer message"),
    icon: <CornerUpRightIcon className="size-4" aria-hidden="true" />,
  },
  send: { label: msg("Submit message"), icon: <ComposerSendArrowIcon /> },
};

// A reason without copy here leaves the control disabled under its usual label.
function blockedStatusLabel(
  blocked: ComposerPrimaryActionBlock | null,
  resolve: MessageResolver,
): string | null {
  if (blocked === null) return null;
  switch (blocked.reason) {
    case "environment-disconnected":
      return resolve(msg("Environment disconnected"));
    case "project-required":
      return resolve(msg("Choose a project above to start a thread"));
    case "provider-unavailable":
      return resolve(msg("Enable a provider in Settings to send a message"));
    case "send-disabled":
      return blocked.message;
    case "provider-pending":
    case "question-not-answerable":
    case "not-permitted":
    case "answer-incomplete":
    case "nothing-to-send":
      return null;
  }
}

const FOLLOW_UP_ACTION_LABELS: Record<ActiveTurnComposerAction, string> = {
  queue: msg("Queue message"),
  steer: msg("Steer current run"),
  restart: msg("Restart run"),
};

// The click action leads; the others only appear while a key runs them.
const SEND_ACTION_ORDER: ReadonlyArray<ComposerSendAction> = [
  "foreground",
  "newLine",
  "alternate",
  "background",
  "next",
];

/** Every way to send from the composer with the key that does it. */
function SendActionsTooltip(props: {
  shortcuts: ReturnType<typeof composerSendShortcutLabels>;
  isRunning: boolean;
  followUpBehavior: ClientSettings["followUpBehavior"];
  canSteer: boolean;
  isDraftThread: boolean;
}) {
  const { shortcuts, isRunning, followUpBehavior, canSteer, isDraftThread } = props;
  const gt = useGT();
  const m = useMessages();
  const labels: Record<ComposerSendAction, string> = {
    foreground: isRunning
      ? m(FOLLOW_UP_ACTION_LABELS[canSteer ? followUpBehavior : "queue"])
      : gt`Send message`,
    newLine: gt`New line`,
    alternate: m(FOLLOW_UP_ACTION_LABELS[alternateComposerDispatchAction(followUpBehavior)]),
    background: isDraftThread ? gt`Send in background` : gt`Send and start new thread`,
    next: gt`Send and go to next thread`,
  };

  return (
    <div className="grid gap-1.5 py-0.5">
      {SEND_ACTION_ORDER.flatMap((action) =>
        action === "foreground" ||
        (shortcuts[action] !== undefined && (action !== "alternate" || canSteer))
          ? [
              <TooltipShortcutLabel key={action} shortcut={shortcuts[action] ?? null}>
                {action === "foreground" ? (
                  <span className="font-medium">{labels[action]}</span>
                ) : (
                  labels[action]
                )}
              </TooltipShortcutLabel>,
            ]
          : [],
      )}
    </div>
  );
}

/** Where and with what a click was made. Null for the keyboard, which cannot repeat a click. */
function pointerPress(event: ReactMouseEvent): ComposerPress | null {
  if (event.detail === 0) return null;
  const native = event.nativeEvent;
  return {
    at: performance.now(),
    x: event.clientX,
    y: event.clientY,
    // Read by shape: a pop-out's events come from another window's PointerEvent, and some
    // browsers still send a plain MouseEvent for click, which names no input.
    source:
      "pointerType" in native && typeof native.pointerType === "string" ? native.pointerType : null,
  };
}

/** Lets the stop shortcut go through the same pending Stop state as a click. */
export interface ComposerStopHandle {
  requestStop: () => void;
}

/** Where a Stop on the given run stands, stepped each render and expired by its timers. */
export function useComposerStop(input: {
  readonly runId: string | null;
  readonly canInterrupt: boolean;
  readonly canOperateThread: boolean;
  readonly onInterrupt: () => void;
  readonly stopRef?: Ref<ComposerStopHandle | null> | undefined;
}) {
  const [storedStop, setStop] = useState<ComposerStopState>({
    runId: input.runId,
    phase: "idle",
  });
  const stop = stepComposerStop(storedStop, input);
  if (stop !== storedStop) setStop(stop);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- timers that re-enable an unanswered Stop and lift the landed click guard
  useEffect(() => {
    const deadlineMs = composerStopDeadlineMs(stop.phase);
    if (deadlineMs === null) return;
    const timeout = setTimeout(() => setStop(expireComposerStop), deadlineMs);
    return () => clearTimeout(timeout);
  }, [stop.phase]);
  const request = (clicked: boolean) => {
    if (!input.canOperateThread || stop.phase === "pending") return;
    setStop((current) => requestComposerStop(current, clicked));
    input.onInterrupt();
  };
  useImperativeHandle(input.stopRef, () => ({ requestStop: () => request(false) }));
  const sendPress = useRef<ComposerPress | null>(null);
  return {
    phase: stop.phase,
    // Stop takes the clicked action's place, so the second half of a double click would land on it.
    noteSendClick: (event: ReactMouseEvent) => {
      sendPress.current = pointerPress(event);
    },
    clickStop: (event: ReactMouseEvent) => {
      const press = pointerPress(event);
      if (press && sendPress.current && stopPressRepeatsSend(sendPress.current, press)) return;
      request(true);
    },
  };
}

export function ComposerStopButton(props: {
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly canOperateThread: boolean;
  readonly stopping: boolean;
  readonly insidePendingAction: boolean;
  readonly preserveComposerFocusOnPointerDown: boolean;
  readonly onStop: MouseEventHandler;
}) {
  const gt = useGT();
  const { canOperateThread, stopping } = props;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          className={cn(
            "flex shrink-0 cursor-pointer items-center justify-center rounded-full bg-destructive/90 text-white shadow-xs shadow-destructive/24 inset-shadow-control-highlight transition-colors duration-150 ease-out hover:bg-destructive active:inset-shadow-control-pressed active:shadow-none disabled:cursor-default disabled:opacity-64 disabled:hover:bg-destructive/90 motion-reduce:transition-none [&_svg]:pointer-events-none",
            props.insidePendingAction ? "size-8 sm:size-7" : "size-8 sm:h-8 sm:w-8",
          )}
          onPointerDown={props.preserveComposerFocusOnPointerDown ? preventPointerFocus : undefined}
          disabled={!canOperateThread || stopping}
          onClick={(event) => {
            if (!canOperateThread || stopping) return;
            props.onStop(event);
          }}
          aria-label={stopping ? gt`Stopping` : gt`Stop generation`}
        />
      }
      label={
        <TooltipShortcutLabel
          shortcut={shortcutLabelForCommand(props.keybindings, "thread.stop", {
            context: { composerEmpty: true, turnRunning: true },
          })}
        >
          {stopping ? gt`Stopping…` : gt({ context: "verb, stops the running agent" })`Interrupt`}
        </TooltipShortcutLabel>
      }
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
        <rect x="2" y="2" width="8" height="8" rx="1.5" />
      </svg>
    </SharedTooltipTrigger>
  );
}

export function ComposerShortcutCue({
  label,
  shortcut,
  visible,
  onClick,
}: {
  label: string;
  shortcut: string;
  visible: boolean;
  onClick?: () => void;
}) {
  const cue = (
    <>
      {label}
      <Kbd variant="raised">{shortcut}</Kbd>
    </>
  );
  const className = cn(
    "-order-1 hidden items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground transition-[opacity,visibility] duration-150 ease-out pointer-fine:inline-flex motion-reduce:transition-none",
    !visible && "invisible opacity-0",
  );
  return onClick ? (
    <button
      type="button"
      className={cn(className, "h-7 rounded-md px-1.5 hover:bg-foreground/5 hover:text-foreground")}
      inert={!visible}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {cue}
    </button>
  ) : (
    <span className={className} inert={!visible}>
      {cue}
    </span>
  );
}

export const ComposerPrimaryActions = memo(function ComposerPrimaryActions({
  compact,
  keybindings,
  sendShortcut = "enter",
  isDraftThread = false,
  hasMultilinePrompt = false,
  preserveComposerFocusOnPointerDown = false,
  onSubmitMessage,
  onResume,
  onInterrupt,
  stopRef,
  runId = null,
  ...facts
}: ComposerPrimaryActionsProps) {
  const gt = useGT();
  const m = useMessages();
  const { canOperateThread, canInterrupt, isRunning, followUpBehavior, canSteer } = facts;
  const pointerFocusProps = preserveComposerFocusOnPointerDown
    ? { onPointerDown: preventPointerFocus }
    : undefined;
  const stop = useComposerStop({ runId, canInterrupt, canOperateThread, onInterrupt, stopRef });
  const isMac = isMacPlatform(navigator.platform);
  const key = isMac ? "metaKey" : "ctrlKey";
  const keyboard = useShortcutModifierState()[key];
  const [pointer, setPointer] = useState<boolean | null>(null);

  // Paste clears shortcut hints for dictation. Over Send, preview what a click would do.
  const syncPointer: PointerEventHandler<HTMLButtonElement> = (event) => {
    const override = event[key] === keyboard ? null : event[key];
    if (override !== pointer) setPointer(override);
  };

  // Send can be replaced by Stop without a pointerleave or a change to the keyboard snapshot.
  const watchModifier = useStableCallback((button: HTMLButtonElement | null) => {
    const view = button?.ownerDocument.defaultView;
    if (!view) return;
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    const clear = () => setPointer(null);
    const onKey = (event: KeyboardEvent) => {
      setPointer((current) => (event[key] === current ? current : null));
    };
    view.addEventListener("keydown", onKey, capture);
    view.addEventListener("keyup", onKey, capture);
    view.addEventListener("paste", clear, capture);
    view.addEventListener("blur", clear, { signal: controller.signal });
    return () => {
      controller.abort();
      clear();
    };
  });

  const isSoftwareKeyboardOpen = useSoftwareKeyboardOpen();
  const action = resolveComposerPrimaryAction({
    ...facts,
    stopPhase: stop.phase,
    alternateModifier: pointer ?? keyboard,
  });
  const disabled = action.busy || action.blocked !== null;
  const stopping = action.stop === "stopping";

  const renderStopGenerationButton = (insidePendingAction: boolean) => (
    <ComposerStopButton
      key="interrupt"
      keybindings={keybindings}
      canOperateThread={canOperateThread}
      stopping={stopping}
      insidePendingAction={insidePendingAction}
      preserveComposerFocusOnPointerDown={preserveComposerFocusOnPointerDown}
      onStop={stop.clickStop}
    />
  );

  if (action.kind === "answer") {
    return (
      <div className={cn("flex items-center justify-end", compact ? "gap-1.5" : "gap-2")}>
        {action.stop === "none" ? null : renderStopGenerationButton(true)}
        <button
          type="submit"
          className={cn(messageActionPillClassName, "h-8 sm:h-7", compact ? "px-3" : "px-4")}
          {...pointerFocusProps}
          onClick={(event) => {
            if (action.guarded) event.preventDefault();
          }}
          disabled={disabled}
        >
          {formatPendingPrimaryActionLabel(
            {
              compact,
              isLastQuestion: action.isLastQuestion,
              isResponding: action.busy,
              questionIndex: action.questionIndex,
            },
            m,
          )}
        </button>
      </div>
    );
  }

  const shortcuts = composerSendShortcutLabels({
    keybindings,
    platform: navigator.platform,
    isDraftThread,
    isRunning,
    sendShortcut,
    hasMultilinePrompt,
    isSoftwareKeyboardOpen,
  });
  const alternateShortcut =
    !compact && !isSoftwareKeyboardOpen && isRunning && canSteer ? shortcuts.alternate : undefined;
  const alternateCue = alternateShortcut ? (
    <ComposerShortcutCue
      label={m(FOLLOW_UP_ACTION_LABELS[alternateComposerDispatchAction(followUpBehavior)])}
      shortcut={alternateShortcut}
      visible={!disabled && (action.kind === "queue" || action.kind === "steer")}
    />
  ) : null;

  if (action.kind === "stop") {
    return (
      <>
        {alternateCue}
        {renderStopGenerationButton(false)}
      </>
    );
  }

  const showResume = action.kind === "resume";
  const { label: submitLabel, icon: submitIcon } = SUBMIT_ACTIONS[action.kind];
  const submitStatus =
    action.held && action.blocked?.reason !== "environment-disconnected"
      ? gt`Sending when ready`
      : (blockedStatusLabel(action.blocked, m) ??
        (action.preparingWorktree
          ? gt`Preparing worktree`
          : action.busy
            ? action.kind === "update-queued"
              ? gt`Updating queued message`
              : gt`Submitting message`
            : null));

  const sendButton = (
    <ComposerSendButton
      type={showResume ? "button" : "submit"}
      {...pointerFocusProps}
      ref={pointer === null ? undefined : watchModifier}
      onPointerEnter={syncPointer}
      onPointerMove={syncPointer}
      onPointerDownCapture={syncPointer}
      onPointerLeave={() => setPointer(null)}
      onClick={(event) => {
        if (action.guarded) {
          event.preventDefault();
          return;
        }
        stop.noteSendClick(event);
        if (showResume) onResume?.();
        else onSubmitMessage?.(event);
      }}
      disabled={disabled}
      aria-label={submitStatus ?? m(submitLabel)}
      aria-busy={action.busy || undefined}
    >
      {action.busy ? <Spinner size="sm" aria-hidden="true" /> : submitIcon}
    </ComposerSendButton>
  );

  return (
    <>
      {alternateCue}
      {action.stop === "none" ? null : renderStopGenerationButton(false)}
      <Tooltip key="submit">
        <TooltipTrigger render={<span className="inline-flex" />}>{sendButton}</TooltipTrigger>
        <TooltipPopup side="top">
          {submitStatus || showResume || action.kind === "update-queued" ? (
            (submitStatus ?? m(submitLabel))
          ) : (
            <SendActionsTooltip
              shortcuts={shortcuts}
              isRunning={isRunning}
              followUpBehavior={followUpBehavior}
              canSteer={canSteer}
              isDraftThread={isDraftThread}
            />
          )}
        </TooltipPopup>
      </Tooltip>
    </>
  );
});
