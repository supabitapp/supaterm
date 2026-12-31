import { DESKTOP_SHOW_UPDATE_STATUS, type DesktopUpdateState } from "@supaterm/contracts/ipc";
import { getMessages } from "gt-react";
import type { CSSProperties } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { DesktopUpdateStatusPresenter } from "../desktop/DesktopUpdateStatusPresenter";
import { Sidebar, SidebarProvider } from "../ui/sidebar";
import { ToastProvider } from "../ui/toast";
import { SidebarChromeFooter } from "./SidebarChrome";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import type { UpdateEverythingRow } from "./updateEverything.logic";
import { setUpdateEverythingRun } from "./updateEverythingRun";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    version: 0,
    isElectron: true,
    update: null as DesktopUpdateState | null,
    hasUpdates: false,
    rows: [] as ReadonlyArray<UpdateEverythingRow>,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => {
      mocks.version += 1;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("../../state/desktopUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/desktopUpdate")>()),
  useDesktopUpdateState: (await import("react")).useSyncExternalStore.bind(
    null,
    mocks.subscribe,
    () => mocks.update,
  ),
}));
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  get isElectron() {
    return mocks.isElectron;
  },
}));
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  usePullRequestsSupported: () => true,
  useIssuesSupported: () => true,
}));
vi.mock("./useUpdateEverything", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useUpdateEverything: () => {
      useSyncExternalStore(mocks.subscribe, () => mocks.version);
      return {
        hasUpdates: mocks.hasUpdates,
        summary: "Update everything",
        version: null,
        providerCount: 0,
        rows: mocks.rows,
        machines: [],
        restarts: [],
        uncheckedProvidersNote: null,
      };
    },
  };
});

function nightlyUpdate(releaseNotes: DesktopUpdateState["releaseNotes"]): DesktopUpdateState {
  return {
    enabled: true,
    status: "available",
    channel: "nightly",
    currentVersion: "0.0.50-nightly.1",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: "0.0.50-nightly.2",
    downloadedVersion: null,
    releaseNotes,
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

function setup(
  update: DesktopUpdateState | null,
  {
    isElectron = true,
    hasUpdates = false,
    rows = [],
  }: {
    isElectron?: boolean;
    hasUpdates?: boolean;
    rows?: ReadonlyArray<UpdateEverythingRow>;
  } = {},
) {
  mocks.isElectron = isElectron;
  mocks.update = update;
  mocks.hasUpdates = hasUpdates;
  mocks.rows = rows;
}

function publish(update: DesktopUpdateState | null) {
  return act(() => {
    mocks.update = update;
    mocks.notify();
  });
}

async function checkFromMenu(state: DesktopUpdateState) {
  await act(() => {
    expect(Reflect.get(globalThis, DESKTOP_SHOW_UPDATE_STATUS)(state)).toBe(true);
  });
}

describe("SidebarUpdatePill background checks", () => {
  it("stays hidden while checking with no update found", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    setup(upToDate);
    await using screen = await render(<SidebarUpdatePill />);

    await publish({ ...upToDate, status: "checking" });
    expect(screen.container.querySelector("button")).toBeNull();
  });

  it("keeps showing a downloaded update while checking", async () => {
    const downloaded: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "downloaded",
      downloadedVersion: "0.0.50-nightly.2",
      downloadPercent: 100,
    };
    const label = "Update 0.0.50-nightly.2 downloaded. Click to restart and install.";
    setup(downloaded);
    await using screen = await render(<SidebarUpdatePill />);
    await expect.element(screen.getByRole("button", { name: label })).toBeVisible();

    await publish({ ...downloaded, status: "checking" });
    await expect.element(screen.getByRole("button", { name: label })).toBeVisible();
  });
});

describe("SidebarUpdatePill update everything", () => {
  it("checks this app too when it has no update on offer", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state: upToDate }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(upToDate, { hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(checkForUpdate).toHaveBeenCalledOnce();
  });

  it("shows why machines were skipped and disables Update when none can update", async () => {
    setup(null, {
      hasUpdates: true,
      rows: [
        {
          environmentId: null,
          label: "Remote box",
          app: null,
          skipped: "not connected",
          providers: [],
        },
      ],
    });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByRole("alertdialog").getByRole("list")).not.toBeInTheDocument();
    await expect.element(page.getByText("Update 0 machines?")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "1 skipped" }));
    await expect.element(page.getByText("not connected")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Update", exact: true })).toBeDisabled();
  });
});

