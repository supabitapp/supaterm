import type {
  WorkflowQuestionChoice,
  WorkflowQuestionView,
} from "@supaterm/client-runtime/workflows";
import { useGT } from "gt-react";
import type { Ref } from "react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { Kbd } from "../ui/kbd";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";

export function WorkflowAnswerFields({
  view,
  reasonId,
  reasonRef,
  reason,
  locked,
  pending,
  armed,
  onReason,
  onReasonFocus,
  onSubmit,
}: {
  readonly view: WorkflowQuestionView;
  readonly reasonId: string;
  readonly reasonRef: Ref<HTMLTextAreaElement>;
  readonly reason: string;
  readonly locked: boolean;
  readonly pending: string | null;
  readonly armed: string | null;
  readonly onReason: (value: string) => void;
  readonly onReasonFocus?: (focused: boolean) => void;
  readonly onSubmit: (choice: WorkflowQuestionChoice) => void;
}) {
  const gt = useGT();
  const shortcuts = onReasonFocus !== undefined;
  const selected = view.choices.find((choice) => choice.value === armed);
  const required = selected?.requireReason ?? view.choices.every((choice) => choice.requireReason);
  const needsReason = selected?.requireReason === true && !reason.trim();
  return (
    <>
      <label htmlFor={reasonId} className="mb-2 flex items-center gap-2 text-sm font-medium">
        {required ? gt`Reason` : gt`Reason (optional)`}
        {shortcuts ? (
          <span className="hidden pointer-fine:inline">
            <Kbd>R</Kbd>
          </span>
        ) : null}
      </label>
      <Textarea
        ref={reasonRef}
        size="sm"
        rows={2}
        id={reasonId}
        aria-required={required}
        aria-invalid={needsReason}
        aria-describedby={needsReason ? reasonId + "-hint" : undefined}
        autoGrow={false}
        value={reason}
        dir={textDirection(reason) ?? "auto"}
        disabled={locked}
        aria-label={gt`Reason for ${{ title: view.title }}`}
        onFocus={() => onReasonFocus?.(true)}
        onBlur={() => onReasonFocus?.(false)}
        onChange={(event) => onReason(event.currentTarget.value)}
      />
      <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-2">
        {view.choices.map((choice, index) => {
          const isArmed = choice.value === armed;
          const isPending = choice.value === pending;
          return (
            <button
              key={choice.value}
              type="button"
              disabled={locked}
              aria-pressed={shortcuts ? isArmed : undefined}
              onClick={() => onSubmit(choice)}
              className={cn(
                "flex min-h-11 min-w-0 cursor-pointer flex-col items-start justify-center gap-1 rounded-lg border bg-card px-3 py-2.5 text-start transition-[background-color,border-color,scale] active:scale-[0.99] motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none disabled:cursor-default disabled:opacity-60",
                isArmed
                  ? "border-primary bg-primary/8 ring-1 ring-primary"
                  : "hover:border-foreground/25 hover:bg-accent/50",
              )}
            >
              <span className="flex w-full items-center gap-2 text-sm font-medium">
                {shortcuts && index < 9 && <Kbd variant="raised">{index + 1}</Kbd>}
                <span className="min-w-0 flex-1 wrap-anywhere">{choice.value}</span>
                {isPending ? <Spinner className="size-3.5" /> : null}
              </span>
              {choice.description === null ? null : (
                <span
                  className={cn(
                    "text-xs wrap-anywhere text-muted-foreground",
                    shortcuts && index < 9 && "ps-7",
                  )}
                >
                  {choice.description}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}
