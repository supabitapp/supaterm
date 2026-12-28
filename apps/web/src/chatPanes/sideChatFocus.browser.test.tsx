import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { openCommandPalette } from "~/commandPaletteBus";
import { THREAD_SIDEBAR_WIDTH_STORAGE_KEY } from "~/components/threadSidebarWidth";
import { useChatPaneStore } from "./store";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// The fake server advertises no side chats; the gate is not what this covers.
vi.mock(import("~/components/chat/useSideChat"), async (original) => ({
  ...(await original()),
  useSideChatBlockedReason: () => null,
}));

const START_FROM = {
  palette: async () => {
    await act(() => openCommandPalette());
    await expect.element(page.getByTestId("command-palette").getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("Start side chat");
    await userEvent.click(page.getByRole("option", { name: /Start side chat/ }));
  },
  composer: async () => {
    await userEvent.keyboard("/side what does this do?");
    await userEvent.keyboard("{Escape}{Enter}");
  },
};

it.each(Object.keys(START_FROM) as Array<keyof typeof START_FROM>)(
  "starting a side chat from the %s lets both composers accept input with Diff open",
  async (from) => {
    useChatPaneStore.setState({
      layout: null,
      closed: [],
      parkedSideChats: [],
      openToSide: null,
      historyMode: "replace",
    });
    const parent = threadWithHistory(`thread-${from}`, 1);
    const parentRef = { environmentId: ENVIRONMENT_ID, threadId: parent.id };
    useRightPanelStore.getState().open(parentRef, "diff");
    using _environment = installFakeEnvironment([parent], { acceptCommands: true });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    // Narrow enough that both chats still fit at the width where the tools become a sheet.
    localStorage.setItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, "240");
    using _sidebarWidth = {
      [Symbol.dispose]: () => localStorage.removeItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY),
    };
    await page.viewport(1600, 900);
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
    );
    await router.load();
    // AppRoot brings its own router.
    await using _app = await render(<AppRoot router={router} />, { router: false });
    const editors = () => document.querySelectorAll<HTMLElement>('[data-testid="composer-editor"]');
    const diff = page.getByRole("tab", { name: "Diff", exact: true });
    await expect.element(diff).toBeVisible();
    await expect.element(page.getByTestId("composer-editor")).toBeVisible();
    await userEvent.click(page.getByTestId("composer-editor"));

    await START_FROM[from]();

    await expect.element(page.getByTestId("composer-editor").nth(1)).toBeVisible();
    await vi.waitFor(() => {
      const pane = document.activeElement?.closest<HTMLElement>("[data-chat-pane]");
      expect(pane?.dataset.focused).toBe("true");
      expect(pane).toBe(editors()[1]!.closest("[data-chat-pane]"));
      expect(editors()[1]!.contains(document.activeElement)).toBe(true);
    });
    await userEvent.click(editors()[0]!);
    await userEvent.keyboard("continue here");
    await expect.element(editors()[0]!).toHaveTextContent("continue here");
    await expect.element(diff).toBeVisible();
    await page.viewport(980, 900);
    await userEvent.click(page.getByRole("button", { name: "Close pane", exact: true }).nth(1));
    await expect
      .element(page.getByRole("button", { name: "Toggle right panel" }))
      .toHaveAttribute("aria-pressed", "false");
    await userEvent.keyboard(" after closing");
    await expect.element(editors()[0]!).toHaveTextContent("continue here after closing");
    await page.viewport(1080, 900);
    await expect.element(diff).toBeVisible();
    expect(editors()[0]!.contains(document.activeElement)).toBe(true);
  },
);
