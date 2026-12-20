import type { MissionControlActivity } from "@supaterm/contracts";
import type { BrowserWindow } from "electron";

import type { DesktopEnvironment } from "../app/DesktopEnvironment.ts";

async function loadActivityPanel(
  environment: DesktopEnvironment["Service"],
  window: BrowserWindow,
) {
  const directory = environment.isPackaged
    ? environment.path.join(environment.resourcesPath, "mission-control")
    : environment.path.join(environment.rootDir, "native", "mission-control", "build");
  const koffi = await import("koffi");
  if (window.isDestroyed()) return;
  const id = Number(window.getMediaSourceId().split(":")[1]);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  const library = koffi.load(environment.path.join(directory, "MissionControl.dylib"));
  const setActivity = library.func(
    "void SupatermSetMissionControlActivity(int, const char *, int, int, bool, const char *, const char *)",
  );
  const artwork = environment.path.join(directory, "Wake.png");
  const update = (activity: MissionControlActivity | null) => {
    if (!window.isDestroyed()) {
      setActivity(
        id,
        artwork,
        activity?.working ?? 0,
        activity?.waiting ?? 0,
        activity?.hasApproval ?? false,
        activity?.workingLabel ?? null,
        activity?.waitingLabel ?? "",
      );
    }
  };
  window.webContents.on("did-navigate", () => update(null));
  window.webContents.on("render-process-gone", () => update(null));
  return update;
}

const panels = new WeakMap<BrowserWindow, ReturnType<typeof loadActivityPanel>>();

export async function updateMissionControl(
  environment: DesktopEnvironment["Service"],
  window: BrowserWindow,
  activity: MissionControlActivity | null,
) {
  let panel = panels.get(window);
  if (!panel) {
    if (!activity) return;
    panel = loadActivityPanel(environment, window);
    panels.set(window, panel);
  }
  (await panel)?.(activity);
}
