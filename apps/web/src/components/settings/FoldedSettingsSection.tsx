import { SettingsGroup } from "./SettingsGroup";
import { ChevronRightIcon } from "@supaterm/icons";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  SETTINGS_PANE_HEADER_CLASS,
  SETTINGS_PANE_HEADING_CLASS,
  useOpenOnSearchTarget,
  useSettingsSearchTarget,
} from "./settingsLayout";

export function FoldedSettingsSection({
  id,
  title,
  summary,
  expandedDescription,
  control,
  headerPlacement = "inside",
  children,
}: {
  readonly id: string;
  readonly title: ReactNode;
  readonly summary?: string | null;
  readonly expandedDescription?: ReactNode;
  readonly control?: ReactNode;
  readonly headerPlacement?: "inside" | "outside" | "pane";
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useOpenOnSearchTarget(id);
  const targetRef = useSettingsSearchTarget<HTMLElement>(id);

  if (headerPlacement !== "inside") {
    const pane = headerPlacement === "pane";
    return (
      <section id={id} ref={targetRef} tabIndex={-1} className="outline-none">
        <Collapsible open={open} onOpenChange={setOpen}>
          <div className={pane ? undefined : "space-y-2"}>
            <div
              data-settings-scroll-target
              data-slot="settings-section-header"
              className={cn(
                "flex items-center justify-between gap-4",
                pane ? SETTINGS_PANE_HEADER_CLASS : "min-h-7",
              )}
            >
              <h2
                className={
                  pane ? SETTINGS_PANE_HEADING_CLASS : "text-sm font-semibold text-foreground"
                }
              >
                <CollapsibleTrigger
                  className={cn(
                    "-mx-2 flex min-h-7 items-center gap-2 rounded-md px-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    pane && "-my-1.5",
                  )}
                >
                  {title}
                  <ChevronRightIcon
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                      open && "rotate-90",
                    )}
                  />
                </CollapsibleTrigger>
              </h2>
              {control}
            </div>
            <CollapsiblePanel>
              <SettingsGroup>{children}</SettingsGroup>
            </CollapsiblePanel>
          </div>
        </Collapsible>
      </section>
    );
  }

  return (
    <section id={id} ref={targetRef} tabIndex={-1} className="outline-none">
      <Collapsible open={open} onOpenChange={setOpen} render={<SettingsGroup divided={false} />}>
        {/* Controls drop below the title once it and 2.5rem of summary no longer fit beside them. */}
        <div className="flex flex-wrap items-center gap-x-4 px-3 sm:px-4">
          <CollapsibleTrigger className="-mx-2 flex min-h-11 min-w-0 flex-1 basis-auto items-center gap-2 rounded-md px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <ChevronRightIcon
              aria-hidden
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
                open && "rotate-90",
              )}
            />
            <span className="shrink-0 text-sm font-medium">{title}</span>
            {summary && (!open || !expandedDescription) ? (
              <span className="min-w-10 grow truncate text-xs text-muted-foreground contain-inline-size">
                {summary}
              </span>
            ) : null}
          </CollapsibleTrigger>
          {control ? (
            <div className="ms-auto flex max-w-full items-center py-1.5">{control}</div>
          ) : null}
        </div>
        <CollapsiblePanel>
          {expandedDescription ? (
            <p className="pe-3 pb-3 ps-9 text-pretty text-xs leading-normal text-muted-foreground sm:pe-4 sm:ps-10">
              {expandedDescription}
            </p>
          ) : null}
          <div className="border-t border-border/50 *:not-first:border-t *:not-first:border-border/50">
            {children}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
