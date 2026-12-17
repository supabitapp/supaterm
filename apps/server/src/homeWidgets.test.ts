import { assert, it } from "@effect/vitest";
import { ThreadId } from "@supaterm/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";

import * as HomeWidgets from "./homeWidgets.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as ServerSettings from "./serverSettings.ts";

const layer = (homeWidgetsEnabled = false) =>
  HomeWidgets.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Sqlite.layerMemory,
        NodeCrypto.layerSecureRandom,
        ServerSettings.layerTest({ homeWidgetsEnabled }),
      ),
    ),
  );

it.effect(
  "Labs controls existing subscriptions and direct calls without losing saved widgets",
  () =>
    Effect.gen(function* () {
      const settings = yield* ServerSettings.ServerSettingsService;
      const widgets = yield* HomeWidgets.HomeWidgetService;
      const content = {
        title: "Budget",
        elements: [{ type: "live", source: "spendingToday" }],
      } as const;
      const pull = yield* Stream.toPull(widgets.subscribeList());
      assert.deepStrictEqual(yield* pull, [{ widgets: [] }]);
      yield* Effect.flip(widgets.set({ content }));
      yield* settings.updateSettings({ homeWidgetsEnabled: true });
      assert.deepStrictEqual(yield* pull, [{ widgets: [] }]);
      const saved = yield* widgets.set({ content });
      assert.deepStrictEqual(yield* pull, [{ widgets: [saved] }]);
      yield* settings.updateSettings({ homeWidgetsEnabled: false });
      assert.deepStrictEqual(yield* pull, [{ widgets: [] }]);
      yield* Effect.flip(widgets.list());
      yield* Effect.flip(widgets.set({ id: saved.id, content }));
      yield* Effect.flip(widgets.delete(saved.id));
      yield* settings.updateSettings({ homeWidgetsEnabled: true });
      assert.deepStrictEqual(yield* pull, [{ widgets: [saved] }]);
    }).pipe(Effect.provide(layer())),
);

it.layer(layer(true))("HomeWidgetService", (it) => {
  it.effect("creates, updates, streams and deletes widgets", () =>
    Effect.gen(function* () {
      const widgets = yield* HomeWidgets.HomeWidgetService;
      const subscribed = yield* Deferred.make<void>();
      const lists = yield* widgets.subscribeList().pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.map(({ widgets }) => widgets.map((widget) => widget.title)),
        Stream.takeUntil((titles) => titles.includes("Open PRs")),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);

      const threadId = ThreadId.make("thread-1");
      const created = yield* widgets.set({
        content: { title: "PRs", elements: [{ type: "text", text: "3", style: "metric" }] },
        threadId,
      });
      assert.strictEqual(created.threadId, threadId);

      const updated = yield* widgets.set({
        id: created.id,
        threadId: ThreadId.make("scheduled-run"),
        content: {
          title: "Open PRs",
          elements: [{ type: "gauge", label: "Passing", value: 0.5, valueText: "1 of 2" }],
        },
      });
      assert.strictEqual(updated.id, created.id);
      assert.strictEqual(updated.threadId, threadId);
      assert.deepStrictEqual(updated.elements, [
        { type: "gauge", label: "Passing", value: 0.5, valueText: "1 of 2" },
      ]);

      const seen = yield* Fiber.join(lists);
      assert.deepStrictEqual(seen.at(-1), ["Open PRs"]);

      yield* widgets.delete(created.id);
      assert.deepStrictEqual((yield* widgets.list()).widgets, []);

      const missing = yield* widgets
        .set({
          id: created.id,
          content: { title: "Gone", elements: [{ type: "text", text: "x" }] },
        })
        .pipe(Effect.flip);
      assert.include(missing.message, "supaterm_widget_list");
    }),
  );

  it.effect("rejects oversized UTF-8 content without overwriting a live binding", () =>
    Effect.gen(function* () {
      const service = yield* HomeWidgets.HomeWidgetService;
      const widget = yield* service.set({
        content: { title: "Budget", elements: [{ type: "live", source: "spendingToday" }] },
      });
      const error = yield* Effect.flip(
        service.set({
          id: widget.id,
          content: {
            title: "Budget",
            elements: Array.from({ length: 8 }, () => ({
              type: "text" as const,
              text: "界".repeat(200),
            })),
          },
        }),
      );
      assert.include(error.message, "4 KiB");
      assert.deepStrictEqual((yield* service.list()).widgets, [widget]);
    }),
  );
});
