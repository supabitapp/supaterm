import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "@supaterm/client-runtime/state/pending-user-input";
import { seedUserInputDraftAnswers } from "@supaterm/client-runtime/state/thread-requests";
import { useGT } from "gt-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import type { PendingUserInput } from "~/session-logic";
import { markdownProseDirection, textDirection } from "~/textDirection";
import ChatMarkdown from "../ChatMarkdown";
import { ComposerBanner } from "../chat/ComposerBanner";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Textarea } from "../ui/textarea";

type Question = PendingUserInput["questions"][number];
type Submission = "idle" | "busy" | { readonly error: string };

const OPTION_ROW =
  "flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-foreground/70 hover:bg-muted/40 has-checked:text-foreground has-disabled:cursor-default has-disabled:opacity-64 pointer-coarse:min-h-11 pointer-coarse:py-3";

const optionValue = (option: Question["options"][number]) => option.value ?? option.label;

// Enter answers from a multi-line answer, as it sends from the composer, and from a radio, where
// the primitive cancels Enter. A one-line answer and a checkbox submit their form on their own.
function submitsOnEnter(event: KeyboardEvent<HTMLFormElement>): boolean {
  if (event.key !== "Enter" || event.shiftKey || event.altKey || event.nativeEvent.isComposing) {
    return false;
  }
  const { target } = event;
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.getAttribute("role") === "radio")
  );
}

/**
 * The questions the agent waits on, for a guest whose link lets it answer them. It stays until
 * the stream reports the request resolved, so an answer that did not go through is never hidden.
 */
export function GuestQuestionCard({
  request,
  onHold,
  onSubmit,
}: {
  readonly request: PendingUserInput;
  /** Keeps the question from lapsing; resolves to whether it now waits. */
  readonly onHold: () => Promise<boolean>;
  /** Resolves to null once the answers are accepted, or to a message the guest can read. */
  readonly onSubmit: (answers: Record<string, PendingUserInputAnswer>) => Promise<string | null>;
}) {
  const gt = useGT();
  const [edits, setEdits] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [submission, setSubmission] = useState<Submission>("idle");
  const holdRequested = useRef(false);
  const drafts = seedUserInputDraftAnswers(request.questions, edits);
  const answers = buildPendingUserInputAnswers(request.questions, drafts);
  const busy = submission === "busy";

  const hold = () => {
    if (holdRequested.current || request.autoDismissAt == null) return;
    holdRequested.current = true;
    void onHold().then((held) => {
      if (!held) holdRequested.current = false;
    });
  };
  const submit = async () => {
    if (answers === null || busy) return;
    setSubmission("busy");
    const failure = await onSubmit(answers);
    if (failure !== null) setSubmission({ error: failure });
  };

  return (
    <ComposerBanner.Root placement="floating" density="spacious" className="mb-2">
      <form
        aria-label={gt`Questions from the agent`}
        className="flex min-w-0 flex-col gap-3"
        onFocusCapture={hold}
        onPointerDownCapture={hold}
        onKeyDownCapture={hold}
        onKeyDown={(event) => {
          if (!submitsOnEnter(event)) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.requestSubmit();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <ComposerBanner.Scroll>
          <div className="flex min-w-0 flex-col gap-4">
            {request.questions.map((question) => (
              <GuestQuestion
                key={question.id}
                question={question}
                draft={drafts[question.id]}
                disabled={busy}
                onChange={(draft) => setEdits((current) => ({ ...current, [question.id]: draft }))}
              />
            ))}
          </div>
        </ComposerBanner.Scroll>
        <div className="flex min-w-0 items-center justify-end gap-3">
          {typeof submission === "string" ? null : (
            <p role="alert" className="min-w-0 flex-1 text-destructive wrap-anywhere">
              {submission.error}
            </p>
          )}
          <Button type="submit" size="sm" disabled={answers === null || busy}>
            {busy
              ? gt`Submitting...`
              : request.questions.length > 1
                ? gt`Submit answers`
                : gt`Submit answer`}
          </Button>
        </div>
      </form>
    </ComposerBanner.Root>
  );
}

function GuestQuestion({
  question,
  draft,
  disabled,
  onChange,
}: {
  readonly question: Question;
  readonly draft: PendingUserInputDraftAnswer | undefined;
  readonly disabled: boolean;
  readonly onChange: (draft: PendingUserInputDraftAnswer) => void;
}) {
  const gt = useGT();
  const questionTextId = useId();
  const selected = question.options
    .map(optionValue)
    .filter((value) => isPendingUserInputOptionSelected(question, draft, value));
  const toggle = (value: string) =>
    onChange(togglePendingUserInputOptionSelection(question, draft, value));
  const customAnswer = draft?.customAnswer ?? "";
  const setCustomAnswer = (value: string) =>
    onChange(setPendingUserInputCustomAnswer(question, draft, value));
  const rows = question.options.map((option) => {
    const value = optionValue(option);
    return (
      <div key={value}>
        <label className={OPTION_ROW}>
          <span className="flex h-5 shrink-0 items-center">
            {question.multiSelect ? (
              <Checkbox
                variant="contrast"
                checked={selected.includes(value)}
                disabled={disabled}
                onCheckedChange={() => toggle(value)}
              />
            ) : (
              <Radio value={value} disabled={disabled} />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm/5" dir={textDirection(option.label)}>
              {option.label}
            </span>
            {option.description === option.label ? null : (
              <span className="text-secondary-label" dir={textDirection(option.description)}>
                {option.description}
              </span>
            )}
          </span>
        </label>
        {option.preview ? (
          <ChatMarkdown
            text={option.preview}
            cwd={undefined}
            lineBreaks
            className="ps-9 pe-2 pb-1.5 text-xs text-foreground/70"
          />
        ) : null}
      </div>
    );
  });

  return (
    <div className="flex min-w-0 flex-col gap-1.5" dir={markdownProseDirection(question.question)}>
      <div className="flex min-w-0 flex-col gap-0.5 px-2">
        <p
          className="font-medium text-muted-foreground wrap-anywhere"
          dir={textDirection(question.header)}
        >
          {question.header}
        </p>
        <div id={questionTextId}>
          <ChatMarkdown
            text={question.question}
            cwd={undefined}
            lineBreaks
            className="font-medium text-foreground"
          />
        </div>
      </div>
      {rows.length === 0 ? null : question.multiSelect ? (
        <div role="group" aria-labelledby={questionTextId}>
          {rows}
        </div>
      ) : (
        <RadioGroup
          aria-labelledby={questionTextId}
          value={selected[0] ?? null}
          onValueChange={(value: string | null) => {
            if (value !== null) toggle(value);
          }}
        >
          <div>{rows}</div>
        </RadioGroup>
      )}
      {question.allowCustomAnswer === false ? null : rows.length === 0 ? (
        <Textarea
          size="sm"
          aria-label={gt`Type your answer`}
          placeholder={gt`Type your answer`}
          dir="auto"
          disabled={disabled}
          value={customAnswer}
          onChange={(event) => setCustomAnswer(event.target.value)}
        />
      ) : (
        <label className="flex items-center pointer-coarse:min-h-11">
          <Input
            aria-label={gt`Type your own answer, or leave this blank to use the selected option`}
            placeholder={gt`Type your own answer`}
            dir="auto"
            disabled={disabled}
            value={customAnswer}
            onChange={(event) => setCustomAnswer(event.target.value)}
          />
        </label>
      )}
    </div>
  );
}
