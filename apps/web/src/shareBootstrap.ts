import { strikeBolt } from "./bootBolt";
import { loadTunnelModule } from "./components/guest/guestTunnel";
import { chunkLoadState, handleChunkLoadErrors } from "./lib/chunkReloadGuard";
import { enterShareSite } from "./shareSite";

enterShareSite();
handleChunkLoadErrors();

const failed = document.getElementById("boot-failed");
const canvas = document.getElementById("boot-bolt");
if (canvas instanceof HTMLCanvasElement) strikeBolt(canvas, () => failed?.hidden !== false);

// The main script's download ends well before a phone has compiled and run it. The tunnel downloads
// in that gap, and not earlier, where it would slow the script down.
document
  .getElementById("share-main")
  ?.addEventListener("load", () => void loadTunnelModule(), { once: true });

// Modules under share read the locale and which site this is as they load, and the bundler does not
// keep an import in share.tsx ahead of them.
import("./i18n/initializeI18n")
  .then(() => import("./share"))
  .then(({ startup }) => startup)
  .catch((error: unknown) => {
    if (chunkLoadState.reloadScheduled) return;
    console.error("Supaterm failed to start.", error);
    if (failed) failed.hidden = false;
  });
