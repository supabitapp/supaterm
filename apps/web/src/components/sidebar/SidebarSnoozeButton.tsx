import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ClockIcon, ClockSnoozeIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import {
  useRef,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useClientSettings } from "~/hooks/useSettings";

import { requestCustomSnooze } from "../customSnoozeDialogStore";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { cn } from "~/lib/utils";
import {
  SIDEBAR_ROW_ACTION_CLASS_NAME,
  SIDEBAR_ROW_ACTION_MUTED_CLASS_NAME,
} from "./sidebarRowLayout";

export function SidebarSnoozeButton({
  prepare = false,
  open,
  onOpenChange,
  onSnooze,
  environmentId,
  onDismissWoke = null,
}: {
  /** Mounts the menu behind the button. Until then the row pays only for a plain button. */
  prepare?: boolean;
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
  // Keep a native tab stop in every row. A reverse Tab or direct focus can
  // land on the button before the row has ever been hovered or focused.
  const transferFocus = useRef(false);
  const ready = prepare || open;
  // Attach only to the prepared trigger so cold rows need no layout effect.
  const restoreFocus = (button: HTMLButtonElement | null) => {
    if (!button || !transferFocus.current) return;
    transferFocus.current = false;
    const doc = button.ownerDocument;
    if (!doc.activeElement || doc.activeElement === doc.body) {
      button.focus({ preventScroll: true });
    }
  };
  const button = (
    <button
      type="button"
      ref={ready ? restoreFocus : undefined}
      {...(!ready && {
        "aria-haspopup": "menu" as const,
        "aria-expanded": false,
        // The row prepares the menu in the capture phase, and that render can replace this button
        // before the event bubbles back to it.
        onFocusCapture: (event: ReactFocusEvent<HTMLButtonElement>) => {
          const node = event.currentTarget;
          transferFocus.current = node.ownerDocument.activeElement === node;
        },
        onBlur: () => {
          transferFocus.current = false;
        },
        onMouseDown: (event) => event.preventDefault(),
      })}
      aria-label={onDismissWoke ? gt`Woke from snooze` : gt`Snooze thread`}
      onClick={(event) => {
        event.stopPropagation();
        if (!ready) onOpenChange(true);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event: ReactPointerEvent) => {
        event.stopPropagation();
        // A press can arrive before pointerover commits. Keep touch taps on
        // the native button through click, without opening on a scroll gesture.
        if (ready || event.pointerType === "touch" || event.button !== 0 || !event.isPrimary)
          return;
        // Replacing this button can retarget the compatibility mousedown to the
        // row, which dismisses the menu we just opened.
        event.preventDefault();
        onOpenChange(true);
      }}
      className={cn(
        SIDEBAR_ROW_ACTION_CLASS_NAME,
        "data-popup-open:bg-foreground/8",
        onDismissWoke ? "text-info-foreground" : SIDEBAR_ROW_ACTION_MUTED_CLASS_NAME,
      )}
    />
  );
  const trigger = (
    <SharedTooltipTrigger
      render={ready ? <MenuTrigger render={button} /> : button}
      label={onDismissWoke ? gt`Woke from snooze` : <T>Snooze thread</T>}
    >
      {onDismissWoke ? (
        <ClockSnoozeIcon aria-hidden className="size-3.5" />
      ) : (
        <ClockIcon aria-hidden className="size-3.5" />
      )}
    </SharedTooltipTrigger>
  );
  if (!ready) return trigger;
  // Resolve relative presets when the menu opens, rather than when the row mounts.
  // oxlint-disable-next-line react/purity -- The compiler holds the opening moment's presets while the menu stays open.
  const presets = open ? resolveSnoozePresets(new Date(), timestampFormat, environmentId, m) : [];
  return (
    <Menu open={open} onOpenChange={onOpenChange}>
      {trigger}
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
