import type { VoiceInputState } from "@supaterm/client-runtime/voice-input";
import { speechModelDownloadPercent } from "@supaterm/shared/speech";
import { msg, T, useGT, useMessages, mSource } from "gt-react";
import {
  ArrowUpIcon,
  CircleAlertIcon,
  MicIcon,
  SquareIcon,
  SquarePenIcon,
  XIcon,
} from "@supaterm/icons";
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
import { formatVoiceDuration } from "~/speech/formatVoiceDuration";
import type { SpeechActivity } from "~/speech/useEnvironmentSpeechInput";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { VoiceInputErrorPill } from "./VoiceInputErrorPill";

type DownloadProgress = { downloaded: number; total: number } | null;

type VoiceInputUnavailable = {
  readonly reason: string;
  readonly opensSettings: boolean;
};

const keepFocus = (event: PointerEvent) => event.preventDefault();

const VOICE_LEVEL_HISTORY = 16;
const VOICE_BAR_INDEXES = Array.from({ length: VOICE_LEVEL_HISTORY }, (_, index) => index);
const RECORDING_BAR_INDEXES = Array.from({ length: 40 }, (_, index) => index);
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
    <span className="tabular-nums">{formatVoiceDuration(startedAt === null ? 0 : elapsedMs)}</span>
  );
}

export function VoiceLevelMeter(props: {
  readonly activity: SpeechActivity;
  readonly size?: "row" | "compact" | "recording";
  readonly live?: boolean;
}) {
  const meter = useRef<HTMLSpanElement>(null);
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const capsule = props.size === undefined;
  const recording = props.size === "recording";
  const indexes = recording ? RECORDING_BAR_INDEXES : VOICE_BAR_INDEXES;
  const { subscribeActivity, getActivity } = props.activity;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- draws microphone levels straight into the bars instead of re-rendering on every sample
  useEffect(() => {
    if (props.live === false) return;
    const element = meter.current;
    if (!element) return;
    const bars = Array.from(element.children) as HTMLElement[];
    const levels = Array<number>(indexes.length).fill(0);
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
  }, [subscribeActivity, getActivity, props.live, reducedMotion, capsule, indexes]);
  return (
    <span
      ref={meter}
      aria-hidden
      className={cn(
        "pointer-events-none flex items-center gap-0.5",
        recording
          ? "h-7 min-w-0 flex-1 justify-between gap-0 overflow-hidden sm:h-6"
          : props.size === "row"
            ? "h-8 w-full justify-center"
            : props.size === "compact"
              ? "h-5 min-w-6 flex-1 justify-center overflow-hidden"
              : "h-4",
        props.live === false && "opacity-50",
      )}
    >
      {indexes.map((index) => (
        <span
          key={index}
          className={cn(
            "h-full w-0.5 origin-center scale-y-[0.15] rounded-full bg-foreground/70 transition-transform duration-100 ease-out motion-reduce:transition-none",
            recording && "shrink-0 bg-current",
          )}
        />
      ))}
    </span>
  );
}

