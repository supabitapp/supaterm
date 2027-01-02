import type { VoiceInputState } from "@supaterm/client-runtime/voice-input";
import { speechModelDownloadPercent } from "@supaterm/shared/speech";
import { msg, T, useGT, useMessages, mSource } from "gt-react";
import { CircleAlertIcon, MicIcon, SquareIcon, SquarePenIcon, XIcon } from "@supaterm/icons";
import { useNavigate } from "@tanstack/react-router";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";

import { isElectron } from "~/env";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { formatVoiceDuration } from "~/speech/formatVoiceDuration";
import type { SpeechActivity } from "~/speech/useEnvironmentSpeechInput";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { ComposerSendArrowIcon, ComposerSendButton } from "./ComposerPrimaryActions";
import { VoiceInputErrorPill } from "./VoiceInputErrorPill";

type DownloadProgress = { downloaded: number; total: number } | null;

type VoiceInputUnavailable = {
  readonly reason: string;
  readonly opensSettings: boolean;
};

const keepFocus = (event: PointerEvent) => event.preventDefault();

const VOICE_LEVEL_HISTORY = 16;
const VOICE_BAR_INDEXES = Array.from({ length: VOICE_LEVEL_HISTORY }, (_, index) => index);
const VOICE_BAR_TAPER = VOICE_BAR_INDEXES.map((index) => {
  const center = 1 - Math.abs((2 * index) / (VOICE_LEVEL_HISTORY - 1) - 1);
  return 0.33 + 0.67 * Math.sqrt(center);
});

/** One short status line per phase; also mirrored into the preview annotation editor. */
export function resolveSpeechPresentation(
  state: VoiceInputState,
  progress: DownloadProgress,
  resolve: MessageResolver = mSource,
): { status: string | null; active: boolean } {
  switch (state.phase) {
    case "idle":
      return { status: null, active: false };
    case "error":
      return { status: state.error ?? resolve(msg("Voice input failed")), active: false };
    case "preparing":
      return {
        status: progress
          ? resolve(
              msg`Downloading model ${{
                percent: speechModelDownloadPercent(
                  progress.downloaded,
                  Math.max(1, progress.total),
                ),
              }}%`,
            )
          : resolve(msg("Starting…")),
        active: true,
      };
    case "recording":
      return {
        status: resolve(msg({ context: "voice input status" })`Recording`),
        active: true,
      };
    case "transcribing":
      return { status: resolve(msg("Transcribing…")), active: true };
    case "post-processing":
      return { status: resolve(msg("Cleaning up…")), active: true };
    case "sending":
      return { status: resolve(msg("Saving…")), active: true };
  }
}

