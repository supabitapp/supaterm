import { CircleCheckIcon, FileCodeIcon, WorkflowIcon } from "@supaterm/icons";
import type { ReactNode } from "react";

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";

export function WorkflowsEmpty({
  title,
  description,
  actions,
}: {
  readonly title: string;
  readonly description: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center scrollbar-gutter-both overflow-auto p-3">
      <Empty>
        <EmptyHeader>
          {actions ? (
            <div aria-hidden className="mb-5 flex items-center text-muted-foreground">
              <FileCodeIcon className="size-5" />
              <span className="mx-2 w-6 border-t border-dashed border-current/40" />
              <span className="grid size-11 place-items-center rounded-xl border bg-card text-foreground shadow-xs">
                <WorkflowIcon className="size-6" />
              </span>
              <span className="mx-2 w-6 border-t border-dashed border-current/40" />
              <CircleCheckIcon className="size-5 text-success-foreground" />
            </div>
          ) : (
            <EmptyMedia variant="icon">
              <WorkflowIcon />
            </EmptyMedia>
          )}
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        {actions ? (
          <div className="flex flex-wrap items-center justify-center gap-4">{actions}</div>
        ) : null}
      </Empty>
    </div>
  );
}
