import type { ProjectScriptTrigger, WorktreeLayoutCommandKind } from "@supaterm/contracts";
import { msg, T, useMessages, Var } from "gt-react";
import { useRef, useSyncExternalStore } from "react";

import {
  readWorktreeLayoutApprovalState,
  respondToWorktreeLayoutApproval,
  subscribeWorktreeLayoutApprovalHost,
} from "../worktreeLayoutApproval";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { DialogWindow } from "./DialogWindow";

export const WORKTREE_LAYOUT_COMMAND_LABELS: Record<
  WorktreeLayoutCommandKind | ProjectScriptTrigger,
  string
> = {
  create: msg("Runs when a worktree thread starts, and when its folder is restored"),
  remove: msg("Runs when a thread's worktree is removed"),
  setup: msg("Runs when a worktree is created"),
  done: msg("Runs in the thread's worktree when the thread is marked Done"),
};

export function WorktreeLayoutApprovalDialogHost() {
  const m = useMessages();
  const { request, open } = useSyncExternalStore(
    subscribeWorktreeLayoutApprovalHost,
    readWorktreeLayoutApprovalState,
    readWorktreeLayoutApprovalState,
  );

  const dismissRef = useRef<HTMLButtonElement>(null);
  const decline = () => {
    if (request !== null) respondToWorktreeLayoutApproval(request.id, "dismiss");
  };
  const runsScripts = request?.commands.every((command) => "name" in command) === true;

  return (
    <DialogWindow open={open} onWindowClosed={decline}>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) decline();
        }}
      >
        {/* Enter sent the message that opened this, so a second one must change nothing. */}
        <AlertDialogPopup className="max-w-2xl" initialFocus={dismissRef}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {runsScripts ? (
                <T>Let this project run its own actions?</T>
              ) : (
                <T>Let this project run its worktree commands?</T>
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {runsScripts ? (
                <T>
                  <Var>{request?.projectTitle ?? ""}</Var> has actions that run by themselves,
                  listed in <code>supaterm.json</code>. They run on this environment's machine with
                  your permissions, outside any agent sandbox. You are asked again only when their
                  text changes.
                </T>
              ) : (
                <T>
                  <Var>{request?.projectTitle ?? ""}</Var> sets up worktree threads with its own
                  commands from <code>supaterm.json</code>. They run on this environment's machine
                  with your permissions, outside any agent sandbox. You are asked again whenever
                  their text changes.
                </T>
              )}
            </AlertDialogDescription>
            <div className="flex flex-col gap-3 pt-2 text-left">
              {request?.commands.map((command) => (
                <div key={command.kind} className="flex min-w-0 flex-col gap-1">
                  {"name" in command ? (
                    <span dir="auto" className="truncate text-sm font-medium">
                      {command.name}
                    </span>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {m(WORKTREE_LAYOUT_COMMAND_LABELS[command.kind])}
                  </span>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs">
                    {command.command}
                  </pre>
                </div>
              ))}
            </div>
          </AlertDialogHeader>
          <AlertDialogFooter key={request?.id}>
            {request?.canTurnOff ? (
              <Button
                variant="ghost"
                className="sm:mr-auto"
                onClick={() => respondToWorktreeLayoutApproval(request.id, "turn-off")}
              >
                <T>Don't run</T>
              </Button>
            ) : null}
            <AlertDialogClose render={<Button ref={dismissRef} variant="outline" />}>
              {runsScripts ? <T>Not now</T> : <T>Cancel</T>}
            </AlertDialogClose>
            <Button
              onClick={() => {
                if (request !== null) respondToWorktreeLayoutApproval(request.id, "approve");
              }}
            >
              <T>Approve and continue</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </DialogWindow>
  );
}
