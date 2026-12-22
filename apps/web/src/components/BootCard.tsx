import type { ReactNode } from "react";

import { preloadChunk } from "../lib/chunkReloadGuard";
import { cn } from "../lib/utils";

function strikeWhileShown(canvas: HTMLCanvasElement | null) {
  if (canvas)
    preloadChunk(() =>
      import("../bootBolt").then(({ strikeBolt }) => strikeBolt(canvas, () => true)),
    );
}

/** The app icon. Its light goes out while `unlit`. */
export function AppIcon({
  unlit = false,
  className,
}: {
  readonly unlit?: boolean;
  readonly className: string;
}) {
  return (
    <img
      src="/apple-touch-icon.png"
      alt=""
      className={cn(
        "shrink-0 transition-[filter] duration-300 ease-out",
        unlit && "brightness-50 grayscale",
        className,
      )}
    />
  );
}

/** The boot screen's icon, where the static splash draws it, with `children` as its caption. */
export function BootCard({
  striking = false,
  unlit = false,
  children,
}: {
  readonly striking?: boolean;
  readonly unlit?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="relative flex size-[96px] items-center justify-center">
      <div className="relative size-[64px]">
        <AppIcon unlit={unlit} className="size-full" />
        {striking ? (
          <canvas
            ref={strikeWhileShown}
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full"
          />
        ) : null}
      </div>
      <div className="absolute top-[calc(100%+8px)] flex w-[min(360px,80vw)] flex-col items-center gap-1 text-center">
        {children}
      </div>
    </div>
  );
}
