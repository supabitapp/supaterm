import { usePaneDropHover, type PaneDropZone } from "../../chatPanes/paneDrop";
import { cn } from "~/lib/utils";

const ZONE_CLASS_NAME: Record<PaneDropZone, string> = {
  left: "inset-y-1 left-1 right-1/2",
  right: "inset-y-1 right-1 left-1/2",
  top: "inset-x-1 top-1 bottom-1/2",
  bottom: "inset-x-1 bottom-1 top-1/2",
  center: "inset-1",
};

/** Shows where a dragged thread or pane would land in this pane. */
export function ChatPaneDropOverlay({ paneId }: { paneId: string }) {
  const zone = usePaneDropHover(paneId);
  if (zone === null) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-[60]">
      <div
        className={cn(
          "absolute rounded-sm border-2 border-primary/60 bg-primary/10 transition-[inset] duration-150 ease-out motion-reduce:transition-none",
          ZONE_CLASS_NAME[zone],
        )}
      />
    </div>
  );
}
