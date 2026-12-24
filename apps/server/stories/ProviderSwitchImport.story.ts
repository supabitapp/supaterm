import { assert, describe, it } from "@effect/vitest";
import { EventId, ProjectId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@supaterm/contracts/orchestrationV2";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import * as DateTime from "effect/DateTime";

import { applyToProjection, emptyProjection } from "../src/orchestration-v2/ProjectionStore.ts";
import { importedMessageEvents } from "../src/orchestration-v2/importedHistory.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

describe("Provider switch with imported history", () => {
  const threadId = Thread.ref("provider-switch-import");
  const codexModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
  const claudeModel = { instanceId: ProviderInstanceId.make("claude"), model: "claude-sonnet-4-6" };
  const createdAt = "1970-01-01T00:00:00.000Z";
  const at = DateTime.makeUnsafe(createdAt);
  const messages = [
    { role: "user", text: "Remember that the imported release marker is violet." },
    { role: "assistant", text: "I will remember violet." },
  ] as const;
  const story = Story.make({
    name: "provider-switch-import",
    defaultModel: codexModel,
    providers: { codex: { driver: "codex" }, claude: { driver: "claudeAgent" } },
    seedEvents: [
      {
        id: EventId.make("event:provider-switch:imported:created"),
        type: "thread.created",
        threadId,
        providerInstanceId: codexModel.instanceId,
        occurredAt: at,
        payload: {
          createdBy: "system",
          creationSource: "server",
          id: threadId,
          projectId: ProjectId.make("project:provider-switch-import"),
          title: "Imported thread",
          providerInstanceId: codexModel.instanceId,
          modelSelection: codexModel,
          runtimeMode: "full-access",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          historyOrigin: "v1_import",
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: at,
          updatedAt: at,
          archivedAt: null,
          doneOverride: null,
          doneAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      },
      ...messages.flatMap((message, index) =>
        importedMessageEvents({
          prefix: "provider-switch-import",
          threadId,
          index,
          message: { ...message, createdAt },
        }),
      ),
    ],
  });
  const { codex, claude } = story.providers;

  it.effect.each(["queued", "immediate"] as const)(
    "reissues imported context for the %s switch when the first provider fails",
    (mode) => {
      let attempts: OrchestrationV2ThreadProjection["attempts"];
      const failed = Story.emit(Provider.turnFailed(threadId, { message: "Provider failed" }));
      const prompt = "What was the imported release marker?";
      const options = { modelSelection: claudeModel };
      return story(
        Story.when(Thread.send(threadId, "First provider attempt")),
        Story.turnStarts(threadId, /First provider attempt/, { provider: codex }),
        ...(mode === "queued"
          ? [
              Story.when(Thread.queue(threadId, prompt, options)),
              Story.runs(threadId, ["running", "queued"]),
              Story.projection(threadId, (p) => {
                assert.deepEqual(
                  p.contextHandoffs.map((h) => h.targetRunId),
                  [p.runs[0]?.id],
                );
              }),
              failed,
            ]
          : [failed, Story.when(Thread.send(threadId, prompt, options))]),
        Story.call(codex.unloadThread, { threadId }),
        Story.succeed(codex.unloadThread),
        Story.turnStarts(
          threadId,
          /^(?=.*Context handoff \(manual_context\):)(?=.*imported release marker is violet)(?=.*I will remember violet)(?=.*First provider attempt)(?=.*What was the imported release marker)/s,
          { provider: claude },
        ),
        Story.emit(Provider.turnCompleted(threadId)),
        Story.runs(threadId, ["failed", "completed"]),
        Story.projection(threadId, (p) => {
          assert.sameDeepMembers(
            p.contextHandoffs.map((h) => [h.targetRunId, h.strategy, h.status]),
            [
              [p.runs[0]?.id, "manual_context", "ready"],
              [p.runs[1]?.id, "manual_context", "ready"],
              [p.runs[1]?.id, "full_thread_summary", "ready"],
            ],
          );
          const recovery = p.contextHandoffs.find((h) => h.id === p.runs[1]?.contextHandoffId);
          assert.equal(recovery?.strategy, "full_thread_summary");
          assert.include(recovery?.summaryText ?? "", "First provider attempt");
          attempts = p.attempts;
          for (const attempt of attempts) {
            const nativeId = p.providerThreads.find((t) => t.id === attempt.providerThreadId)
              ?.nativeThreadRef?.nativeId;
            assert.isDefined(nativeId);
            assert.equal(attempt.nativeThreadId, nativeId);
          }
          if (mode === "queued") {
            const item = p.turnItems.find((i) => i.type === "handoff" && i.runId === p.runs[1]?.id);
            assert.equal(item?.type === "handoff" ? item.contextHandoffId : null, recovery?.id);
          }
        }),
        Story.events(threadId, ([created, ...events]) => {
          if (created?.type !== "thread.created") assert.fail("Missing imported thread");
          const replay = events.reduce(applyToProjection, emptyProjection(created));
          assert.deepEqual(replay.attempts, attempts);
        }),
      );
    },
  );
});
