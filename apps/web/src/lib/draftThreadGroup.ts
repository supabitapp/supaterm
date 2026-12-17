import type { EnvironmentId, ThreadGroup } from "@supaterm/contracts";

import { readEnvironmentThreadGroupsEnabled, readThreadShells } from "../state/entities";
import { randomUUID } from "./utils";

/**
 * The group a draft's first send starts its threads in: the draft's group under its current
 * name, else a new group named `newGroupTitle` when one is given. Undefined when the machine it
 * sends to has Thread groups off.
 */
export function draftSendGroup(
  group: ThreadGroup | undefined,
  environmentId: EnvironmentId,
  newGroupTitle: string | null,
): ThreadGroup | undefined {
  if (!readEnvironmentThreadGroupsEnabled(environmentId)) return undefined;
  if (!group) {
    return newGroupTitle === null ? undefined : { id: randomUUID(), name: newGroupTitle };
  }
  const copies = readThreadShells().flatMap((thread) =>
    thread.group?.id === group.id ? [thread.group] : [],
  );
  return copies.find((copy) => copy.icon) ?? copies[0] ?? group;
}
