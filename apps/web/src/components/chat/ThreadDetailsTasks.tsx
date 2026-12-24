import type { OrchestrationV2PlanStep } from "@supaterm/contracts/orchestrationV2";
import { CheckIcon, ChevronDownIcon, CircleDotIcon, CircleIcon } from "@supaterm/icons";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { useState } from "react";

import { textDirection } from "~/textDirection";
import { cn } from "../../lib/utils";
import { formatDuration } from "@supaterm/shared/orchestrationTimingCopy";
import { type TaskListPlan } from "../../session-logic";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_BORDERLESS_INSET_CLASS } from "./threadDetailsPanelStyles";

const STATUS_LABEL = {
  pending: msg({ context: "task step that has not started" })`Pending`,
  running: msg("Running"),
  completed: msg("Completed"),
} satisfies Record<OrchestrationV2PlanStep["status"], string | Msg>;

/** The agent's latest task list; collapsed, or in a short card, it keeps only the current step. */
export function ThreadDetailsTasks({
  plan,
  compact,
}: {
  readonly plan: TaskListPlan;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(true);
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const current =
    plan.steps.find((step) => step.status === "running") ??
    plan.steps.find((step) => step.status === "pending");
  const count = (
    <span
      className={cn(
        "text-2xs font-medium tabular-nums",
        done === plan.steps.length ? "text-success-foreground" : "text-muted-foreground",
      )}
    >
      {done}/{plan.steps.length}
    </span>
  );

  if (compact) {
    const label = current?.text ?? gt`All done`;
    return (
      <ThreadDetailsSection
        headingId="thread-details-tasks-heading"
        title={gt`Tasks`}
        showHeading={false}
        data-thread-details-compact-rows
      >
        <div
          className={cn(
            "flex h-6 min-w-0 items-center gap-2 text-xs",
            THREAD_DETAILS_PANEL_BORDERLESS_INSET_CLASS,
          )}
        >
          <span className="shrink-0 text-muted-foreground">{gt`Tasks`}</span>
          <span
            className="min-w-0 flex-1 truncate text-left text-foreground/80"
            dir={textDirection(label)}
          >
            {label}
          </span>
          {count}
        </div>
      </ThreadDetailsSection>
    );
  }

  return (
    <ThreadDetailsSection
      headingId="thread-details-tasks-heading"
      title={gt`Tasks`}
      actions={
        <Button
          variant="ghost-muted"
          size="micro"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? gt`Collapse tasks, ${{ done }} of ${{ total: plan.steps.length }} completed`
              : gt`Expand tasks, ${{ done }} of ${{ total: plan.steps.length }} completed`
          }
          onClick={() => setExpanded((value) => !value)}
        >
          {count}
          <ChevronDownIcon
            aria-hidden
            className={cn("size-3 shrink-0 transition-transform", !expanded && "-rotate-90")}
          />
        </Button>
      }
    >
      <ScrollArea
        data-thread-details-task-list
        scrollFade
        chainVerticalScroll
        observeContent
        className="h-auto max-h-48"
      >
        <ul className={cn("flex flex-col text-xs", THREAD_DETAILS_PANEL_BORDERLESS_INSET_CLASS)}>
          {!expanded && !current ? (
            <li className="py-1 text-muted-foreground/60">{gt`All done`}</li>
          ) : null}
          {(expanded ? plan.steps : current ? [current] : []).map((step) => (
            <li key={step.id} className="flex min-w-0 items-start gap-2 py-1">
              <span
                aria-hidden
                className={cn(
                  "flex h-4 shrink-0 items-center [&>svg]:size-3.5",
                  step.status === "completed"
                    ? "text-success"
                    : step.status === "running"
                      ? "text-primary"
                      : "text-muted-foreground/40",
                )}
              >
                {step.status === "completed" ? (
                  <CheckIcon />
                ) : step.status === "running" ? (
                  <CircleDotIcon />
                ) : (
                  <CircleIcon />
                )}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 text-pretty wrap-anywhere",
                  step.status === "completed"
                    ? "text-muted-foreground/60"
                    : step.status === "running"
                      ? "text-foreground/90"
                      : "text-muted-foreground",
                )}
              >
                <span className="sr-only">{m(STATUS_LABEL[step.status])}: </span>
                {step.text}
              </span>
              {step.durationMs !== undefined ? (
                <span className="shrink-0 text-3xs/4 text-muted-foreground/50 tabular-nums">
                  {formatDuration(step.durationMs, m)}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </ScrollArea>
    </ThreadDetailsSection>
  );
}
