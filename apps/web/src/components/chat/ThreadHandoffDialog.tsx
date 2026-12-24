import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { canTakeHandoff, searchHandoffTargets } from "@supaterm/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { canMoveComposerDraft } from "~/composerDraftStore";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { useEnvironmentMachines } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import {
  REMOVE_PASTED_KEYS_BEFORE_HANDOFF,
  threadHandoffDialog,
  threadHandoffEnvironment,
} from "~/state/threadHandoff";
import { useAtomCommand } from "~/state/use-atom-command";
import { textDirection } from "~/textDirection";
import { DialogSearchPicker } from "../DialogSearchPicker";
import { DialogWindow } from "../DialogWindow";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { useHandoffProject } from "./useHandoffProject";
import { stackedThreadToast, toastManager } from "../ui/toast";

export function ThreadHandoffDialogHost() {
  const request = useAtomValue(threadHandoffDialog.atom);
  if (request === null) return null;
  const close = () => threadHandoffDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <ThreadHandoffDialog threadRef={request.threadRef} onClose={close} />
    </DialogWindow>
  );
}

function ThreadHandoffDialog({
  threadRef,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const view = useOwnerWindow();
  const popupRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const isCoarsePointer = useMediaQuery({ pointer: "coarse" });
  const machines = useEnvironmentMachines();
  const targets = useEnvironmentQuery(
    threadHandoffEnvironment.options({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }),
  );
  const start = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const [query, setQuery] = useState("");
  const options = targets.data?.options ?? [];
  const { matches, chosen } = searchHandoffTargets(options, query, picked);
  const needsProject = chosen?.projectSelectionRequired === true;
  const project = useHandoffProject(
    threadRef,
    chosen?.environmentId,
    needsProject,
    false,
    chosen?.projectChoices,
  );
  const canMove =
    chosen !== undefined &&
    (!needsProject || project.projectId !== undefined || project.clone !== undefined);

  const move = (projectId?: ProjectId) => {
    if (chosen === undefined) return;
    if (!canMoveComposerDraft(threadRef)) {
      toastManager.add(
        stackedThreadToast({
          type: "warning",
          title: m(REMOVE_PASTED_KEYS_BEFORE_HANDOFF),
        }),
      );
      return;
    }
    onClose();
    void start({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        environmentId: chosen.environmentId,
        ...(projectId === undefined ? {} : { projectId }),
      },
    }).then((result) => {
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not move the thread to ${{ machine: chosen.label }}`,
          description: errorDisplayMessage(squashAtomCommandFailure(result), m) ?? undefined,
        }),
      );
    });
  };
  const submit = () => {
    if (!canMove) return;
    if (project.clone) project.clone(move);
    else move(project.projectId);
  };

  // The machines load after the dialog opens; by then the user may have moved focus to a button.
  const attachSearch = (input: HTMLInputElement | null) => {
    searchRef.current = input;
    if (isCoarsePointer || input?.ownerDocument.activeElement !== popupRef.current) return;
    input?.focus();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        ref={popupRef}
        className="max-w-lg"
        initialFocus={() => (isCoarsePointer ? null : searchRef.current) ?? popupRef.current}
      >
        <DialogHeader>
          <DialogTitle>
            <T>Continue on another machine</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              The thread moves with its conversation and its code, including commits you have not
              pushed and uncommitted changes. This copy becomes read-only.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {targets.data === null && targets.error === null ? (
            <p className="flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner size="sm" />
              <T>Asking linked machines…</T>
            </p>
          ) : targets.data === null ? (
            <p role="alert" className="text-destructive text-sm">
              {targets.error}
            </p>
          ) : options.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {gt`This machine has no linked machines.`}{" "}
              <Link
                to="/settings/connections"
                className="underline"
                onClick={() => {
                  if (view !== window) void window.desktopBridge?.revealWindow();
                  onClose();
                }}
              >
                {gt`Link one in Settings`}
              </Link>
            </p>
          ) : (
            <DialogSearchPicker
              items={options}
              matches={matches}
              chosen={chosen}
              itemKey={(option) => option.environmentId}
              isDisabled={(option) => !canTakeHandoff(option)}
              onChoose={(option) => setPicked(option.environmentId)}
              onItemClick={(option) => setPicked(option.environmentId)}
              onSubmit={submit}
              query={query}
              onQueryChange={(next) => {
                setQuery(next);
                setPicked(null);
              }}
              placeholder={gt`Search machines`}
              listLabel={gt`Machine to continue on`}
              listHeightRem={options.reduce(
                (sum, { reason }) => sum + (reason === null ? 2 : 2.75),
                0.5,
              )}
              inputRef={attachSearch}
              renderItem={(option) => (
                <>
                  <EnvironmentMachineIcon
                    kind={machines.get(option.environmentId) ?? "server"}
                    className="size-3.5 shrink-0"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate" dir={textDirection(option.label)}>
                      {option.label}
                    </span>
                    {option.reason === null ? null : (
                      <span className="text-muted-foreground text-xs">{option.reason}</span>
                    )}
                  </span>
                </>
              )}
            />
          )}
          {project.picker}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button size="sm" onClick={submit} disabled={!canMove}>
            {project.clone
              ? gt`Add project and move`
              : chosen === undefined
                ? gt`Move thread`
                : gt`Move to ${{ machine: chosen.label }}`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