function VoiceElapsed(props: { readonly startedAt: number | null }) {
  const { startedAt } = props;
  const [elapsedMs, setElapsedMs] = useState(() =>
    startedAt === null ? 0 : Date.now() - startedAt,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- ticks the elapsed label on each whole second of the shared recording clock
  useEffect(() => {
    if (startedAt === null) return;
    let timer = 0;
    const tick = () => {
      const elapsed = Date.now() - startedAt;
      setElapsedMs(elapsed);
      timer = window.setTimeout(tick, 1_000 - (elapsed % 1_000));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [startedAt]);
  return (
    <span className="text-xs font-medium tabular-nums">
      {formatVoiceDuration(startedAt === null ? 0 : elapsedMs)}
    </span>
  );
}

export function VoiceLevelMeter(props: {
  readonly activity: SpeechActivity;
  readonly size?: "row" | "compact" | "recording" | undefined;
  readonly live?: boolean;
}) {
  const meter = useRef<HTMLSpanElement>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const capsule = props.size === undefined || props.size === "recording";
  const { subscribeActivity, getActivity } = props.activity;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- draws microphone levels straight into the bars instead of re-rendering on every sample
  useEffect(() => {
    if (props.live === false) return;
    const element = meter.current;
    if (!element) return;
    const bars = Array.from(element.children) as HTMLElement[];
    const levels = Array<number>(bars.length).fill(0);
    return subscribeActivity(() => {
      levels.copyWithin(0, 1);
      const current = getActivity().level;
      levels[levels.length - 1] = current;
      bars.forEach((bar, index) => {
        const level = levels[index] ?? 0;
        const taper = capsule ? VOICE_BAR_TAPER[index]! : 1;
        const scale = reducedMotion ? 0.4 : Math.max(0.15, level * taper);
        bar.style.scale = `1 ${scale}`;
        bar.style.opacity =
          capsule || reducedMotion ? String(0.28 + 0.72 * (reducedMotion ? current : level)) : "";
      });
    });
  }, [subscribeActivity, getActivity, props.live, reducedMotion, capsule]);
  return (
    <span
      ref={meter}
      aria-hidden
      className={cn(
        "pointer-events-none flex items-center gap-0.5",
        props.size === "row"
          ? "h-8 justify-center"
          : props.size === "compact"
            ? "h-5 min-w-6 flex-1 justify-center overflow-hidden"
            : props.size === "recording"
              ? "h-5 sm:gap-0.75 @max-xl/composer-surface:h-4"
              : "h-4",
        props.live === false && "opacity-50",
      )}
    >
      {VOICE_BAR_INDEXES.map((index) => (
        <span
          key={index}
          className="h-full w-0.5 origin-center scale-y-[0.15] rounded-full bg-foreground/70 transition-transform duration-100 ease-out motion-reduce:transition-none"
        />
      ))}
    </span>
  );
}

export function MicrophoneName(props: {
  readonly name: string | null;
  readonly className?: string;
}) {
  if (!props.name) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            dir={textDirection(props.name)}
            className={cn(
              "max-w-40 min-w-0 truncate text-xs text-muted-foreground",
              props.className,
            )}
          />
        }
      >
        {props.name}
      </TooltipTrigger>
      <TooltipPopup>{props.name}</TooltipPopup>
    </Tooltip>
  );
}

function VoicePillButton(props: {
  readonly label: string;
  readonly shortcut: string | null | undefined;
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly emphasized?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            className={cn(
              props.emphasized && "bg-foreground/10",
              "relative flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none transition-[background-color,scale] duration-150 ease-out before:absolute before:-inset-2 hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.96] motion-reduce:transition-none",
            )}
            onPointerDown={keepFocus}
            onClick={props.onClick}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup shortcut={props.shortcut}>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

export function ComposerSpeechButton(props: {
  state: VoiceInputState;
  destinationLabel?: string | null | undefined;
  unavailable?: VoiceInputUnavailable | null | undefined;
  shortcutLabel?: string | null;
  disabled?: boolean;
  size?: "default" | "compact";
  onStart(): void;
  onPrewarm?(): void;
  onStop?(): void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const m = useMessages();
  const { phase } = props.state;
  const idle = phase === "idle" || phase === "error";
  if (!idle && !props.onStop) return null;
  const recording = phase === "recording";
  const busy = !idle && !recording;
  const unavailable = idle ? props.unavailable : null;
  // A kept recording or transcript is retried by the next press instead of recording.
  const retries = props.state.hasRetainedRetry === true;
  const prewarm = idle && !unavailable && !props.disabled ? props.onPrewarm : undefined;
  const label = unavailable
    ? gt`Voice input unavailable`
    : recording
      ? gt`Stop and insert`
      : busy
        ? resolveSpeechPresentation(props.state, null, m).status
        : retries
          ? gt`Retry transcription`
          : gt`Voice input`;
  const detail = unavailable
    ? unavailable.reason
    : idle && props.destinationLabel
      ? gt`Transcribed with ${{ model: props.destinationLabel }}`
      : null;
  const compact = props.size === "compact";
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant={compact ? "ghost-muted" : "ghost"}
            size={compact ? "icon-xs" : "icon-sm"}
            aria-label={label ?? undefined}
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            disabled={
              idle && (props.disabled || (unavailable != null && !unavailable.opensSettings))
            }
            onPointerDown={keepFocus}
            onPointerEnter={prewarm}
            onFocus={prewarm}
            onClick={() => {
              if (recording) props.onStop?.();
              else if (unavailable) void navigate({ to: "/settings/voice" });
              else if (idle) props.onStart();
            }}
          />
        }
      >
        {recording ? (
          <SquareIcon weight="fill" aria-hidden className="size-3 text-destructive" />
        ) : busy ? (
          <Spinner aria-hidden size="sm" />
        ) : (
          <MicIcon />
        )}
      </TooltipTrigger>
      <TooltipPopup shortcut={unavailable || busy ? null : props.shortcutLabel}>
        {label}
        {detail ? <span className="block text-muted-foreground">{detail}</span> : null}
      </TooltipPopup>
    </Tooltip>
  );
}

function VoicePill(props: {
  readonly state: VoiceInputState;
  readonly activity: SpeechActivity;
  readonly recordingStartedAt: number | null | undefined;
  readonly microphone: string | null;
  readonly review?: boolean;
  readonly stopShortcutLabel: string | null | undefined;
  readonly onStop: () => void;
  readonly onCancel: () => void;
  readonly onSkipPostProcessing: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { phase } = props.state;
  const capturing = phase === "preparing" || phase === "recording";
  const presentation = resolveSpeechPresentation(props.state, null, m);
  return (
    <div
      role="group"
      aria-label={gt`Voice input`}
      className={cn(
        "flex shrink-0 items-center gap-2 rounded-full bg-foreground/6 text-foreground",
        "h-8 text-sm",
        phase === "sending" ? "ps-3" : "ps-1",
        phase === "recording" || phase === "post-processing" ? "pe-1" : "pe-3",
      )}
    >
      {phase === "sending" ? null : (
        <VoicePillButton
          label={
            phase === "recording"
              ? gt({ context: "verb, discards the voice recording" })`Discard`
              : gt({ context: "verb, stops voice input" })`Cancel`
          }
          shortcut={capturing ? "Esc" : null}
          onClick={props.onCancel}
        >
          <XIcon aria-hidden className="size-3.5 text-muted-foreground" />
        </VoicePillButton>
      )}
      {phase === "recording" ? (
        <>
          <VoiceElapsed startedAt={props.recordingStartedAt ?? null} />
          <span className="flex items-center gap-2 @max-xl/composer-surface:flex-col @max-xl/composer-surface:gap-0">
            <VoiceLevelMeter
              activity={props.activity}
              size={props.review ? "recording" : undefined}
            />
            {/* Under the meter the name takes the meter's width instead of adding its own. */}
            <MicrophoneName
              name={props.microphone}
              className="@max-xl/composer-surface:w-0 @max-xl/composer-surface:min-w-full @max-xl/composer-surface:text-center @max-xl/composer-surface:text-3xs @max-xl/composer-surface:leading-3"
            />
          </span>
          <VoicePillButton
            label={props.review ? gt`Stop and review` : gt`Stop and insert`}
            shortcut={props.stopShortcutLabel}
            emphasized
            onClick={props.onStop}
          >
            {props.review ? (
              <SquarePenIcon aria-hidden className="size-4" />
            ) : (
              <SquareIcon weight="fill" aria-hidden className="size-3" />
            )}
          </VoicePillButton>
        </>
      ) : (
        <>
          <span aria-live="polite" className="flex items-center gap-2 text-muted-foreground">
            {phase === "sending" ? <Spinner size="sm" /> : null}
            {presentation.status}
          </span>
          {phase === "post-processing" ? (
            <button
              type="button"
              className="shrink-0 cursor-pointer rounded-full px-2 text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onPointerDown={keepFocus}
              onClick={props.onSkipPostProcessing}
            >
              {gt({ context: "verb, skips cleaning up the transcript" })`Skip`}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function useQuietNoSpeech(state: VoiceInputState, onDismiss: () => void): boolean {
  const heardNothing = state.phase === "error" && state.errorCode === "no-speech";
  const dismiss = useEffectEvent(onDismiss);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a timer clears the "no speech" note
  useEffect(() => {
    if (!heardNothing) return;
    const timer = window.setTimeout(dismiss, 2_500);
    return () => window.clearTimeout(timer);
  }, [heardNothing]);
  return heardNothing;
}

export function ComposerSpeechRecordingPill(props: {
  state: VoiceInputState;
  activity: SpeechActivity;
  finishShortcutLabel?: string | null;
  recordingStartedAt: number | null;
  microphone: string | null;
  onStart(): void;
  disabled?: boolean;
  onStop(): void;
  onCancel(): void;
  onSkipPostProcessing(): void;
}) {
  const gt = useGT();
  const { phase } = props.state;
  const heardNothing = useQuietNoSpeech(props.state, props.onCancel);
  if (phase === "idle") return null;
  if (heardNothing)
    return (
      <span
        role="status"
        className="px-3 text-sm text-muted-foreground"
      >{gt`No speech heard`}</span>
    );
  if (phase === "error") {
    return (
      <VoiceInputErrorPill
        error={props.state.error}
        errorAction={props.state.errorAction}
        errorCode={props.state.errorCode}
        hasRetainedRetry={props.state.hasRetainedRetry}
        disabled={props.disabled ?? false}
        onRetry={props.onStart}
        onDismiss={props.onCancel}
      />
    );
  }
  return (
    <VoicePill
      state={props.state}
      activity={props.activity}
      recordingStartedAt={props.recordingStartedAt}
      microphone={props.microphone}
      stopShortcutLabel={props.finishShortcutLabel}
      onStop={props.onStop}
      onCancel={props.onCancel}
      onSkipPostProcessing={props.onSkipPostProcessing}
    />
  );
}

export function ComposerVoiceSession(props: {
  state: VoiceInputState;
  activity: SpeechActivity;
  recordingStartedAt: number | null;
  microphone: string | null;
  shortcutLabel: string | null;
  /** Send queues the recording as a voice message instead of transcribing it into the draft. */
  sendsVoiceMessage: boolean;
  onStop(): void;
  onCancel(): void;
  onSend(event: MouseEvent<HTMLButtonElement>): void;
  onSkipPostProcessing(): void;
}) {
  const gt = useGT();
  const { phase } = props.state;
  const capturing = phase === "preparing" || phase === "recording";
  const sendLabel = props.sendsVoiceMessage ? gt`Send voice message` : gt`Transcribe and send`;
  return (
    <>
      <VoicePill
        state={props.state}
        activity={props.activity}
        recordingStartedAt={props.recordingStartedAt}
        microphone={props.microphone}
        review
        stopShortcutLabel={props.shortcutLabel}
        onStop={props.onStop}
        onCancel={props.onCancel}
        onSkipPostProcessing={props.onSkipPostProcessing}
      />
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex" />}>
          <ComposerSendButton
            type="button"
            aria-label={sendLabel}
            disabled={phase !== "recording"}
            onPointerDown={keepFocus}
            onClick={props.onSend}
          >
            {capturing ? <ComposerSendArrowIcon /> : <Spinner size="sm" aria-hidden="true" />}
          </ComposerSendButton>
        </TooltipTrigger>
        <TooltipPopup side="top">{sendLabel}</TooltipPopup>
      </Tooltip>
    </>
  );
}

export function composerVoiceBannerItem(
  state: VoiceInputState,
  actions: {
    readonly onRetry: () => void;
    readonly onDismiss: () => void;
    readonly retryDisabled: boolean;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem | null {
  if (state.phase !== "error") return null;
  return {
    id: "voice-input",
    variant: "error",
    icon: <CircleAlertIcon />,
    title: state.error ?? resolve(msg("Voice input stopped.")),
    description:
      state.errorAction === "settings" && !isElectron
        ? resolve(msg("Allow microphone access for this site in your browser, then try again."))
        : undefined,
    actions:
      state.errorAction === "settings" && isElectron ? (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void window.desktopBridge?.openSystemSettings("microphone")}
        >
          <T>Open settings</T>
        </Button>
      ) : state.errorAction !== null ? (
        <Button
          size="xs"
          variant="ghost"
          disabled={actions.retryDisabled}
          onClick={actions.onRetry}
        >
          {state.hasRetainedRetry
            ? resolve(msg({ context: "verb, retries transcription" })`Retry`)
            : resolve(msg("Record again"))}
        </Button>
      ) : null,
    dismissLabel: resolve(msg("Dismiss")),
    onDismiss: actions.onDismiss,
  };
}
