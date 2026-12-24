import type { ServerProcessSignal } from "@supaterm/contracts/server";

import { useInlineConfirm } from "../../hooks/useInlineConfirm";
import { InlineConfirmIcon } from "../InlineConfirm";
import { InlineButton } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { T, useGT, Var } from "gt-react";

/** Process ownership stays with the diagnostics view. */
export function ProcessSignalActions({
  pid,
  disabled,
  onSignal,
}: {
  pid: number;
  disabled: boolean;
  onSignal: (signal: ServerProcessSignal) => void;
}) {
  const gt = useGT();
  const confirm = useInlineConfirm<"kill">();
  const killArmed = confirm.armed === "kill";
  return (
    <div className="flex items-center justify-end gap-1.5">
      <SharedTooltipTrigger
        render={
          <InlineButton
            disabled={disabled}
            aria-label={gt`Send ${{ signal: "SIGINT" }}`}
            tone="muted"
            onClick={() => onSignal("SIGINT")}
          >
            INT
          </InlineButton>
        }
        label={
          <>
            <T>
              Send <Var>{"SIGINT"}</Var>
            </T>
          </>
        }
      />
      <SharedTooltipTrigger
        render={
          <InlineButton
            disabled={disabled}
            aria-label={
              killArmed ? gt`Confirm ${{ signal: "SIGKILL" }}` : gt`Send ${{ signal: "SIGKILL" }}`
            }
            tone="destructive"
            {...confirm.bind("kill", () => onSignal("SIGKILL"))}
          >
            <InlineConfirmIcon armed={killArmed}>KILL</InlineConfirmIcon>
          </InlineButton>
        }
        label={
          killArmed ? (
            gt`Click again to send ${{ signal: "SIGKILL" }} to process ${{ pid }}. The process can’t handle it.`
          ) : (
            <T>
              Send <Var>{"SIGKILL"}</Var>
            </T>
          )
        }
      />
    </div>
  );
}
