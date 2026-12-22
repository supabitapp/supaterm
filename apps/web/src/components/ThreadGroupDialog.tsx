import { useAtomValue } from "@effect/atom-react";
import { randomUUID } from "../lib/utils";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { listedThreadGroups, threadGroupName } from "@supaterm/client-runtime/state/thread-groups";
import type { ThreadGroup } from "@supaterm/contracts";
import { ListTreeIcon, PlusIcon } from "@supaterm/icons";
import { rankByName } from "@supaterm/shared/searchRanking";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { lazy, Suspense, useState } from "react";
import { create } from "zustand";

import { ALL_SIDEBAR_SCOPE } from "../sidebarProjectGrouping";
import {
  readDelegatedUnderParent,
  readEnvironmentThreadGroupsEnabled,
  readThreadShells,
  readVisibleThreadShells,
} from "../state/entities";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { textDirection } from "~/textDirection";
import { filterSidebarV2VisibleThreads } from "./Sidebar.logic";
import { Button } from "./ui/button";
import { DialogSearchPicker } from "./DialogSearchPicker";
import { DialogWindow } from "./DialogWindow";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "./ui/dialog";
import { toastManager } from "./ui/toast";
import { ThreadGroupIcon } from "./ProjectFavicon";

// The full icon set loads only when a group is edited.
const GroupIconEditor = lazy(() => import("./ThreadGroupIconEditor"));

type Thread = EnvironmentThreadShell;
type Request =
  | { kind: "add"; threads: readonly Thread[] }
  | { kind: "rename" | "dissolve"; threads: readonly Thread[]; group: ThreadGroup };

const useRequest = create<{ request: (Request & { key: string }) | null }>(() => ({
  request: null,
}));
export function openThreadGroupDialog(request: Request) {
  useRequest.setState({ request: { ...request, key: randomUUID() } });
}

export function ThreadGroupDialogHost() {
  const request = useRequest((s) => s.request);
  if (!request) return null;
  const close = () => {
    if (useRequest.getState().request === request) useRequest.setState({ request: null });
  };
  return (
    <DialogWindow key={request.key} onWindowClosed={close}>
      <ThreadGroupDialog request={request} close={close} />
    </DialogWindow>
  );
}

type GroupChoice = Pick<ThreadGroup, "id" | "name" | "icon">;
const CREATE_GROUP = "action:create-group";

type GroupChange = { readonly thread: Thread; readonly group: ThreadGroup | null };

/** The changes that take each grouped thread out of its group. */
export function ungrouped(threads: readonly Thread[]): GroupChange[] {
  return threads.flatMap((thread) => (thread.group ? [{ thread, group: null }] : []));
}

/**
 * The groups a menu offers for `threads`, by name: each group that does not hold all of them.
 * Null when a thread's machine has Thread groups off, so the menu has no group items.
 */
export function joinableGroups(threads: readonly Thread[]): ThreadGroup[] | null {
  if (!threads.every((thread) => readEnvironmentThreadGroupsEnabled(thread.environmentId)))
    return null;
  const listed = filterSidebarV2VisibleThreads(
    readVisibleThreadShells(),
    ALL_SIDEBAR_SCOPE,
    readDelegatedUnderParent(),
  );
  return listedThreadGroups(listed).filter((group) =>
    threads.some((thread) => thread.group?.id !== group.id),
  );
}

/**
 * Moves threads into or out of groups, each on its own environment. A thread that changed group
 * since the caller read it keeps its newer group. Returns the changes that failed.
 */
export function useSetThreadGroups() {
  const gt = useGT();
  const m = useMessages();
  const setGroup = useOrchestrationCommand(threadEnvironment.setGroup, { reportFailure: false });
  return async (changes: readonly GroupChange[]): Promise<readonly GroupChange[]> => {
    const results = await Promise.all(
      changes.map(({ thread, group }) =>
        setGroup({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
        }),
      ),
    );
    const failed = results.find((result) => result._tag === "Failure");
    if (failed) {
      toastManager.add({
        type: "error",
        title: gt`Some threads could not be updated`,
        description:
          thrownErrorMessage(squashAtomCommandFailure(failed), m) ??
          gt`Check the connection and try again.`,
      });
    }
    return changes.filter((_, index) => results[index]?._tag === "Failure");
  };
}

const EMPTY_THREAD_GROUPS_ATOM = Atom.make<ReadonlyArray<ThreadGroup>>(Object.freeze([]));
const ZERO_MEMBER_COUNT_ATOM = Atom.make(0);

const visibleThreadsAtom = Atom.make((get) =>
  filterSidebarV2VisibleThreads(
    get(environmentThreadShells.visibleThreadShellsAtom),
    ALL_SIDEBAR_SCOPE,
    get(environmentThreadShells.delegatedUnderParentAtom),
  ),
);

const visibleGroupMemberCountAtom = Atom.family((groupId: string) =>
  Atom.make(
    (get) => get(visibleThreadsAtom).filter((thread) => thread.group?.id === groupId).length,
  ),
);

