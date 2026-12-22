import { strikeBolt } from "./bootBolt";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";

handleChunkLoadErrors();

const failed = document.getElementById("boot-failed");
const canvas = document.getElementById("boot-bolt");
if (canvas instanceof HTMLCanvasElement) strikeBolt(canvas, () => failed?.hidden !== false);
failed?.querySelector("button")?.addEventListener("click", () => window.location.reload());

// Modules under share read the locale as they load, and the bundler does not keep an import in
// share.tsx ahead of them.
import("./i18n/initializeI18n")
  .then(() => import("./share"))
  .catch((error: unknown) => {
    if (chunkLoadState.reloadScheduled) return;
    console.error("Supaterm failed to start.", error);
    if (failed) failed.hidden = false;
  });
