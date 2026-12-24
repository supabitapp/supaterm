import type {
  ProjectScriptTrigger,
  WorktreeLayoutCommandKind,
} from "@supaterm/contracts/workspaceFolders";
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
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { DialogWindow } from "./DialogWindow";

export const WORKTREE_LAYOUT_COMMAND_LABELS: Record<
  WorktreeLayoutCommandKind | ProjectScriptTrigger,
  string
> = {
  create: msg("When a worktree is created or restored"),
  remove: msg("When a worktree is removed"),
  setup: msg("When a worktree is created"),
  done: msg("When a thread is marked Done"),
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
  // A layout command holds up the send that asked, so turning it down cancels that send.
  const holdsSend = request?.commands.some((command) => !("name" in command)) === true;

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
              <T>
                Run these commands from <Var>{request?.projectTitle ?? ""}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                <code>supaterm.json</code> runs them on <Var>{request?.machine ?? ""}</Var>. Only
                allow this if you trust the repository. You'll be asked again if they change.
              </T>
            </AlertDialogDescription>
            <div className="flex flex-col gap-3 pt-2 text-left">
              {request?.commands.map((command) => (
                <div key={command.kind} className="flex min-w-0 flex-col gap-1">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    {"name" in command ? (
                      <span dir="auto" className="min-w-0 truncate text-sm font-medium">
                        {command.name}
                      </span>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {m(WORKTREE_LAYOUT_COMMAND_LABELS[command.kind])}
                    </span>
                    {command.changed ? (
                      <Badge size="sm" variant="warning">
                        <T context="badge, a command's text changed since it was approved">
                          Changed
                        </T>
                      </Badge>
                    ) : null}
                  </div>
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
                <T>Never run</T>
              </Button>
            ) : null}
            <AlertDialogClose render={<Button ref={dismissRef} variant="outline" />}>
              {holdsSend ? <T>Cancel</T> : <T>Not now</T>}
            </AlertDialogClose>
            <Button
              onClick={() => {
                if (request !== null) respondToWorktreeLayoutApproval(request.id, "approve");
              }}
            >
              <T>Always run</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </DialogWindow>
  );
}
