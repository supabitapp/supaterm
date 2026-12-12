import { createInlineConfirm } from "@supaterm/client-runtime/inline-confirm";
import { useEffect, useId, useState } from "react";

import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";

const TARGET_ATTRIBUTE = "data-inline-confirm";

const schedule = (ms: number, run: () => void) => {
  const timeout = window.setTimeout(run, ms);
  return () => window.clearTimeout(timeout);
};

type PressEvent = {
  readonly timeStamp: number;
  readonly preventBaseUIHandler?: () => void;
};

export function useInlineConfirm<Key extends string>() {
  const scope = useId();
  const view = useOwnerWindow();
  const [armed, setArmed] = useState<Key | null>(null);
  const [confirm] = useState(() => createInlineConfirm<Key>(setArmed, schedule));

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- disarms on unmount, which clears the confirm's pending timeout
  useEffect(() => () => confirm.disarm(), [confirm]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- listens on window for Escape and outside pointer presses while a confirm is armed
  useEffect(() => {
    if (armed === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const repeatedActivation = event.repeat && (event.key === "Enter" || event.key === " ");
      if (event.key !== "Escape" && !repeatedActivation) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") confirm.disarm();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = isElementOfAnyWindow(event.target) ? event.target : null;
      const pressed = target?.closest(`[${TARGET_ATTRIBUTE}]`)?.getAttribute(TARGET_ATTRIBUTE);
      if (pressed !== `${scope}:${armed}`) confirm.disarm();
    };
    const onBlur = () => confirm.disarm();
    view.addEventListener("blur", onBlur);
    view.addEventListener("keydown", onKeyDown, true);
    view.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      view.removeEventListener("blur", onBlur);
      view.removeEventListener("keydown", onKeyDown, true);
      view.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [armed, confirm, scope, view]);

  return {
    armed,
    bind: (key: Key, run: () => void) => ({
      [TARGET_ATTRIBUTE]: `${scope}:${key}`,
      ref: confirm.attach(key),
      onClick: (event: PressEvent) => {
        if (!confirm.press(key, event.timeStamp)) {
          event.preventBaseUIHandler?.();
          return;
        }
        run();
      },
    }),
  };
}
