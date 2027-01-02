import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadFamily,
  OrchestrationV2ThreadShell,
} from "@supaterm/contracts/orchestrationV2";
import { mSource } from "gt-i18n";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { createCaptainDeletionNote } from "./captainDeletion.ts";

const environmentId = EnvironmentId.make("desk");
const captain = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });
const worker = (id: string, creationSource = "mcp") =>
  ({
    id: ThreadId.make(id),
    creationSource,
    lineage: { relationshipToParent: "subagent" },
  }) as unknown as OrchestrationV2ThreadShell;

it("says how many threads go with the captains that are deleted", async () => {
  const workers: Record<string, ReadonlyArray<OrchestrationV2ThreadShell>> = {
    release: [worker("notes"), worker("tag"), worker("native", "provider")],
    nested: [worker("tag")],
    idle: [],
    unread: [worker("notes")],
  };
  const settled = AsyncResult.success<OrchestrationV2ThreadFamily, string>({
    snapshotSequence: 1,
    threads: [],
  });
  const unread = AsyncResult.failure<OrchestrationV2ThreadFamily, string>(Cause.fail("offline"));
  const note = createCaptainDeletionNote({
    registry: AtomRegistry.make(),
    families: {
      familyAtom: (_environmentId, threadId) => Atom.make(threadId === "unread" ? unread : settled),
      readWithFamily: async (_registry, _environmentId, _threadId, read) => read(),
    },
    descendantSubagentsAtom: ({ threadId }) => Atom.make(workers[threadId] ?? []),
  });

  expect(await note([captain("release")], mSource)).toBe(
    "2 threads that this captain runs are deleted with it.",
  );
  // A thread that two of them lead to counts once, and one the question names already never does.
  expect(await note([captain("release"), captain("nested")], mSource)).toBe(
    "2 threads that these captains run are deleted with them.",
  );
  expect(await note([captain("release")], mSource, (thread) => thread.id === "tag")).toBe(
    "1 thread that this captain runs is deleted with it.",
  );
  expect(await note([captain("idle")], mSource)).toBeNull();
  // Without the whole family the number would be too low.
  expect(await note([captain("unread")], mSource)).toBe(
    "Every thread that this captain runs is deleted with it.",
  );
});
