import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";

import type { EnvironmentThreadShell } from "./state/models.ts";
import { filterSearchableThreads, threadTitleMatchesQuery } from "./state/threadSearch.ts";

export function scheduledTaskDestinationRows(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  target: {
    readonly environmentId: EnvironmentId | null;
    readonly projectId: string | null;
    readonly current: { readonly id: ThreadId; readonly title: string } | null;
    readonly query: string;
    readonly untitledTitle: string;
    readonly newThreadTitle?: string | undefined;
  },
): ReadonlyArray<{ readonly id: ThreadId | null; readonly title: string }> {
  const others = filterSearchableThreads(threads)
    .filter(
      (thread) =>
        thread.environmentId === target.environmentId &&
        thread.projectId === target.projectId &&
        thread.id !== target.current?.id &&
        threadTitleMatchesQuery(thread.title, target.query),
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((thread) => ({ id: thread.id, title: thread.title.trim() || target.untitledTitle }));
  if (target.current !== null && threadTitleMatchesQuery(target.current.title, target.query)) {
    others.unshift(target.current);
  }
  return target.newThreadTitle !== undefined && !target.query.trim()
    ? [{ id: null, title: target.newThreadTitle }, ...others]
    : others;
}
