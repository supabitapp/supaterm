import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2CaptainDeletion } from "@supaterm/contracts/orchestrationV2";
import { mSource } from "gt-i18n";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { createCaptainDeletionNote } from "./captainDeletion.ts";

const desk = EnvironmentId.make("desk");
const box = EnvironmentId.make("box");
const thread = (environmentId: EnvironmentId, id: string) => ({
  environmentId,
  threadId: ThreadId.make(id),
});
const project = (environmentId: EnvironmentId) => ({
  environmentId,
  projectId: ProjectId.make("app"),
});

/** A note whose machines answer with `answers`; one without an answer is offline. */
function setup(answers: Record<string, OrchestrationV2CaptainDeletion>) {
  const asked: Array<unknown> = [];
  const note = createCaptainDeletionNote({
    registry: AtomRegistry.make(),
    captainDeletion: {
      label: "captain-deletion",
      run: (_registry, request) => {
        asked.push(request);
        const answer = answers[request.environmentId];
        return answer === undefined ? Effect.fail("offline") : Effect.succeed(answer);
      },
    },
  });
  return { note, asked };
}

it("says how many threads the server deletes with these captains", async () => {
  const one = setup({ desk: { threads: 2 } });
  const threads = [thread(desk, "release"), thread(desk, "notes")];
  expect(await one.note({ threads, captains: 1 }, mSource)).toBe(
    "2 threads that this captain runs are deleted with it.",
  );
  // The server leaves out the threads that the question names already.
  expect(one.asked).toEqual([
    { environmentId: desk, input: { threadIds: ["release", "notes"], projectIds: [] } },
  ]);

  const both = setup({ desk: { threads: 1 }, box: { threads: 2 } });
  const captains = [thread(desk, "release"), thread(box, "docs")];
  expect(await both.note({ threads: captains, captains: 2 }, mSource)).toBe(
    "3 threads that these captains run are deleted with them.",
  );
  const idle = setup({ desk: { threads: 0 } });
  expect(await idle.note({ threads, captains: 1 }, mSource)).toBeNull();
});

it("asks about a project whose captains this client does not know", async () => {
  const { note, asked } = setup({ desk: { threads: 1 }, box: { threads: 1 } });
  expect(await note({ projects: [project(desk)], captains: 0 }, mSource)).toBe(
    "1 thread that a captain runs is deleted too.",
  );
  expect(asked).toEqual([{ environmentId: desk, input: { threadIds: [], projectIds: ["app"] } }]);
  expect(await note({ projects: [project(desk), project(box)], captains: 1 }, mSource)).toBe(
    "2 threads that captains run are deleted too.",
  );
});

it("gives no number when a machine does not answer, and asks nothing without a captain", async () => {
  const { note, asked } = setup({});
  expect(await note({ threads: [thread(desk, "fix")], captains: 0 }, mSource)).toBeNull();
  expect(asked).toEqual([]);
  expect(await note({ threads: [thread(desk, "release")], captains: 1 }, mSource)).toBe(
    "Every thread that this captain runs is deleted with it.",
  );
  expect(await note({ projects: [project(desk)], captains: 2 }, mSource)).toBe(
    "Every thread that these captains run is deleted with them.",
  );
  expect(await note({ projects: [project(desk)], captains: 0 }, mSource)).toBeNull();
});
