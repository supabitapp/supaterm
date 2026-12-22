import type { DesktopUpdateState } from "@supaterm/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render, stubGlobal } from "../../../test/render";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import type { UpdateEverythingRow } from "./updateEverything.logic";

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

it("counts the releases behind on the button and explains the number on hover", async () => {
  setup({
    ...nightlyUpdate([{ version: "0.0.50-nightly.2", items: ["Newest change"], totalItems: 1 }]),
    releasesBehind: { count: 9, atLeast: true },
  });
  await using screen = await render(<SidebarUpdatePill />);
  const button = screen.getByRole("button", { name: /At least 9 releases behind/ });
  await expect.element(button).toHaveTextContent("9+");

  await userEvent.hover(button);
  await expect.element(page.getByText("At least 9 releases behind")).toBeVisible();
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
