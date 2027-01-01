import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@supaterm/contracts/keybindings";
import type { UsageTimelineMetric } from "@supaterm/shared/usageTimeline";
import { resolveShortcutCommand, type ShortcutEventLike } from "../../keybindings";
import { msg } from "gt-react";
import { OPEN_MODAL_DIALOG_SELECTOR } from "../../lib/openModal";

export type UsageMetric = UsageTimelineMetric | "limits";
export const METRIC_OPTIONS = [
  { value: "cost", label: msg("Cost"), command: "usage.cost" },
  { value: "tokens", label: msg("Tokens"), command: "usage.tokens" },
  { value: "limits", label: msg("Limits"), command: "usage.limits" },
] as const satisfies readonly { value: UsageMetric; label: string; command: KeybindingCommand }[];

// Popovers are left out: the page's open on hover and leave the page usable.
const OPEN_OVERLAY_SELECTOR = [
  OPEN_MODAL_DIALOG_SELECTOR,
  '[data-slot="menu-popup"]:is([data-open],[data-ending-style])',
  '[data-slot="select-popup"]:is([data-open],[data-ending-style])',
  '[data-context-menu="true"]',
].join(",");

/** Whether an overlay is open above the Usage modal. Focus can be on the body then. */
function isUsageCovered() {
  const usageModal = document.querySelector("[data-app-modal]");
  // Layers of the page behind the modal come before it in the document.
  return Array.from(document.querySelectorAll(OPEN_OVERLAY_SELECTOR)).some(
    (overlay) =>
      usageModal === null ||
      (usageModal.compareDocumentPosition(overlay) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
}

export function resolveUsageShortcut(
  event: ShortcutEventLike & { target: EventTarget | null },
  keybindings: ResolvedKeybindingsConfig,
) {
  const target = event.target;
  if (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable ||
      target.closest(
        '[role="dialog"]:not([data-app-modal]), [aria-modal="true"]:not([data-app-modal]), [data-slot$="popup"]:not([data-app-modal])',
      ))
  ) {
    return null;
  }

  const command = resolveShortcutCommand(event, keybindings, {
    context: { usagePageOpen: true },
  });
  return command !== null && isUsageCovered() ? null : command;
}
