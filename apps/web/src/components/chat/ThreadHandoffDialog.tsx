import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  canTakeHandoff,
  defaultHandoffTarget,
  searchHandoffTargets,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@supaterm/contracts";
import { CheckIcon } from "@supaterm/icons";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { canMoveComposerDraft } from "~/composerDraftStore";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { isImeComposing } from "~/lib/imeComposition";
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
import { DialogWindow } from "../DialogWindow";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxSearchInput,
} from "../ui/combobox";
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
  const matches = searchHandoffTargets(options, query);
  // Holds the unfiltered height, so the centered dialog does not move while typing.
  const listHeight = options.reduce((sum, { reason }) => sum + (reason === null ? 2 : 2.75), 0.5);
  const chosen = defaultHandoffTarget(matches, picked, query.trim() !== "");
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
        initialFocus={(openType) =>
          openType === "touch" ? popupRef.current : (searchRef.current ?? popupRef.current)
        }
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
            <div className="rounded-lg border border-border">
              <Combobox
                inline
                open
                autoHighlight
                items={options}
                filteredItems={matches}
                filter={null}
                itemToStringLabel={(option) => option.label}
                isItemEqualToValue={(option, value) => option.environmentId === value.environmentId}
                value={chosen ?? null}
                onValueChange={(option) => {
                  if (option) setPicked(option.environmentId);
                }}
                onItemHighlighted={(option, { reason }) => {
                  if (option && reason === "keyboard") setPicked(option.environmentId);
                }}
              >
                <ComboboxSearchInput
                  ref={searchRef}
                  autoFocus={!isCoarsePointer}
                  placeholder={gt`Search machines`}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPicked(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || isImeComposing(event)) return;
                    event.preventBaseUIHandler();
                    event.preventDefault();
                    if (!event.repeat) submit();
                  }}
                />
                <div style={{ minHeight: `min(${listHeight}rem, 16.5rem, 40dvh)` }}>
                  <ComboboxEmpty>
                    <T>No matches found.</T>
                  </ComboboxEmpty>
                  <ComboboxList
                    aria-label={gt`Machine to continue on`}
                    scrollAreaClassName="max-h-[min(16.5rem,40dvh)]"
                  >
                    {(option: (typeof options)[number]) => (
                      <ComboboxItem
                        key={option.environmentId}
                        value={option}
                        disabled={!canTakeHandoff(option)}
                        className="min-h-8 sm:min-h-8"
                      >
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
                        {option.environmentId === chosen?.environmentId ? (
                          <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                        ) : null}
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </div>
              </Combobox>
            </div>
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
