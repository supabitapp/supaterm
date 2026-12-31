import type { ReactNode } from "react";
import { usePresence } from "~/hooks/usePresence";
import { cn } from "~/lib/utils";
import { AnimatedHeight } from "../AnimatedHeight";

export const detailsTransition =
  "grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-200 ease-out data-enter:starting:grid-rows-[0fr] data-enter:starting:opacity-0 data-ending-style:grid-rows-[0fr] data-ending-style:opacity-0 motion-reduce:transition-none";

export function ThreadDetailsPresence({
  children,
  subgrid = false,
}: {
  children?: ReactNode;
  subgrid?: boolean;
}) {
  const presence = usePresence(children);
  return presence.value ? (
    <div
      {...presence.props}
      inert={presence.exiting}
      className={cn(detailsTransition, subgrid ? "col-span-full grid-cols-subgrid" : "grid-cols-1")}
    >
      <div
        className={cn(
          "min-h-0 min-w-0 overflow-clip",
          subgrid && "col-span-full grid grid-cols-subgrid",
        )}
      >
        {presence.value}
      </div>
    </div>
  ) : null;
}

export function ResizableDetails({ children }: { children?: ReactNode }) {
  return (
    <ThreadDetailsPresence>
      {children ? (
        <AnimatedHeight>
          <div className="flex min-w-0 flex-col">{children}</div>
        </AnimatedHeight>
      ) : null}
    </ThreadDetailsPresence>
  );
}
