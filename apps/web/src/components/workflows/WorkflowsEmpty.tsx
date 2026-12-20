import { WorkflowIcon } from "@supaterm/icons";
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
          <EmptyMedia variant="icon">
            <WorkflowIcon />
          </EmptyMedia>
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
