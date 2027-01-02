import { followPointerFileDrag, referenceDragProps } from "./components/chat/referenceDrag";
import { splitFilePathPosition } from "@supaterm/shared/fileLinks";
import { isMacPlatform, isWindowsPlatform } from "./lib/utils";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { DragEvent } from "react";

import { hostEnvironmentIdAtom } from "./state/primaryEnvironment";
import { useEnvironmentScope } from "./state/session";
import { toastManager } from "./components/ui/toast";
import { msg, useMessages } from "gt-react";

export function useNativeFileDrag(
  environmentId: EnvironmentId | null | undefined,
  resolvePath: () => string | Promise<string>,
  options?: {
    /** Lets the file be dropped as a reference inside the app. */
    readonly referencePath?: string;
    readonly mayEndInPosition?: boolean;
  },
) {
  const referencePath = options?.referencePath;
  const m = useMessages();
  const hostEnvironmentId = useAtomValue(hostEnvironmentIdAtom);
  const canOperate = useEnvironmentScope(environmentId ?? null, AuthOrchestrationOperateScope);
  const enabled =
    typeof window.desktopBridge?.startFileDrag === "function" &&
    (isMacPlatform(navigator.platform) || isWindowsPlatform(navigator.platform)) &&
    environmentId != null &&
    environmentId === hostEnvironmentId &&
    canOperate;
  const reference = referencePath
    ? { type: "file" as const, environmentId: environmentId ?? null, path: referencePath }
    : null;
  return {
    ...(reference ? referenceDragProps(reference) : { draggable: enabled || undefined }),
    onDragStart: (event: DragEvent<HTMLElement>) => {
      if (!enabled) return;
      // Electron replaces the HTML drag with a native file drag.
      event.preventDefault();
      event.stopPropagation();
      const view = event.currentTarget.ownerDocument.defaultView ?? window;
      const start = () => {
        let released = false;
        const markReleased = () => {
          released = true;
        };
        view.addEventListener("pointerup", markReleased, { once: true });
        view.addEventListener("pointercancel", markReleased, { once: true });
        void (async () => {
          const path = await resolvePath();
          if (released) return;
          let started = await window.desktopBridge?.startFileDrag({ environmentId, path });
          if (!started && options?.mayEndInPosition) {
            // `@file.ts:12` can name a line or a file, so the position goes only when no such file exists.
            const filePath = splitFilePathPosition(path).path;
            if (released) return;
            if (filePath !== path) {
              started = await window.desktopBridge?.startFileDrag({
                environmentId,
                path: filePath,
              });
            }
          }
          if (!started) throw new Error(m(msg("The file is unavailable on this computer.")));
        })()
          .catch((error: unknown) => {
            if (released) return;
            toastManager.add({
              type: "error",
              title: m(msg("Unable to drag file")),
              description: error instanceof Error ? error.message : m(msg("An error occurred.")),
            });
          })
          .finally(() => {
            view.removeEventListener("pointerup", markReleased);
            view.removeEventListener("pointercancel", markReleased);
          });
      };
      if (reference) followPointerFileDrag(event.nativeEvent, reference, start);
      else start();
    },
  };
}
