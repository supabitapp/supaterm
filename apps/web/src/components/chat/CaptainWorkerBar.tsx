import { ShipWheelIcon } from "@supaterm/icons";
import { T, useGT, Var } from "gt-react";
import { textDirection } from "~/textDirection";

import { Button } from "../ui/button";

/** Tops the composer of a thread a captain runs. What the user writes there goes to the thread. */
export function CaptainWorkerBar(props: {
  readonly captainTitle: string;
  readonly onAsk: () => void;
  /** Absent when the captain cannot give this thread back. */
  readonly onRemove?: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-3 border-b border-border/60 py-1.5 ps-4 pe-1.5 text-sm">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <ShipWheelIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-muted-foreground">
          <T>
            Run by{" "}
            <Var>
              <bdi className="font-medium text-foreground" dir={textDirection(props.captainTitle)}>
                {props.captainTitle}
              </bdi>
            </Var>
          </T>
        </span>
      </div>
      <span className="flex shrink-0 items-center gap-1">
        {props.onRemove === undefined ? null : (
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={gt`Remove from captain`}
            onClick={props.onRemove}
          >
            <T context="takes a thread back from its captain">Remove</T>
          </Button>
        )}
        <Button size="xs" variant="ghost-muted" onClick={props.onAsk}>
          <T>Ask the captain</T>
        </Button>
      </span>
    </div>
  );
}
