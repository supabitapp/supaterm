import type { BrowserWindow } from "electron";

import type { DesktopEnvironment } from "../app/DesktopEnvironment.ts";

export function makeMissionControlObserver(environment: DesktopEnvironment["Service"]) {
  const load = async () => {
    const directory = environment.isPackaged
      ? environment.path.join(environment.resourcesPath, "mission-control")
      : environment.path.join(environment.rootDir, "native", "mission-control", "build");
    const koffi = await import("koffi");
    const library = koffi.load(environment.path.join(directory, "MissionControl.dylib"));
    const observe = library.func("void SupatermObserveMissionControl(int, const char *)");
    const artwork = environment.path.join(directory, "Wake.png");
    return (window: BrowserWindow) => {
      if (window.isDestroyed()) return;
      const id = Number(window.getMediaSourceId().split(":")[1]);
      if (Number.isSafeInteger(id) && id > 0) observe(id, artwork);
    };
  };
  let observer: ReturnType<typeof load> | undefined;
  return async (window: BrowserWindow) => {
    const observe = await (observer ??= load());
    observe(window);
  };
}
