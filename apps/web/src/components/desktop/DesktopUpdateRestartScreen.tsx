import { Dialog } from "@base-ui/react/dialog";
import { T, Var } from "gt-react";
import { useStore } from "zustand";

import { APP_BASE_NAME } from "../../branding";
import { desktopUpdateRestart } from "../../state/desktopUpdateRestart";
import { BootCard } from "../BootCard";

export function DesktopUpdateRestartScreen() {
  const isRestarting = useStore(desktopUpdateRestart.store, (state) => state.isRestarting);

  return (
    <Dialog.Root open={isRestarting} onOpenChange={(_open, details) => details.cancel()}>
      <Dialog.Portal>
        <Dialog.Popup className="fixed inset-0 z-110 flex items-center justify-center bg-background text-foreground outline-none transition-opacity duration-200 ease-out data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0 motion-reduce:transition-none">
          <BootCard bolt="striking">
            <Dialog.Title className="text-sm font-medium">
              <T>
                Restarting <Var>{APP_BASE_NAME}</Var>…
              </T>
            </Dialog.Title>
            <Dialog.Description className="text-xs text-balance text-muted-foreground">
              <T>Installing the update. The app will reopen automatically.</T>
            </Dialog.Description>
          </BootCard>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
