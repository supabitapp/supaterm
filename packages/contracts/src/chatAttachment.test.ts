import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ChatAttachment,
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "./chatAttachment.ts";

const decodeAttachment = Schema.decodeUnknownEffect(ChatAttachment);
const encodeAttachment = Schema.encodeEffect(ChatAttachment);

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

it.effect("writes a file past the usual cap in a form older readers accept", () =>
  Effect.gen(function* () {
    const sizeBytes = 300 * 1024 * 1024;
    const file = {
      type: "file" as const,
      id: "thread-1-00000000-0000-4000-8000-000000000004-mp4",
      name: "recording.mp4",
      mimeType: "video/mp4",
      sizeBytes,
    };
    const wire = yield* encodeAttachment(file);
    // Older readers reject the whole thread when `sizeBytes` is past the cap they know.
    assert.deepStrictEqual(wire, {
      ...file,
      sizeBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES,
      fullSizeBytes: sizeBytes,
    });
    assert.deepStrictEqual(yield* decodeAttachment(wire), file);
  }),
);

it("counts only inline images toward the 80 MiB image limit", () => {
  const attachments = (type: "file" | "image", count: number, sizeBytes: number) =>
    Array.from({ length: count }, () => ({ type, mimeType: "image/png", sizeBytes }));
  const inlineImages = attachments("image", 8, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);

  assert.isUndefined(
    getProviderAttachmentLimitError([...inlineImages, ...attachments("file", 2, 45 * 1024 * 1024)]),
  );
  assert.isDefined(
    getProviderAttachmentLimitError([...inlineImages, ...attachments("image", 1, 1)]),
  );
});
