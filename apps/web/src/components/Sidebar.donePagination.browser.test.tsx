import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId } from "@supaterm/contracts/baseSchemas";
import { ThreadGroup } from "@supaterm/contracts/orchestrationV2";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import * as shelfHooks from "~/state/olderDoneShelf";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/state/olderDoneShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderDoneShelf: vi.fn(actual.useOlderDoneShelf) };
});

it("keeps Show more focused while older done threads load", async () => {
  const thread = threadWithHistory("thread-a", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  let loading = false;
  const retry = vi.fn(() => {
    loading = true;
  });
  const actualShelf = vi.mocked(shelfHooks.useOlderDoneShelf).getMockImplementation()!;
  using _shelf = vi.spyOn(shelfHooks, "useOlderDoneShelf").mockImplementation((input) => ({
    ...actualShelf(input),
    unloadedCount: () => 60,
    loading,
    retry,
  }));
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  // Entering the thread focuses the composer whenever ChatView mounts, so let it land first.
  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
  const doneShelf = page.getByRole("button", { name: "Done 60" });
  await expect.element(doneShelf).toBeInTheDocument();
  await act(() => (doneShelf.element() as HTMLButtonElement).click());
  const more = page.getByRole("button", { name: "Show 25 more", exact: true });
  await expect.element(more).toBeInTheDocument();
  const moreButton = more.element() as HTMLButtonElement;
  moreButton.focus({ preventScroll: true });
  await act(() => moreButton.click());
  const loadingButton = page.getByRole("button", { name: "Loading", exact: true });
  await expect.element(loadingButton).toBeInTheDocument();

  // A disabled button loses focus on the browser's next frame; a real key press waits for it.
  await userEvent.keyboard("{Enter}");
  await expect.element(loadingButton).toHaveFocus();
  expect(retry).toHaveBeenCalledTimes(1);
});

it.each(["repository", "repository_path", "separate"] as const)(
  "keeps project names on pinned and unpinned threads of an older project record when grouping by %s",
  async (mode) => {
    const older = ProjectId.make("project-older");
    const newer = ProjectId.make("project-newer");
    const pinned = { ...threadWithHistory(`${mode}-pinned`, 1), projectId: older };
    const unpinned = { ...threadWithHistory(`${mode}-unpinned`, 1), projectId: older };
    const current = { ...threadWithHistory(`${mode}-current`, 1), projectId: newer };
    using _environment = installFakeEnvironment([pinned, unpinned, current], {
      extraProjects: [
        { id: older, title: "Desktop" },
        { id: newer, title: "Desktop", updatedAt: "2026-03-18T00:00:00.000Z" },
      ],
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      sidebarProjectGroupingMode: mode,
    });
    await page.viewport(1400, 900);
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${unpinned.id}`] }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    });

    const row = (title: string) => page.getByTestId("sidebar-row").filter({ hasText: title });
    const pin = row(pinned.title).getByRole("button", { name: "Pin thread" });
    await expect.element(pin).toBeInTheDocument();
    await act(() => (pin.element() as HTMLButtonElement).click());
    await expect
      .element(row(pinned.title).getByRole("button", { name: "Unpin thread" }).first())
      .toBeInTheDocument();
    for (const thread of [pinned, unpinned, current]) {
      await expect
        .element(page.getByRole("button", { name: `${thread.title}, Desktop`, exact: true }))
        .toBeInTheDocument();
    }
  },
);

// regression: #61399 Done rows drew the project icon after the layout hid it
it("hides the project icon on a Done row when the layout hides it", async () => {
  const thread = threadWithHistory("thread-hidden-icon", 1);
  using _environment = installFakeEnvironment([thread]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    sidebarRowLayout: { hidden: ["projectIcon"] },
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  const markDone = page
    .getByTestId("sidebar-row")
    .getByRole("button", { name: "Mark thread as Done" });
  await expect.element(markDone).toBeInTheDocument();
  await act(() => (markDone.element() as HTMLButtonElement).click());
  // Tests before this one expand the shelf.
  const doneShelf = page.getByTestId("sidebar-done-shelf-toggle");
  await expect.element(doneShelf).toBeInTheDocument();
  if (doneShelf.element().getAttribute("aria-expanded") === "false")
    await act(() => (doneShelf.element() as HTMLButtonElement).click());
  const doneRow = page.getByTestId("sidebar-row-slim");
  await expect.element(doneRow).toBeInTheDocument();

  expect(doneRow.element().querySelector('[data-slot="project-monogram"]')).toBeNull();
});

it("drops a thread onto a captain, which lists first and says how its work stands", async () => {
  const promotedAt = "2026-03-17T19:12:28.000Z";
  const named = (
    name: string,
    title: string,
    shell: NonNullable<FakeThread["shell"]> = {},
  ): FakeThread => ({ ...threadWithHistory(name, 1), title, shell });
  const captain = named("captain", "Ship the release", {
    captain: { promotedAt, status: "Two checks left before the tag" },
    runningSubagentCount: 3,
  });
  const quiet = named("quiet", "Triage new issues", { captain: { promotedAt } });
  const group = ThreadGroup.make({ id: "group-1", name: "Docs" });
  const grouped = named("grouped", "Rewrite the setup page", { group });
  const moved = named("moved", "Fix the flaky deploy check");
  const open = named("open", "Review the onboarding copy");
  using _environment = installFakeEnvironment([moved, open, grouped, quiet, captain], {
    acceptCommands: true,
    settings: { captainsEnabled: true, threadGroupsEnabled: true },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${open.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const row = (title: string) => page.getByTestId("sidebar-row").filter({ hasText: title });
  await expect.element(row(captain.title)).toBeVisible();
  await expect
    .element(row(captain.title).getByText("Two checks left before the tag"))
    .toBeVisible();
  const texts = page
    .getByTestId("sidebar-row")
    .elements()
    .map((element) => element.textContent ?? "");
  expect(
    [captain, quiet, grouped, moved, open].map(({ title }) =>
      texts.findIndex((text) => text.includes(title)),
    ),
  ).toEqual([0, 1, 2, 3, 4]);

  await row(moved.title).dropTo(row(captain.title));
  await expect
    .poll(() => dispatchedCommands().filter((command) => command.type !== "thread.visit"))
    .toEqual([
      expect.objectContaining({
        type: "thread.captain.assign",
        threadId: moved.id,
        captainThreadId: captain.id,
      }),
    ]);
});