describe("SidebarUpdatePill install", () => {
  it("moves the release notes into the install dialog when a screen reader opens it", async () => {
    using _bridge = stubGlobal("desktopBridge", { getLocalEnvironmentBootstraps: () => [] });
    setup({
      ...nightlyUpdate([
        { version: "0.0.50-nightly.2", items: ["Faster sidebar scrolling."], totalItems: 1 },
      ]),
      status: "downloaded",
      downloadedVersion: "0.0.50-nightly.2",
    });
    await using screen = await render(
      <>
        <SidebarUpdatePill />
        <ConfirmDialogHost />
      </>,
    );
    // Already loaded in the running app, where the dialog takes focus right after the press.
    await getMessages();
    await userEvent.tab();
    await expect.element(page.getByText("Faster sidebar scrolling.")).toBeVisible();

    // Screen readers turn Enter into a whole pointer press. Base UI ignores focus moves until its
    // 0 ms pointerdown timer fires, and in the app the dialog takes focus before that.
    const setTimeout = window.setTimeout;
    using _timers = vi
      .spyOn(window, "setTimeout")
      .mockImplementation(((run: () => void, ms?: number) =>
        setTimeout(run, ms || 250)) as typeof window.setTimeout);
    const button = screen.getByRole("button", { name: /restart and install/ }).element();
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

    await expect.element(page.getByRole("button", { name: "Confirm" })).toHaveFocus();
    const notes = page.getByText("Faster sidebar scrolling.");
    await expect
      .element(
        page
          .getByRole("region", { name: "Update release notes" })
          .getByText("Faster sidebar scrolling."),
      )
      .toBeVisible();
    await expect.element(notes).toHaveLength(1);
  });
});

describe("SidebarUpdatePill after a menu check", () => {
  it("opens a hidden sidebar on the update's card and installs from it", async () => {
    await page.viewport(1280, 800);
    const downloaded: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "downloaded",
      downloadedVersion: "0.0.50-nightly.2",
    };
    using _bridge = stubGlobal("desktopBridge", { getLocalEnvironmentBootstraps: () => [] });
    setup(downloaded);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider defaultOpen={false}>
          <DesktopUpdateStatusPresenter />
          <Sidebar>
            <SidebarUpdatePill />
          </Sidebar>
          <ConfirmDialogHost />
        </SidebarProvider>
      </AppAtomRegistryProvider>,
    );

    await checkFromMenu(downloaded);
    await expect.element(page.getByText("Update ready to install")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Install", exact: true })).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("button", { name: "Confirm" })).toHaveFocus();
    await expect.element(page.getByText("Update ready to install")).not.toBeInTheDocument();
  });

  it("keeps one toast across checks and drops it once an update turns up", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    setup(upToDate);
    await using _screen = await render(
      <ToastProvider>
        <SidebarProvider>
          <DesktopUpdateStatusPresenter />
        </SidebarProvider>
      </ToastProvider>,
    );

    await checkFromMenu(upToDate);
    await checkFromMenu(upToDate);
    const toast = page.getByRole("dialog").filter({ hasText: "You're up to date!" });
    await expect.element(toast).toBeVisible();
    await expect.element(toast).toHaveLength(1);

    await checkFromMenu(nightlyUpdate([]));
    await expect.element(toast).not.toBeInTheDocument();
  });

  it("stays closed after Download, though focus returns to its button", async () => {
    const available = nightlyUpdate([
      { version: "0.0.50-nightly.2", items: ["Faster sidebar scrolling."], totalItems: 1 },
    ]);
    const downloadUpdate = vi.fn(() => new Promise<never>(() => {}));
    using _bridge = stubGlobal("desktopBridge", { downloadUpdate });
    setup(available);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <DesktopUpdateStatusPresenter />
          <SidebarUpdatePill />
        </SidebarProvider>
      </AppAtomRegistryProvider>,
    );
    await checkFromMenu(available);
    await expect.element(page.getByRole("button", { name: "Download", exact: true })).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByRole("button", { name: /ready to download/ })).toHaveFocus();
    await expect.element(page.getByText("Faster sidebar scrolling.")).not.toBeInTheDocument();
    expect(downloadUpdate).toHaveBeenCalledOnce();
  });

  it("points at an unfinished update run that hides the card", async () => {
    setup(nightlyUpdate([]));
    setUpdateEverythingRun(() => ({ localVersion: null, machines: [] }) as never);
    try {
      await using _screen = await render(
        <AppAtomRegistryProvider>
          <ToastProvider>
            <SidebarProvider>
              <DesktopUpdateStatusPresenter />
            </SidebarProvider>
          </ToastProvider>
        </AppAtomRegistryProvider>,
      );
      await checkFromMenu(nightlyUpdate([]));
      await expect
        .element(page.getByText("Finish or dismiss the updates in the sidebar first."))
        .toBeVisible();
    } finally {
      setUpdateEverythingRun(() => null);
    }
  });
});

describe("SidebarChromeFooter at the narrowest sidebar", () => {
  it.each([
    ["one update button", "up-to-date", 6],
    ["the manual update notice and Update everything", "manual", 7],
  ] as const)("keeps every button inside with %s", async (_, status, count) => {
    await page.viewport(1280, 800);
    setup({ ...nightlyUpdate([]), status }, { hasUpdates: true });
    await using screen = await render(
      <SidebarProvider style={{ "--sidebar-width": "13rem" } as CSSProperties}>
        <Sidebar>
          <SidebarChromeFooter isElectron />
        </Sidebar>
      </SidebarProvider>,
    );
    const update = screen.getByRole("button", { name: "Update everything" });
    await expect.element(update).toBeVisible();
    const footer = update.element().closest('[data-sidebar="footer"]')!;
    const buttons = [...footer.querySelectorAll("button")];
    expect(buttons).toHaveLength(count);
    expect(buttons.at(-1)?.getAttribute("aria-label")).toBe("Help");
    expect(buttons.at(-1)!.getBoundingClientRect().right).toBeLessThanOrEqual(
      footer.getBoundingClientRect().right,
    );
  });
});