function VoicePillButton(props: {
  readonly label: string;
  readonly shortcut: string | null | undefined;
  readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  readonly variant?: "primary" | "secondary" | undefined;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            className={cn(
              "relative flex cursor-pointer items-center justify-center rounded-full outline-none transition-[background-color,scale] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.96] motion-reduce:transition-none",
              props.variant
                ? "h-12 min-w-0 sm:h-9"
                : "size-6 shrink-0 before:absolute before:-inset-2",
              props.variant === "primary"
                ? "bg-foreground text-background hover:bg-foreground/90"
                : "hover:bg-foreground/10",
              props.variant === "secondary" && "bg-foreground/6 ring-1 ring-border ring-inset",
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
  const prewarm = idle && !unavailable && !props.disabled ? props.onPrewarm : undefined;
  const label = unavailable
    ? gt`Voice input unavailable`
    : recording
      ? gt`Stop and insert`
      : busy
        ? resolveSpeechPresentation(props.state, null, m).status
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
  readonly send?: {
    readonly label: string;
    readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  };
  readonly stopLabel: string;
  readonly stopShortcutLabel: string | null | undefined;
  readonly onStop: () => void;
  readonly onCancel: () => void;
  readonly onSkipPostProcessing: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { phase } = props.state;
  const capturing = phase === "preparing" || phase === "recording";
  const send = phase === "recording" ? props.send : undefined;
  const presentation = resolveSpeechPresentation(props.state, null, m);
  return (
    <div
      role="group"
      aria-label={gt`Voice input`}
      className={
        send
          ? "grid w-full min-w-0 grid-cols-3 gap-4 sm:gap-2"
          : cn(
              "flex shrink-0 items-center gap-2 rounded-full bg-foreground/6 text-foreground",
              "h-8 text-sm",
              phase === "sending" ? "ps-3" : "ps-1",
              phase === "recording" || phase === "post-processing" ? "pe-1" : "pe-3",
            )
      }
    >
      {phase === "sending" ? null : (
        <VoicePillButton
          label={
            phase === "recording"
              ? gt({ context: "verb, discards the voice recording" })`Discard`
              : gt({ context: "verb, stops voice input" })`Cancel`
          }
          shortcut={capturing ? "Esc" : null}
          variant={send ? "secondary" : undefined}
          onClick={props.onCancel}
        >
          <XIcon
            aria-hidden
            className={send ? "size-5 sm:size-4" : "size-3.5 text-muted-foreground"}
          />
        </VoicePillButton>
      )}
      {send ? (
        <>
          <VoicePillButton
            label={props.stopLabel}
            shortcut={props.stopShortcutLabel}
            variant="secondary"
            onClick={props.onStop}
          >
            <SquarePenIcon aria-hidden className="size-5 sm:size-4" />
          </VoicePillButton>
          <VoicePillButton
            label={send.label}
            shortcut={null}
            variant="primary"
            onClick={send.onClick}
          >
            <ArrowUpIcon aria-hidden weight="bold" className="size-6 sm:size-5" />
          </VoicePillButton>
          <div className="col-span-full flex h-12 items-center gap-6 rounded-full bg-foreground/6 px-4 font-medium text-muted-foreground ring-1 ring-border ring-inset sm:h-9 sm:gap-4 sm:text-sm">
            <VoiceElapsed startedAt={props.recordingStartedAt ?? null} />
            <VoiceLevelMeter activity={props.activity} size="recording" />
          </div>
        </>
      ) : phase === "recording" ? (
        <>
          <VoiceElapsed startedAt={props.recordingStartedAt ?? null} />
          <VoiceLevelMeter activity={props.activity} />
          <VoicePillButton
            label={props.stopLabel}
            shortcut={props.stopShortcutLabel}
            onClick={props.onStop}
          >
            <SquareIcon weight="fill" aria-hidden className="size-3" />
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
      stopLabel={gt`Stop and insert`}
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
  shortcutLabel: string | null;
  /** Send queues the recording as a voice message instead of transcribing it into the draft. */
  sendsVoiceMessage: boolean;
  onStop(): void;
  onCancel(): void;
  onSend(event: MouseEvent<HTMLButtonElement>): void;
  onSkipPostProcessing(): void;
}) {
  const gt = useGT();
  return (
    <VoicePill
      state={props.state}
      activity={props.activity}
      recordingStartedAt={props.recordingStartedAt}
      stopLabel={gt`Stop and review`}
      stopShortcutLabel={props.shortcutLabel}
      onStop={props.onStop}
      onCancel={props.onCancel}
      onSkipPostProcessing={props.onSkipPostProcessing}
      send={{
        label: props.sendsVoiceMessage ? gt`Send voice message` : gt`Transcribe and send`,
        onClick: props.onSend,
      }}
    />
  );
}

export function composerVoiceBannerItem(
  state: VoiceInputState,
  actions: { readonly onRetry: () => void; readonly onDismiss: () => void },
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
        <Button size="xs" variant="ghost" onClick={actions.onRetry}>
          <T>Record again</T>
        </Button>
      ) : null,
    dismissLabel: resolve(msg("Dismiss")),
    onDismiss: actions.onDismiss,
  };
}
