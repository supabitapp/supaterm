import { SquarePenIcon, XIcon } from "@supaterm/icons";
import { useGT } from "gt-react";
import type { ComponentProps, MouseEvent, ReactNode } from "react";

import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { useShortcutHint, useShortcutLabel } from "../../hooks/useShortcutLabel";
import { TooltipShortcutLabel } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ProjectFavicon, type ProjectFaviconProject } from "../ProjectFavicon";

/** Hangs below its button, so holding a modifier never moves or covers the buttons beside it. */
export function SidebarHeaderShortcutHint({ hint }: { hint: string }) {
  return (
    <Kbd aria-hidden className="absolute end-0 top-full z-10">
      {hint}
    </Kbd>
  );
}

/** Passes unknown props through, so a popup trigger can render as one. */
export function SidebarHeaderIconButton({
  label,
  tooltip = label,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
} & Omit<ComponentProps<typeof Button>, "aria-label" | "size" | "variant">) {
  return (
    <SharedTooltipTrigger
      side="bottom"
      render={<Button size="icon-sm" variant="ghost" aria-label={label} {...rest} />}
      label={tooltip}
    />
  );
}

export function SidebarNewThreadButton({ onClick }: { onClick: (event: MouseEvent) => void }) {
  const gt = useGT();
  const hint = useShortcutHint("chat.newLocal");
  const shortcut = useShortcutLabel("chat.newLocal");
  const label = gt`New thread`;
  return (
    <SidebarHeaderIconButton
      label={label}
      tooltip={<TooltipShortcutLabel shortcut={shortcut}>{label}</TooltipShortcutLabel>}
      onClick={onClick}
    >
      <SquarePenIcon />
      {hint ? <SidebarHeaderShortcutHint hint={hint} /> : null}
    </SidebarHeaderIconButton>
  );
}

/** What the list is filtered to, and the way back to every thread. */
export function SidebarScopeFilter({
  label,
  project,
  onClear,
}: {
  label: string;
  /** Set when one project is shown. */
  project: ProjectFaviconProject | null;
  onClear: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex h-8 items-center gap-2 rounded-md bg-sidebar-row-selected ps-2.5 pe-0.5">
      {project ? <ProjectFavicon project={project} className="size-4 shrink-0" /> : null}
      <span dir="auto" className="min-w-0 flex-1 truncate text-sm font-medium">
        {label}
      </span>
      <SidebarHeaderIconButton label={gt`Show all threads`} onClick={onClear}>
        <XIcon />
      </SidebarHeaderIconButton>
    </div>
  );
}
