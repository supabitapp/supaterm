import { Dialog } from "@base-ui/react/dialog";
import { T, Var } from "gt-react";
import { useStore } from "zustand";

import { APP_BASE_NAME } from "../../branding";
import { preloadChunk } from "../../lib/chunkReloadGuard";
import { desktopUpdateRestart } from "../../state/desktopUpdateRestart";

function strikeWhileShown(canvas: HTMLCanvasElement | null) {
  if (canvas)
    preloadChunk(() =>
      import("../../bootBolt").then(({ strikeBolt }) => strikeBolt(canvas, () => true)),
    );
}

export function DesktopUpdateRestartScreen() {
  const isRestarting = useStore(desktopUpdateRestart.store, (state) => state.isRestarting);

  return (
    <Dialog.Root open={isRestarting} onOpenChange={(_open, details) => details.cancel()}>
      <Dialog.Portal>
        <Dialog.Popup className="fixed inset-0 z-110 flex items-center justify-center bg-background text-foreground outline-none transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0 motion-reduce:transition-none">
          <div className="relative flex size-[96px] items-center justify-center">
            <div className="relative size-[64px]">
              <img src="/apple-touch-icon.png" alt="" width={64} height={64} />
              <canvas
                ref={strikeWhileShown}
                aria-hidden
                className="pointer-events-none absolute inset-0 size-full"
              />
            </div>
            <div className="absolute top-[calc(100%+8px)] flex w-[min(360px,80vw)] flex-col items-center gap-1 text-center">
              <Dialog.Title className="text-sm font-medium">
                <T>
                  Restarting <Var>{APP_BASE_NAME}</Var>…
                </T>
              </Dialog.Title>
              <Dialog.Description className="text-xs text-balance text-muted-foreground">
                <T>Installing the update. The app will reopen automatically.</T>
              </Dialog.Description>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
