import interfaceFontUrl from "allo-font/fonts/webfonts/AlloVariableFriendly.woff2?url";
import { showBootError } from "./lib/bootError";
import {
  chunkLoadState,
  handleChunkLoadErrors,
  preloadChunk,
  trackRequiredChunkLoad,
} from "./lib/chunkReloadGuard";

handleChunkLoadErrors();

// A static <link> in index.html would preload a different dev URL than the stylesheet requests.
document.head.append(
  Object.assign(document.createElement("link"), {
    rel: "preload",
    as: "font",
    type: "font/woff2",
    crossOrigin: "anonymous",
    href: interfaceFontUrl,
  }),
);
// Safari has no Symbol.dispose, so a lowered `using` finds no disposer there and throws.
for (const name of ["dispose", "asyncDispose"] as const) {
  if (!(name in Symbol)) {
    Object.defineProperty(Symbol, name, { value: Symbol.for(`Symbol.${name}`) });
  }
}

// The desktop app's boot screen shows its backend's database work, and B strikes while it does.
if (window.desktopBridge?.getDatabaseMigrationProgress) {
  const panels = ["boot-shell-progress", "boot-cleanup"].flatMap(
    (id) => document.getElementById(id) ?? [],
  );
  const working = () =>
    panels.some((panel) => !panel.hidden && !panel.hasAttribute("data-waiting"));
  const canvas = document.getElementById("boot-bolt");
  const strike = () => {
    if (working() && canvas instanceof HTMLCanvasElement)
      preloadChunk(() =>
        import("./bootBolt").then(({ strikeBolt }) => strikeBolt(canvas, working)),
      );
  };
  const observer = new MutationObserver(strike);
  for (const panel of panels)
    observer.observe(panel, { attributeFilter: ["hidden", "data-waiting"] });
  strike();
}

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = trackRequiredChunkLoad(() => import("./main"))
  .then(({ startup }) => startup)
  .catch((error: unknown) => {
    if (!chunkLoadState.reloadScheduled) showBootError(error);
  });
