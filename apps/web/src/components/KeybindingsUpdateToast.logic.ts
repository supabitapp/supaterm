import type { ServerConfigIssue, ServerConfigStreamEvent } from "@supaterm/contracts/server";

export const KEYBINDING_ISSUES_ANCHOR_ID = "keybindings-issues";

export type KeybindingsUpdateToastDecision =
  | { readonly _tag: "Close" }
  | { readonly _tag: "Warn"; readonly issues: ReadonlyArray<ServerConfigIssue> };

export function createKeybindingsUpdateToastController() {
  let known: ReadonlyArray<string> = [];

  return {
    handle: (event: ServerConfigStreamEvent | null): KeybindingsUpdateToastDecision | null => {
      // A file already invalid when the app connects arrives in the snapshot, not as a reload.
      const issues =
        event?.type === "keybindingsUpdated"
          ? event.payload.issues
          : event?.type === "snapshot"
            ? event.config.issues
            : null;
      if (issues === null) return null;

      const previous = known;
      known = issues.map((issue) =>
        JSON.stringify([issue.message, "entry" in issue ? issue.entry : null]),
      );
      if (known.length > previous.length || known.some((key) => !previous.includes(key))) {
        return { _tag: "Warn", issues };
      }
      return known.length === previous.length ? null : { _tag: "Close" };
    },
  };
}
