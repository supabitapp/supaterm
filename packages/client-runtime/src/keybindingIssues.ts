import type { ServerConfigIssue, ServerRemoveKeybindingInput } from "@supaterm/contracts/server";
import { msg } from "gt-i18n";

export function keybindingIssueReason(issue: ServerConfigIssue): string {
  if (issue.kind === "keybindings.malformed-config") {
    return msg("The file is not a valid JSON list, so the default shortcuts are in use.");
  }
  switch (issue.invalidField) {
    case "command":
      return msg("This version of Supaterm has no command with this name.");
    case "key":
      return msg("This is not a valid key combination.");
    case "when":
      return msg("The “when” condition is not valid.");
    default:
      return issue.entry === undefined
        ? msg("This entry is not a valid keybinding.")
        : msg("A keybinding needs both a key and a command.");
  }
}

export function removableKeybindingIssueTarget(
  issue: ServerConfigIssue,
): ServerRemoveKeybindingInput | null {
  if (issue.kind !== "keybindings.invalid-entry") return null;
  const { key, command, when } = issue.entry ?? {};
  if (key === undefined || command === undefined) return null;
  if (issue.invalidField === "when" && when === undefined) return null;
  return { key, command, ...(when === undefined ? {} : { when }) };
}
