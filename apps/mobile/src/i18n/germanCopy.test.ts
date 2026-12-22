import { formatCompactRelativeTime } from "@supaterm/client-runtime/relative-time";
import { getMessages, initializeGT } from "gt-react-native/testing";
import { describe, expect, it } from "vite-plus/test";

import { discussionCommentCountLabel } from "../features/pull-requests/pullRequestDiffComments";
import { resolveThreadListSnoozeMenuSelection } from "../features/threads/threadList";
import de from "./translations/de.json";

function inGerman() {
  initializeGT({ defaultLocale: "en", locale: "de", translations: { de } });
  return { [Symbol.dispose]: () => initializeGT({ defaultLocale: "en" }) };
}

describe("German catalog", () => {
  it("formats relative times and counts in German", async () => {
    using _locale = inGerman();
    const m = await getMessages();
    const now = Date.parse("2026-11-26T12:00:00Z");
    expect(formatCompactRelativeTime("2026-10-28T12:00:00Z", m, now)).toBe("29 T.");
    expect(discussionCommentCountLabel(3, m)).toBe("3 Kommentare");
  });

  it("labels a picked snooze preset in German", async () => {
    using _locale = inGerman();
    const selection = resolveThreadListSnoozeMenuSelection(
      {
        event: "snooze:after:60",
        displayedPresets: [],
        now: new Date("2026-11-26T12:00:00Z"),
        presets: undefined,
      },
      await getMessages(),
    );
    expect(selection._tag === "selected" && selection.preset.label).toBe("In 1 Stunde");
  });
});
