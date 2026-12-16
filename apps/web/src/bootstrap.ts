import interfaceFontUrl from "allo-font/fonts/webfonts/AlloVariableFriendly.woff2?url";
import { showBootError } from "./lib/bootError";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";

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

// Only the desktop app shows its backend's database upgrades on the boot screen.
if (window.desktopBridge?.getDatabaseMigrationProgress) {
  void import("./bootBolt").then(({ runBootBolt }) => runBootBolt());
}

// Shared dev chunks need the React refresh preamble first. Catch failures before React mounts.
export const boot = import("./main")
  .then(({ startup }) => startup)
  .catch((error: unknown) => {
    if (!chunkLoadState.reloadScheduled) showBootError(error);
  });
