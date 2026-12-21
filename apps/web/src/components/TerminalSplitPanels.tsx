import { useGT } from "gt-react";
import { Fragment, type ReactNode } from "react";

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  useGroupRef,
} from "~/components/ui/resizable";
import { useSplitMotion } from "~/hooks/useSplitMotion";
import { cn } from "~/lib/utils";
import {
  terminalSplitLayoutMatches,
  type TerminalSplitLayout,
  type ThreadTerminalGroup,
} from "../types";

/** Keeps a pane from collapsing while a full group still fits the narrowest chat column and drawer. */
const TERMINAL_SPLIT_MIN_SIZE = { horizontal: 48, vertical: 40 } as const;

function mapLayoutKeys(
  layout: TerminalSplitLayout,
  mapKey: (key: string) => string,
): TerminalSplitLayout {
  return Object.fromEntries(Object.entries(layout).map(([key, size]) => [mapKey(key), size]));
}

interface TerminalSplitPanelsProps {
  /**
   * Panel ids become DOM ids and key the library's in-memory layouts, so they
   * must be unique per thread and group: terminal ids like term-1 repeat.
   */
  idPrefix: string;
  group: ThreadTerminalGroup;
  disabled: boolean;
  activeTerminalId: string;
  onActiveTerminalChange: (terminalId: string) => void;
  onLayoutChange: (layout: TerminalSplitLayout) => void;
  /** Grabbing a divider moves focus onto it, or onto the page once a drag ends. */
  onDividerRelease: () => void;
  renderTerminal: (terminalId: string) => ReactNode;
}

export function TerminalSplitPanels({
  idPrefix,
  group,
  disabled,
  activeTerminalId,
  onActiveTerminalChange,
  onLayoutChange,
  onDividerRelease,
  renderTerminal,
}: TerminalSplitPanelsProps) {
  const gt = useGT();
  const groupRef = useGroupRef();
  const direction = group.splitDirection ?? "horizontal";
  const motion = useSplitMotion(
    disabled ? null : JSON.stringify([idPrefix, group.terminalIds, direction, group.layout]),
  );
  const toPanelId = (terminalId: string) => idPrefix + terminalId;
  const resetLayout = () => {
    const size = 100 / group.terminalIds.length;
    const layout = Object.fromEntries(group.terminalIds.map((terminalId) => [terminalId, size]));
    groupRef.current?.setLayout(mapLayoutKeys(layout, toPanelId));
    onLayoutChange(layout);
  };

  return (
    <ResizablePanelGroup
      groupRef={groupRef}
      elementRef={motion.elementRef}
      className="relative"
      disabled={disabled}
      orientation={direction}
      defaultLayout={
        terminalSplitLayoutMatches(group.layout, group.terminalIds)
          ? mapLayoutKeys(group.layout, toPanelId)
          : undefined
      }
      onLayoutChanged={(layout, meta) => {
        if (!meta.isUserInteraction) return;
        motion.onResize();
        onLayoutChange(
          mapLayoutKeys(meta.requestedLayout ?? layout, (panelId) =>
            panelId.slice(idPrefix.length),
          ),
        );
      }}
    >
      {group.terminalIds.map((terminalId, index) => (
        <Fragment key={terminalId}>
          {index > 0 && (
            <ResizableHandle
              aria-label={gt`Resize terminals`}
              onDoubleClick={resetLayout}
              onPointerUp={onDividerRelease}
            />
          )}
          <ResizablePanel id={toPanelId(terminalId)} minSize={TERMINAL_SPLIT_MIN_SIZE[direction]}>
            <div
              className={cn(
                "h-full",
                index > 0 && (direction === "vertical" ? "border-t" : "border-l"),
                terminalId === activeTerminalId ? "border-border" : "border-border/70",
              )}
              onPointerDownCapture={() => {
                if (terminalId !== activeTerminalId) onActiveTerminalChange(terminalId);
              }}
            >
              {renderTerminal(terminalId)}
            </div>
          </ResizablePanel>
        </Fragment>
      ))}
    </ResizablePanelGroup>
  );
}
