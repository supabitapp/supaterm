import type { EnvironmentId } from "@supaterm/contracts";
import { ClockIcon, ClockSnoozeIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";

import { useClientSettings } from "~/hooks/useSettings";

import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";

export function SidebarSnoozeButton({
  open,
  onOpenChange,
  onSnooze,
  environmentId,
  onDismissWoke = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSnooze: (preset: Pick<SnoozePreset, "snoozedUntil">) => void;
  environmentId: EnvironmentId;
  /** Set while the thread shows Woke: the button turns into the Woke alarm and the menu leads with Dismiss. */
  onDismissWoke?: (() => void) | null | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  // Resolve relative presets when the menu opens, rather than when the row mounts.
  // oxlint-disable-next-line react/purity -- The compiler holds the opening moment's presets while the menu stays open.
  const presets = open ? resolveSnoozePresets(new Date(), timestampFormat, environmentId, m) : [];
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={onDismissWoke ? gt`Woke from snooze` : gt`Snooze thread`}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onPointerDown={(event) => event.stopPropagation()}
                  className={cn(
                    "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm outline-none transition-[color,background-color] hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-foreground/8",
                    onDismissWoke
                      ? "text-info-foreground"
                      : "text-muted-foreground/65 hover:text-foreground",
                  )}
                />
              }
            />
          }
        >
          {onDismissWoke ? (
            <ClockSnoozeIcon aria-hidden className="size-3.5" />
          ) : (
            <ClockIcon aria-hidden className="size-3.5" />
          )}
        </TooltipTrigger>
        <TooltipPopup>{onDismissWoke ? gt`Woke from snooze` : <T>Snooze thread</T>}</TooltipPopup>
      </Tooltip>
      <MenuPopup side="bottom" align="end">
        {onDismissWoke ? (
          <>
            <MenuItem
              onClick={(event) => {
                event.stopPropagation();
                onDismissWoke();
              }}
            >
              <T>Dismiss Woke notification</T>
            </MenuItem>
            <MenuSeparator />
          </>
        ) : null}
        {presets.map((preset) => (
          <MenuItem
            key={preset.id}
            onClick={(event) => {
              event.stopPropagation();
              const picked = pickSnoozePreset(
                presets,
                preset.id,
                timestampFormat,
                environmentId,
                m,
              );
              if (picked) onSnooze(picked);
            }}
          >
            {preset.label}
            <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
          </MenuItem>
        ))}
        {presets.length > 0 ? <MenuSeparator /> : null}
        <MenuItem
          onClick={async (event) => {
            event.stopPropagation();
            const choice = await requestCustomSnooze();
            if (choice) onSnooze(choice);
          }}
        >
          <T>Custom…</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