function ThreadGroupDialog({ request, close }: { request: Request; close: () => void }) {
  const gt = useGT();
  const listedGroups = useAtomValue(
    request.kind === "add"
      ? environmentThreadShells.listedThreadGroupsAtom
      : EMPTY_THREAD_GROUPS_ATOM,
  );
  const memberCount = useAtomValue(
    request.kind === "rename"
      ? visibleGroupMemberCountAtom(request.group.id)
      : ZERO_MEMBER_COUNT_ATOM,
  );
  const [name, setName] = useState(request.kind === "rename" ? request.group.name : "");
  // The heading may miss the icon when a filter hides the member that holds it.
  const [icon, setIcon] = useState<ThreadGroup["icon"] | null>(() =>
    request.kind === "rename"
      ? (request.group.icon ??
        readThreadShells().find(
          (thread) => thread.group?.id === request.group.id && thread.group.icon,
        )?.group?.icon)
      : undefined,
  );
  const [busy, setBusy] = useState(false);
  // A new group is in the list before the reply, but the dialog that makes it must not offer it.
  const [groups, setOfferedGroups] = useState(listedGroups);
  if (!busy && groups !== listedGroups) setOfferedGroups(listedGroups);
  // After a partial failure, retry only the threads that did not move: the moved ones no longer
  // match their snapshot group, so resending them would fail the server's membership check.
  const [pendingThreads, setPendingThreads] = useState(
    request.kind === "add" ? request.threads : [],
  );
  const setGroups = useSetThreadGroups();
  const removing = request.kind === "dissolve";
  const groupName = threadGroupName(name);
  const joinable =
    request.kind === "add"
      ? groups.filter((group) => request.threads.some((thread) => thread.group?.id !== group.id))
      : [];
  const hasTypedName = (group: ThreadGroup) =>
    group.name.toLowerCase() === groupName?.toLowerCase();
  const nameTaken = groups.some(hasTypedName);
  const choices: ReadonlyArray<GroupChoice> = [
    ...rankByName(joinable, groupName ?? "", (group) => group.name),
    ...(groupName === null || nameTaken ? [] : [{ id: CREATE_GROUP, name: groupName }]),
  ];
  const [picked, setPicked] = useState<string | null>(null);
  const suggested = nameTaken ? joinable.find(hasTypedName) : choices[0];
  const choice =
    picked !== null
      ? choices.find(({ id }) => id === picked)
      : groupName === null
        ? undefined
        : suggested;

  const apply = async (target: ThreadGroup | null) => {
    setBusy(true);
    // A rename or ungroup covers every member, including threads a filter or the archive hides.
    const targets =
      request.kind === "add"
        ? pendingThreads
        : readThreadShells().filter((thread) => thread.group?.id === request.group.id);
    const failed = await setGroups(targets.map((thread) => ({ thread, group: target })));
    if (failed.length === 0) {
      close();
      return;
    }
    setPendingThreads(failed.map((change) => change.thread));
    // The threads that moved created the group, so the retry joins it instead of creating it again.
    if (target && failed.length < targets.length) setPicked(target.id);
    setBusy(false);
  };

  const title =
    request.kind === "rename" ? gt`Edit group` : removing ? gt`Ungroup threads` : gt`Add to group`;
  const join = (group: GroupChoice) => {
    if (busy) return;
    void apply(group.id === CREATE_GROUP ? { id: randomUUID(), name: group.name } : group);
  };
  const canSubmit =
    !busy &&
    (removing ||
      (request.kind === "add" ? choice !== undefined : groupName !== null && icon !== null));
  const submit = () => {
    if (busy) return;
    if (removing) return void apply(null);
    if (request.kind === "add") return choice && join(choice);
    if (groupName === null || icon === null) return;
    void apply({ id: request.group.id, name: groupName, ...(icon ? { icon } : {}) });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup className={request.kind === "rename" ? "sm:w-[34rem]" : "sm:max-w-md"}>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <ListTreeIcon className="size-4" />
                {title}
              </span>
            </DialogTitle>
            {removing ? (
              <DialogDescription>
                <T>Threads stay in their current lists.</T>
              </DialogDescription>
            ) : request.kind === "rename" ? (
              <DialogDescription>
                <T>Change the group's name, icon, and color.</T>
              </DialogDescription>
            ) : null}
          </DialogHeader>
          <DialogPanel>
            {request.kind === "rename" ? (
              <Suspense fallback={<div className="h-[34rem]" />}>
                <GroupIconEditor
                  name={name}
                  onNameChange={setName}
                  fallbackName={request.group.name}
                  icon={icon}
                  onIconChange={setIcon}
                  count={memberCount}
                />
              </Suspense>
            ) : removing ? null : (
              <DialogSearchPicker
                autoFocus
                items={choices}
                matches={choices}
                chosen={choice}
                itemKey={({ id }) => id}
                onChoose={({ id }) => setPicked(id)}
                onItemClick={join}
                onSubmit={submit}
                query={name}
                onQueryChange={(next) => {
                  setName(next);
                  setPicked(null);
                }}
                maxLength={80}
                placeholder={gt`Search or create a group`}
                listLabel={title}
                listHeightRem={(joinable.length + 1) * 2 + 0.5}
                renderItem={(group) => (
                  <>
                    {group.id === CREATE_GROUP ? (
                      <PlusIcon className="size-4 shrink-0" />
                    ) : (
                      <ThreadGroupIcon icon={group.icon} className="size-4 shrink-0" />
                    )}
                    <span className="min-w-0 flex-1 truncate" dir={textDirection(group.name)}>
                      {group.id === CREATE_GROUP
                        ? gt`Create “${{ name: group.name }}”`
                        : group.name}
                    </span>
                  </>
                )}
              />
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" className="min-w-0" disabled={!canSubmit}>
              {removing ? (
                title
              ) : request.kind === "rename" ? (
                gt`Save`
              ) : choice === undefined ? (
                gt`Add to group`
              ) : choice.id === CREATE_GROUP ? (
                gt`Create group`
              ) : (
                <span className="truncate">{gt`Add to ${{ group: choice.name }}`}</span>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
