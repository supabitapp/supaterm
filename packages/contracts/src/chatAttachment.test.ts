import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ChatAttachment } from "./chatAttachment.ts";

const decodeAttachment = Schema.decodeUnknownEffect(ChatAttachment);

it.effect("tolerates attachment types from newer builds", () =>
  Effect.gen(function* () {
    const attachment = yield* decodeAttachment({
      type: "somethingnew",
      id: "thread-1-00000000-0000-4000-8000-000000000003-glb",
      name: "scene.glb",
      mimeType: "model/gltf-binary",
      sizeBytes: 12,
    });
    assert.strictEqual(attachment.type, "somethingnew");
  }),
);

it.effect("decodes persisted images that carry a retired window capture source", () =>
  Effect.gen(function* () {
    const attachment = yield* decodeAttachment({
      type: "image",
      id: "thread-1-00000000-0000-4000-8000-000000000003-png",
      name: "Finder.png",
      mimeType: "image/png",
      sizeBytes: 12,
      source: {
        kind: "snap-shot",
        capturedAt: "2026-09-08T00:00:00.000Z",
        appName: "Finder",
        windowTitle: "Downloads",
      },
    });
    assert.deepStrictEqual(attachment, {
      type: "image",
      id: "thread-1-00000000-0000-4000-8000-000000000003-png",
      name: "Finder.png",
      mimeType: "image/png",
      sizeBytes: 12,
    });
  }),
);
