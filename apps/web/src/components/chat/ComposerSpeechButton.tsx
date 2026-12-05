import type { VoiceInputState } from "@supaterm/client-runtime/voice-input";
import { speechModelDownloadPercent } from "@supaterm/shared/speech";
import { msg, T, useGT, useMessages } from "gt-react";
import { CircleAlertIcon, MicIcon, SquareIcon, XIcon } from "@supaterm/icons";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

import { isElectron } from "~/env";
import { m, type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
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

/** One short status line per phase; also mirrored into the preview annotation editor. */
export function resolveSpeechPresentation(
  state: VoiceInputState,
  progress: DownloadProgress,
  resolve: MessageResolver = m,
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

/** Bars follow the microphone level outside React, so recording never re-renders the editor. */
function VoiceLevelMeter(props: { readonly activity: SpeechActivity }) {
  const meter = useRef<HTMLSpanElement>(null);
  const { subscribe, read } = props.activity;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- draws microphone levels straight into the bars instead of re-rendering on every sample
  useEffect(() => {
    const element = meter.current;
    if (!element) return;
    const bars = Array.from(element.children) as HTMLElement[];
    const levels = Array<number>(bars.length).fill(0);
    return subscribe(() => {
      levels.copyWithin(0, 1);
      levels[levels.length - 1] = read().level;
      bars.forEach((bar, index) => {
        bar.style.scale = `1 ${Math.max(0.15, levels[index] ?? 0)}`;
      });
    });
  }, [subscribe, read]);
  return (
    <span ref={meter} aria-hidden className="pointer-events-none flex h-4 items-center gap-0.5">
      {VOICE_BAR_INDEXES.map((index) => (
        <span
          key={index}
          className="h-full w-0.5 origin-center scale-y-[0.15] rounded-full bg-foreground/70 transition-transform duration-100 ease-out motion-reduce:transition-none"
        />
      ))}
    </span>
  );
}

function VoicePillButton(props: {
  readonly label: string;
  readonly shortcut: string | null | undefined;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            disabled={props.disabled}
            className="relative flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none transition-[background-color,scale] duration-150 ease-out before:absolute before:-inset-2 hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-[0.96] disabled:pointer-events-none disabled:opacity-64 motion-reduce:transition-none"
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
  /** Where the recording is transcribed, named in the tooltip. */
  destinationLabel?: string | null | undefined;
  unavailable?: VoiceInputUnavailable | null | undefined;
  shortcutLabel?: string | null;
  disabled?: boolean;
  /** Compact matches the `xs` buttons beside text-field editors. */
  size?: "default" | "compact";
  onStart(): void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  if (props.state.phase !== "idle" && props.state.phase !== "error") return null;
  const unavailable = props.unavailable ?? null;
  const label = unavailable ? gt`Voice input unavailable` : gt`Voice input`;
  const detail = unavailable
    ? unavailable.reason
    : props.destinationLabel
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
            aria-label={label}
            disabled={props.disabled || (unavailable !== null && !unavailable.opensSettings)}
            onPointerDown={keepFocus}
            onClick={() => {
              if (props.disabled) return;
              if (unavailable) {
                void navigate({ to: "/settings/voice" });
                return;
              }
              props.onStart();
            }}
          />
        }
      >
        <MicIcon />
      </TooltipTrigger>
      <TooltipPopup shortcut={unavailable ? null : props.shortcutLabel}>
        {label}
        {detail ? <span className="block text-muted-foreground">{detail}</span> : null}
      </TooltipPopup>
    </Tooltip>
  );
}

function VoicePill(props: {
  readonly state: VoiceInputState;
  readonly progress: DownloadProgress;
  readonly activity: SpeechActivity;
  readonly recordingStartedAt: number | null | undefined;
  readonly compact: boolean;
  readonly stopLabel: string;
  readonly stopShortcutLabel: string | null | undefined;
  readonly onStop: () => void;
  readonly onCancel: () => void;
  readonly onSkipPostProcessing: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { phase } = props.state;
  const capturing = (phase === "preparing" && props.progress === null) || phase === "recording";
  const presentation = resolveSpeechPresentation(props.state, props.progress, m);
  return (
    <div
      role="group"
      aria-label={gt`Voice input`}
      className={cn(
        "flex shrink-0 items-center gap-2 rounded-full bg-foreground/6 text-foreground",
        props.compact ? "h-7 text-xs" : "h-8 text-sm",
        phase === "sending" ? "ps-3" : props.compact ? "ps-0.5" : "ps-1",
        capturing || phase === "post-processing" ? (props.compact ? "pe-0.5" : "pe-1") : "pe-3",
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
      {capturing ? (
        <>
          <VoiceElapsed startedAt={props.recordingStartedAt ?? null} />
          <VoiceLevelMeter activity={props.activity} />
          <VoicePillButton
            label={props.stopLabel}
            shortcut={props.stopShortcutLabel}
            disabled={phase !== "recording"}
            onClick={props.onStop}
          >
            <SquareIcon weight="fill" aria-hidden className="size-3" />
          </VoicePillButton>
        </>
      ) : (
        <>
          <span aria-live="polite" className="flex items-center gap-2 text-muted-foreground">
            {phase === "sending" || props.progress !== null ? <Spinner size="sm" /> : null}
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

/** A recording in a text field, the global indicator, or the model test. */
export function ComposerSpeechRecordingPill(props: {
  state: VoiceInputState;
  progress: DownloadProgress;
  activity: SpeechActivity;
  finishShortcutLabel?: string | null;
  cancelShortcutLabel?: string | null;
  recordingStartedAt?: number | null | undefined;
  /** Compact matches the `xs` buttons beside text-field editors. */
  size?: "default" | "compact";
  onStart(): void;
  disabled?: boolean;
  onStop(): void;
  onCancel(): void;
  onSkipPostProcessing(): void;
}) {
  const gt = useGT();
  const { phase } = props.state;
  if (phase === "idle") return null;
  if (phase === "error") {
    return (
      <VoiceInputErrorPill
        size={props.size}
        error={props.state.error}
        errorAction={props.state.errorAction}
        errorCode={props.state.errorCode}
        disabled={props.disabled ?? false}
        cancelShortcutLabel={props.cancelShortcutLabel ?? null}
        onRetry={props.onStart}
        onDismiss={props.onCancel}
      />
    );
  }
  return (
    <VoicePill
      state={props.state}
      progress={props.progress}
      activity={props.activity}
      recordingStartedAt={props.recordingStartedAt}
      compact={props.size === "compact"}
      stopLabel={gt`Stop and insert`}
      stopShortcutLabel={props.finishShortcutLabel}
      onStop={props.onStop}
      onCancel={props.onCancel}
      onSkipPostProcessing={props.onSkipPostProcessing}
    />
  );
}

/** The chat composer's recording: its Send either queues a voice message or transcribes and sends. */
export function ComposerVoiceSession(props: {
  state: VoiceInputState;
  activity: SpeechActivity;
  recordingStartedAt: number | null;
  shortcutLabel: string | null;
  /** Send queues the recording as a voice message instead of transcribing it into the draft. */
  sendsVoiceMessage: boolean;
  onStop(): void;
  onCancel(): void;
  onSend(): void;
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
        progress={null}
        activity={props.activity}
        recordingStartedAt={props.recordingStartedAt}
        compact={false}
        stopLabel={gt`Stop and review`}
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
  actions: { readonly onRetry: () => void; readonly onDismiss: () => void },
  resolve: MessageResolver = m,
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
