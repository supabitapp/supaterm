import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  listedThreadGroups,
  threadGroupEditTargets,
  threadGroupName,
} from "@supaterm/client-runtime/state/thread-groups";
import type { ThreadGroup } from "@supaterm/contracts";
import { msg, part, plural, getMessages, type M } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";

type Thread = EnvironmentThreadShell;
type GroupChange = { readonly thread: Thread; readonly group: ThreadGroup | null };

function liveThreads(): ReadonlyArray<Thread> {
  return appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
}

function liveThread(thread: Thread): Thread {
  return (
    liveThreads().find(
      (row) => row.id === thread.id && row.environmentId === thread.environmentId,
    ) ?? thread
  );
}

function canChange(threads: ReadonlyArray<Thread>, m: M): boolean {
  const permissions = appAtomRegistry.get(threadRowPermissionsAtom);
  if (threads.every((thread) => permissions.get(thread.environmentId)?.canGroupThreads))
    return true;
  Dialog.alert(m(msg("Could not update group")), m(msg("This connection cannot change threads.")));
  return false;
}

async function setThreadGroups(changes: ReadonlyArray<GroupChange>) {
  const m = await getMessages();
  if (
    !canChange(
      changes.map(({ thread }) => thread),
      m,
    )
  )
    return;
  const results = await Promise.all(
    changes.map(({ thread, group }) =>
      runAtomCommand(
        appAtomRegistry,
        threadEnvironment.setGroup,
        {
          environmentId: thread.environmentId,
          input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
        },
        { reportFailure: false },
      ),
    ),
  );
  const failures = results.flatMap((result) => (result._tag === "Failure" ? [result] : []));
  if (failures.length === 0) return;
  const count = failures.length;
  const error = squashAtomCommandFailure(failures[0]!);
  Dialog.alert(
    count === results.length
      ? m(msg("Could not update group"))
      : m(
          msg`${plural(
            { count },
            {
              one: part`${{ count }} thread could not be updated`,
              other: part`${{ count }} threads could not be updated`,
            },
          )}`,
        ),
    thrownErrorMessage(error, m) ?? m(msg("Check the connection and try again.")),
  );
}

export function joinThreadGroup(input: Thread, group: ThreadGroup) {
  const thread = liveThread(input);
  if (thread.group?.id === group.id) return;
  void setThreadGroups([{ thread, group }]);
}

export function removeThreadFromGroup(input: Thread) {
  const thread = liveThread(input);
  if (!thread.group) return;
  void setThreadGroups([{ thread, group: null }]);
}

export function addThreadToNewGroup(input: Thread, m: M) {
  const thread = liveThread(input);
  if (!canChange([thread], m)) return;
  Dialog.prompt({
    title: m(msg("New group")),
    message: m(msg("Threads in a group list together, also across projects and machines.")),
    placeholder: m(msg("Group name")),
    initialValue: "",
    confirmText: m(msg({ context: "verb, creates a thread group" })`Create`),
    onConfirm: (value) => {
      const name = threadGroupName(value);
      if (name === null) return;
      const group = listedThreadGroups(liveThreads()).find(
        (listed) => listed.name.toLowerCase() === name.toLowerCase(),
      ) ?? { id: uuidv4(), name };
      if (thread.group?.id === group.id) return;
      void setThreadGroups([{ thread, group }]);
    },
  });
}

export function renameThreadGroup(group: ThreadGroup, m: M) {
  if (!canChange(threadGroupEditTargets(liveThreads(), group.id), m)) return;
  Dialog.prompt({
    title: m(msg("Rename group")),
    initialValue: group.name,
    confirmText: m(msg({ context: "verb, confirms renaming a thread" })`Rename`),
    onConfirm: (value) => {
      const name = threadGroupName(value);
      if (name === null) return;
      const members = threadGroupEditTargets(liveThreads(), group.id);
      const icon = members.find((thread) => thread.group?.icon)?.group?.icon;
      const targets = members.filter((thread) => thread.group?.name !== name);
      if (targets.length === 0) return;
      void setThreadGroups(
        targets.map((thread) => ({
          thread,
          group: { id: group.id, name, ...(icon ? { icon } : {}) },
        })),
      );
    },
  });
}

export function ungroupThreadGroup(group: ThreadGroup, m: M) {
  if (!canChange(threadGroupEditTargets(liveThreads(), group.id), m)) return;
  Dialog.confirm({
    title: m(msg`Ungroup ${{ name: group.name }}?`),
    message: m(msg("Threads stay in their current lists.")),
    confirmText: m(msg("Ungroup threads")),
    onConfirm: () => {
      const targets = threadGroupEditTargets(liveThreads(), group.id);
      void setThreadGroups(targets.map((thread) => ({ thread, group: null })));
    },
  });
}
