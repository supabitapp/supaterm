import { ensureClientSettingsHydrated, getClientSettings } from "~/hooks/useSettings";
import { requestConfirmDialog } from "~/confirmDialog";
import { msg, plural, part, getMessages, type M } from "gt-react";

const pendingConfirmations = new WeakMap<Window, number>();

export interface TerminalCloseTarget {
  readonly label: string;
  readonly hasRunningSubprocess: boolean;
}

/** Whether a terminal-close action is waiting on settings or user confirmation. */
export function isTerminalCloseConfirmPending(view: Window): boolean {
  return pendingConfirmations.has(view);
}

export async function confirmClose(
  message: string | ((m: M) => string),
  view: Window,
  checkTerminalSettings = false,
) {
  pendingConfirmations.set(view, (pendingConfirmations.get(view) ?? 0) + 1);
  try {
    if (checkTerminalSettings) {
      const shouldConfirm = await ensureClientSettingsHydrated().then(
        () => getClientSettings().confirmTerminalClose,
        () => true,
      );
      if (view.closed) return false;
      if (!shouldConfirm) return true;
    }
    const text = typeof message === "string" ? message : message(await getMessages());
    return (await requestConfirmDialog(text, { variant: "destructive" }, view)) ?? false;
  } catch {
    return false;
  } finally {
    const remaining = pendingConfirmations.get(view)! - 1;
    if (remaining === 0) pendingConfirmations.delete(view);
    else pendingConfirmations.set(view, remaining);
  }
}

/**
 * Confirmation for terminal close actions: drawer buttons, panel buttons, the
 * `terminal.close` keybinding, and closing terminal surfaces from the tab strip,
 * one at a time or in bulk. Auto-exit cleanup skips this path and closes
 * directly.
 */
export async function confirmTerminalClose(
  targets: readonly TerminalCloseTarget[],
  view: Window,
): Promise<boolean> {
  const runningTargets = targets.filter((target) => target.hasRunningSubprocess);
  if (runningTargets.length === 0) return true;

  return confirmClose(
    (m) =>
      runningTargets.length === 1
        ? [
            m(msg`Close terminal "${{ label: runningTargets[0]!.label }}"?`),
            m(msg("This stops the running process and clears its history.")),
          ].join("\n")
        : [
            m(
              msg`Close ${plural({ count: runningTargets.length }, { one: part`${{ count: runningTargets.length }} terminal`, other: part`${{ count: runningTargets.length }} terminals` })}?`,
            ),
            m(
              msg`This stops their running processes and clears their histories: ${{ labels: runningTargets.map((target) => `"${target.label}"`).join(", ") }}.`,
            ),
          ].join("\n"),
    view,
    true,
  );
}
