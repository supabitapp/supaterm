import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { formatDuration } from "@supaterm/shared/orchestrationTimingCopy";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { getMessages, getTranslationsSnapshot, GTProvider, msg, plural, part } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../test/render";
import { summarizePullRequestChecks } from "../components/pullRequest/pullRequestPresentation";
import { SidebarSnoozeButton } from "../components/sidebar/SidebarSnoozeButton";
import { SidebarRelativeTime } from "../components/sidebar/ThreadTopStatus";
import { SidebarThreadUndoNotice } from "../components/sidebar/SidebarThreadUndoNotice";
import { useThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { primaryServerKeybindingsAtom } from "../state/server";
import { formatRelativeTimeLabel } from "@supaterm/client-runtime/relative-time";
import { formatWorkingDurationLabel } from "@supaterm/client-runtime/state/thread-timing";

// A mounted German provider sets the locale `getMessages()` resolves with, as in the app.
function inGerman() {
  return render(<></>, { locale: "de" });
}

describe("German catalog", () => {
  it("renders copy that used to stay English", async () => {
    await using _locale = await inGerman();
    const m = await getMessages();
    expect(m(msg`Worked for ${{ duration: formatDuration(5_100, m) }}`)).toBe("5.1 s gearbeitet");
    expect(m(msg("Balanced"))).toBe("Ausgewogen");
    expect(m(msg("Uncommitted"))).toBe("Lokal");
    expect(formatWorkingDurationLabel(125_000, m)).toBe("2 Min.");
  });

  it("ends the cleanup last-run line with one period after an abbreviated time", async () => {
    await using _locale = await inGerman();
    const m = await getMessages();
    const when = formatRelativeTimeLabel(
      "2026-11-26T11:55:00Z",
      m,
      Date.parse("2026-11-26T12:00:00Z"),
    );
    expect(m(msg`Last run ${{ when }}. ${{ bytes: "0 B" }} recovered.`)).toBe(
      "Letzte Ausführung vor 5 Min., 0 B freigegeben.",
    );
    expect(
      m(
        msg`${plural({ count: 2 }, { one: part`Last run ${{ when }}. ${{ bytes: "0 B" }} recovered. ${{ count: 2 }} item couldn't be removed.`, other: part`Last run ${{ when }}. ${{ bytes: "0 B" }} recovered. ${{ count: 2 }} items couldn't be removed.` })}`,
      ),
    ).toBe(
      "Letzte Ausführung vor 5 Min., 0 B freigegeben. 2 Elemente konnten nicht entfernt werden.",
    );
  });

  it("summarizes pull request checks", async () => {
    await using _locale = await inGerman();
    const m = await getMessages();
    expect(
      summarizePullRequestChecks(
        [{ name: "ci", status: "success", description: null, url: null }],
        m,
      ),
    ).toBe("1 erfolgreich Check");
  });

  it("offers the snooze menu presets in German", async () => {
    await using _screen = await render(
      <SidebarSnoozeButton
        open
        onOpenChange={() => {}}
        onSnooze={() => {}}
        environmentId={EnvironmentId.make("environment:local")}
      />,
      { locale: "de" },
    );
    await expect.element(page.getByRole("menuitem", { name: /^In 1 Stunde/ })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: /^Morgen/ })).toBeVisible();
  });

  it("summarizes the sidebar undo notice in German", async () => {
    useThreadUndoNotice.setState({ notice: { action: "Snoozed", count: 2, undo: async () => {} } });
    using _notice = { [Symbol.dispose]: () => useThreadUndoNotice.setState({ notice: null }) };
    const registry = AtomRegistry.make({ initialValues: [[primaryServerKeybindingsAtom, []]] });
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <SidebarThreadUndoNotice />
      </RegistryContext.Provider>,
      { locale: "de" },
    );
    await expect.element(screen.getByText("2 zurückgestellt,")).toBeVisible();
  });

  it("switches sidebar relative times to German with the language", async () => {
    using _timers = fakeTimers();
    vi.setSystemTime(Date.parse("2026-11-26T12:00:30Z"));
    await getTranslationsSnapshot("de");
    const ui = (locale: string) => (
      <GTProvider locale={locale}>
        <SidebarRelativeTime timestamp="2026-11-26T09:00:00Z" />
      </GTProvider>
    );
    await using screen = await render(ui("en"), { locale: false });
    expect(screen.container.textContent).toBe("3h");

    await screen.rerender(ui("de"));
    expect(screen.container.textContent).toBe("3 Std.");
  });
});
