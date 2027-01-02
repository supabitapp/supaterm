import { useAtomValue } from "@effect/atom-react";
import { voiceLevelDisplay } from "@supaterm/client-runtime/voice-input";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import { XIcon } from "@supaterm/icons";
import { useGT } from "gt-react";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import {
  ComposerSpeechButton,
  MicrophoneName,
  VoiceLevelMeter,
} from "~/components/chat/ComposerSpeechButton";
import { VoiceInputSetup } from "~/components/chat/VoiceInputSetup";
import { cn } from "~/lib/utils";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useDictationShortcut } from "./useDictationShortcut";
import {
  useEnvironmentSpeechInput,
  type VoiceInputPersistentDraft,
} from "./useEnvironmentSpeechInput";

/** Binds dictation to a plain textarea draft; the shortcut targets it only while it has focus. */
export function useTextFieldSpeech(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId | null | undefined;
  readonly ownerKey: string;
  readonly label?: string | null | undefined;
  readonly persistentDraft?: VoiceInputPersistentDraft | undefined;
  readonly text: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onTextChange: (text: string) => void;
  readonly disabled?: boolean | undefined;
  /** `disabled` may only mean the connection is down, which must not end a recording. */
  readonly disconnected?: boolean | undefined;
}) {
  const latest = useRef(input);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes committed field callbacks to the asynchronous recording controller
  useEffect(() => {
    latest.current = input;
  });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const speech = useEnvironmentSpeechInput({
    environmentId: input.environmentId,
    projectId: input.projectId,
    ownerKey: input.ownerKey,
    label: input.label,
    persistentDraft: input.persistentDraft,
    disabled: input.disabled,
    disconnected: input.disconnected,
    canNavigateToSettings: false,
    partialText: false,
    readDraft: () => {
      const field = latest.current.textareaRef.current;
      const cursor = field?.selectionStart ?? latest.current.text.length;
      return {
        text: field?.value ?? latest.current.text,
        selection: { start: cursor, end: field?.selectionEnd ?? cursor },
      };
    },
    commitDraft: (text, selection) => {
      const { ownerKey, textareaRef, onTextChange } = latest.current;
      onTextChange(text);
      textareaRef.current?.ownerDocument.defaultView?.requestAnimationFrame(() => {
        const field = textareaRef.current;
        if (!field?.isConnected || latest.current.ownerKey !== ownerKey) return;
        field.focus({ preventScroll: true });
        field.setSelectionRange(selection.start, selection.end);
      });
    },
  });
  const shortcutLabel = useDictationShortcut({
    keybindings,
    speech,
    disabled: input.disabled ?? false,
    terminalOpen: false,
    targetRef: input.textareaRef,
  });
  return { ...speech, hasText: input.text.length > 0, shortcutLabel };
}

export type TextFieldSpeech = ReturnType<typeof useTextFieldSpeech>;

export function TextFieldSpeechControls({
  speech,
  disabled = false,
}: {
  speech: TextFieldSpeech;
  disabled?: boolean;
}) {
  const gt = useGT();
  const { phase, error } = speech.state;
  const cancelLabel =
    phase === "recording"
      ? gt({ context: "verb, discards the voice recording" })`Discard`
      : gt({ context: "verb, stops voice input" })`Cancel`;
  return (
    <>
      {speech.available || speech.unavailable || phase !== "idle" ? (
        <span className="flex min-w-0 items-center gap-1.5">
          {phase === "post-processing" ? (
            <Button
              size="xs"
              variant="ghost"
              onPointerDown={(event) => event.preventDefault()}
              onClick={speech.skipPostProcessing}
            >
              {gt({ context: "verb, skips cleaning up the transcript" })`Skip`}
            </Button>
          ) : null}
          {speech.blocksSubmission ? (
            <SharedTooltipTrigger
              label={cancelLabel}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={cancelLabel}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={speech.cancel}
                />
              }
            >
              <XIcon />
            </SharedTooltipTrigger>
          ) : null}
          <ComposerSpeechButton
            state={speech.state}
            size="compact"
            destinationLabel={speech.transcriptionEnvironmentLabel}
            unavailable={speech.unavailable}
            shortcutLabel={speech.shortcutLabel}
            disabled={disabled}
            onStart={() => void speech.start()}
            onPrewarm={speech.prewarm}
            onStop={() => void speech.stop()}
          />
          {error ? (
            <span role="status" className="truncate text-destructive text-xs">
              {error}
            </span>
          ) : null}
        </span>
      ) : null}
      <VoiceInputSetup
        environmentId={speech.transcriptionEnvironmentId}
        open={speech.setup.open}
        step={speech.setup.step}
        status={speech.status}
        model={speech.setup.model}
        language={speech.setup.language}
        downloading={speech.setup.downloading}
        error={speech.setup.error}
        onOpenChange={speech.setup.setOpen}
        onRetryCatalog={speech.setup.retryCatalog}
        onDownload={() => void speech.setup.download()}
        onCancelDownload={() => void speech.setup.cancelDownload()}
        onStartRecording={() => void speech.setup.startRecording()}
      />
    </>
  );
}

export function TextFieldDictationCover({
  speech,
  inset = "field",
  children,
}: {
  speech: TextFieldSpeech | undefined;
  inset?: "field" | "flush";
  children: ReactNode;
}) {
  const phase = speech?.state.phase;
  const display = speech ? voiceLevelDisplay(speech.state.phase, speech.hasText) : null;
  const covers = display === "inline";
  const levelFloats = inset === "field" && display === "floating";
  return (
    <div
      className={cn(
        "relative",
        covers &&
          "[&_textarea]:text-transparent [&_textarea]:caret-transparent [&_textarea]:placeholder:text-transparent",
      )}
    >
      {children}
      {speech && covers ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 flex items-center justify-center gap-2",
            inset === "field" ? "px-3" : "px-1",
          )}
        >
          <VoiceLevelMeter size="row" activity={speech.activity} live={phase === "recording"} />
          <MicrophoneName name={speech.microphone} />
        </div>
      ) : null}
      {speech && levelFloats ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-full z-20 mb-1 flex justify-center">
          <div className="flex max-w-full items-center gap-2 rounded-full bg-popover px-3 py-1.5 shadow-lg ring-1 ring-border">
            <VoiceLevelMeter activity={speech.activity} live={phase === "recording"} />
            <MicrophoneName name={speech.microphone} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Render-prop form for editors that only sometimes have an environment to dictate on. */
export function SpeechTextField({
  children,
  ...input
}: Parameters<typeof useTextFieldSpeech>[0] & {
  children: (speech: TextFieldSpeech) => ReactNode;
}) {
  return children(useTextFieldSpeech(input));
}
