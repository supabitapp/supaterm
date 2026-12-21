import type {
  WorkflowQuestionChoice,
  WorkflowQuestionView,
} from "@supaterm/client-runtime/workflows";
import { ArrowRightIcon } from "@supaterm/icons";
import { T, Var, useGT } from "gt-react";
import { useId, type ReactNode, type Ref } from "react";

import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { Kbd } from "../ui/kbd";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";

export function WorkflowAnswerFields({
  view,
  shortcuts = false,
  renderHint,
  reasonRef,
  reason,
  locked,
  pending,
  selected,
  onReason,
  onReasonFocus,
  onSubmit,
}: {
  readonly view: WorkflowQuestionView;
  readonly shortcuts?: boolean;
  readonly renderHint?: (choice: WorkflowQuestionChoice | null, needsReason: boolean) => ReactNode;
  readonly reasonRef: Ref<HTMLTextAreaElement>;
  readonly reason: string;
  readonly locked: boolean;
  readonly pending: string | null;
  readonly selected: string | null;
  readonly onReason: (value: string) => void;
  readonly onReasonFocus?: (focused: boolean) => void;
  readonly onSubmit: (choice: WorkflowQuestionChoice) => void;
}) {
  const gt = useGT();
  const reasonId = useId();
  const choice = view.choices.find((item) => item.value === selected) ?? null;
  const required = choice?.requireReason ?? view.choices.every((choice) => choice.requireReason);
  const needsReason = choice?.requireReason === true && !reason.trim();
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
          const isSelected = choice.value === selected;
          const isPending = choice.value === pending;
          return (
            <button
              key={choice.value}
              type="button"
              disabled={locked}
              aria-pressed={shortcuts ? isSelected : undefined}
              onClick={() => onSubmit(choice)}
              className={cn(
                "group/choice flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-start shadow-xs transition-[background-color,border-color,scale] active:scale-[0.99] motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none disabled:cursor-default disabled:opacity-60",
                isSelected
                  ? "border-primary bg-primary/8 ring-1 ring-primary"
                  : "hover:border-foreground/25 hover:bg-accent/50",
              )}
            >
              {shortcuts && index < 9 && <Kbd variant="raised">{index + 1}</Kbd>}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 wrap-anywhere">
                <span className="text-sm font-medium">{choice.value}</span>
                {choice.description === null ? null : (
                  <span className="text-xs text-muted-foreground">{choice.description}</span>
                )}
              </span>
              {isPending ? (
                <Spinner className="size-4" />
              ) : (
                <ArrowRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground group-hover/choice:text-foreground rtl:rotate-180"
                />
              )}
            </button>
          );
        })}
      </div>
      {renderHint ? (
        <div
          id={reasonId + "-hint"}
          className="mt-3 flex flex-wrap items-center gap-2 text-xs empty:hidden"
          aria-live="polite"
        >
          {renderHint(choice, needsReason)}
        </div>
      ) : needsReason ? (
        <p
          id={reasonId + "-hint"}
          role="alert"
          className="mt-2 text-xs text-destructive-foreground"
        >
          <T>
            <Var>{selected}</Var> needs a reason.
          </T>
        </p>
      ) : null}
    </>
  );
}
