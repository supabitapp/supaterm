import { ChevronRightIcon } from "@supaterm/icons";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { useOpenOnSearchTarget, useSettingsSearchTarget } from "./settingsLayout";

export function SettingsDisclosure({
  id,
  title,
  summary,
  targetIds,
  children,
}: {
  readonly id: string;
  readonly title: ReactNode;
  readonly summary?: ReactNode;
  readonly targetIds?: readonly string[];
  readonly children: ReactNode;
}) {
  const targetRef = useSettingsSearchTarget<HTMLDivElement>(id);
  const [open, setOpen] = useOpenOnSearchTarget(id, targetIds);
  return (
    <Collapsible id={id} ref={targetRef} tabIndex={-1} open={open} onOpenChange={setOpen}>
      <div data-settings-scroll-target className="px-1 sm:px-2">
        <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-start text-base font-medium outline-none hover:bg-foreground/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:text-sm">
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2 wrap-anywhere">
            <span className="text-pretty">{title}</span>
            {summary ? (
              <span className="text-sm font-normal text-muted-foreground sm:text-xs">
                {summary}
              </span>
            ) : null}
          </span>
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
        </CollapsibleTrigger>
      </div>
      <CollapsiblePanel>
        <div className="ms-3 mb-2 border-s border-border/50 ps-1 sm:ms-4 dark:border-white/8 [&>[data-slot=settings-row]]:rounded-none">
          {children}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
