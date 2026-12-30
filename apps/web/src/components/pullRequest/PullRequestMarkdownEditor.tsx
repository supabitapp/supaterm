import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AuthSourceControlWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";

import { cn } from "~/lib/utils";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";

import {
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import { isCommentCancelShortcut, isCommentSubmitShortcut } from "../diffs/commentSubmitShortcut";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import {
  PullRequestMarkdownTextarea,
  type PullRequestCompletionScope,
} from "./PullRequestMarkdownTextarea";
import { isImeComposing } from "~/lib/imeComposition";
import { T, useGT } from "gt-react";

export function PullRequestMarkdownEditor({
  value,
  cwd,
  environmentId,
  completionScope,
  threadRef = null,
  placeholder,
  label,
  saving,
  allowEmpty = false,
  className,
  onSave,
  onCancel,
  onDraftChange,
}: {
  readonly value: string;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly completionScope: PullRequestCompletionScope | null;
  readonly threadRef?: ScopedThreadRef | null;
  readonly placeholder?: string | undefined;
  readonly label: string;
  readonly saving: boolean;
  readonly allowEmpty?: boolean;
  readonly className?: string | undefined;
  readonly onSave: (next: string) => void;
  readonly onCancel: () => void;
  readonly onDraftChange?: (next: string) => void;
}) {
  const gt = useGT();
  const canWriteSourceControl = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const [draft, setDraft] = useState(value);
  const [preview, setPreview] = useState(false);
  const [seed, setSeed] = useState(value);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Several of these editors can be open at once in one checkout, and none outlives its mount.
  const editorId = useId();
  const speech = useTextFieldSpeech({
    environmentId,
    ownerKey: JSON.stringify(["pr-markdown", environmentId, editorId]),
    text: draft,
    textareaRef,
    onTextChange: (next) => {
      setDraft(next);
      onDraftChange?.(next);
    },
    disabled: saving || preview,
  });
  if (seed !== value) {
    setSeed(value);
    // Each issue or comment mounts its own editor, so a new value is a refresh: keep typed text.
    if (draft === seed) setDraft(value);
  }
  const empty = draft.trim().length === 0;
  const saveDisabled =
    !canWriteSourceControl ||
    saving ||
    speech.preparing ||
    (empty && !allowEmpty && !speech.blocksSubmission);
  const save = () => {
    if (saveDisabled || !readEnvironmentScope(environmentId, AuthSourceControlWriteScope)) return;
    if (preview) onSave(draft);
    else speech.submitAfterDictation(onSave);
  };

  return (
    <div
      className={cn("space-y-2", className)}
      onKeyDown={(event) => {
        if (isImeComposing(event)) return;
        if (isCommentSubmitShortcut(event)) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) save();
          return;
        }
        if (event.key !== "Escape" || saving) return;
        event.preventDefault();
        event.stopPropagation();
        if (isCommentCancelShortcut(event)) onCancel();
      }}
    >
      <ToggleGroup
        aria-label={gt`Markdown editor mode`}
        variant="segmented"
        value={[preview ? "preview" : "write"]}
        disabled={saving}
        onValueChange={(next) => {
          const mode = next[0];
          if (mode === "preview") setPreview(true);
          if (mode === "write") {
            flushSync(() => setPreview(false));
            textareaRef.current?.focus();
          }
        }}
      >
        <Toggle value="write">
          <T context="verb, markdown editor mode">Write</T>
        </Toggle>
        <Toggle value="preview">
          <T context="markdown editor mode">Preview</T>
        </Toggle>
      </ToggleGroup>
      {preview ? (
        <div className="rounded-lg border border-border/60 px-3 py-2">
          {empty ? (
            <p className="text-xs text-muted-foreground">
              <T>Nothing to preview.</T>
            </p>
          ) : (
            <PullRequestMarkdown
              text={draft}
              cwd={cwd}
              environmentId={environmentId}
              threadRef={threadRef}
            />
          )}
        </div>
      ) : null}
      <div hidden={preview}>
        <TextFieldDictationCover speech={speech}>
          <PullRequestMarkdownTextarea
            ref={textareaRef}
            autoFocus
            disabled={saving}
            readOnly={speech.freezesEditor}
            completionScope={completionScope}
            value={draft}
            rows={6}
            placeholder={placeholder}
            aria-label={label}
            onValueChange={(next) => {
              setDraft(next);
              onDraftChange?.(next);
            }}
          />
        </TextFieldDictationCover>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {preview ? null : <TextFieldSpeechControls speech={speech} disabled={saving} />}
        <Button size="xs" variant="ghost" disabled={saving} onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button size="xs" variant="outline" disabled={saveDisabled} onClick={save}>
          {saving ? gt`Saving...` : gt`Save`}
        </Button>
      </div>
    </div>
  );
}
