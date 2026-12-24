import type { MissionControlActivity } from "@supaterm/contracts/ipc";
import type { BrowserWindow } from "electron";

import type { DesktopEnvironment } from "../app/DesktopEnvironment.ts";

async function install(environment: DesktopEnvironment["Service"]) {
  const directory = environment.isPackaged
    ? environment.path.join(environment.resourcesPath, "mission-control")
    : environment.path.join(environment.rootDir, "native", "mission-control", "build");
  const koffi = await import("koffi");
  const library = koffi.load(environment.path.join(directory, "MissionControl.dylib"));
  const initialize = library.func("bool SupatermInstallMissionControl(const char *)");
  if (!initialize(directory)) return;
  const activity = koffi.struct({
    working: "int",
    secondaryCount: "int",
    secondaryKind: "const char *",
    workingLabel: "const char *",
    secondaryLabel: "const char *",
  });
  return library.func("SupatermSetMissionControlActivity", "void", [
    "int",
    koffi.pointer(activity),
  ]);
}

let binding: ReturnType<typeof install> | undefined;
const attached = new WeakSet<BrowserWindow>();

export async function updateMissionControl(
  environment: DesktopEnvironment["Service"],
  window: BrowserWindow,
  activity: MissionControlActivity | null,
) {
  let ready = binding;
  if (!ready) {
    if (!activity) return;
    ready = install(environment);
    binding = ready.catch(() => undefined);
  }
  const setActivity = await ready;
  if (!setActivity || window.isDestroyed()) return;
  const id = Number(window.getMediaSourceId().split(":")[1]);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  if (!attached.has(window)) {
    const clear = () => setActivity(id, null);
    window.webContents.on("did-navigate", clear);
    window.webContents.on("render-process-gone", clear);
    attached.add(window);
  }
  setActivity(id, activity);
}
