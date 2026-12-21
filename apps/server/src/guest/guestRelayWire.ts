import type * as NodeNet from "node:net";
import {
  GUEST_MESSAGE_MAX_ATTACHMENT_BYTES,
  GUEST_MESSAGE_MAX_LENGTH,
  GuestRelayFrame,
  type GuestShareId,
  GuestStreamEvent,
  OrchestrationV2GetTurnItemResult,
  OrchestrationV2ThreadHistoryPage,
} from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { GuestSession } from "./guestCredentials.ts";
import type { GuestShareService } from "./GuestShareService.ts";
import { inlineGuestAttachment } from "./guestView.ts";

/** What a guest can reach over a relay link. */
export type GuestOperations = Pick<
  GuestShareService["Service"],
  | "join"
  | "check"
  | "admit"
  | "stream"
  | "commandOutput"
  | "history"
  | "item"
  | "stop"
  | "respond"
  | "holdQuestion"
  | "submit"
  | "transcribe"
  | "attachment"
  | "media"
>;

const decodeHeader = Schema.decodeUnknownEffect(Schema.fromJsonString(GuestRelayFrame));
const encodeEvent = Schema.encodeEffect(Schema.toCodecJson(GuestStreamEvent));
const encodeDetail = Schema.encodeEffect(Schema.toCodecJson(OrchestrationV2GetTurnItemResult));
const encodeHistory = Schema.encodeEffect(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage));

class GuestIoError extends Schema.TaggedError<GuestIoError>()("GuestIoError", {
  cause: Schema.Defect(),
}) {}
const io = <T>(work: () => Promise<T>) =>
  Effect.tryPromise({ try: work, catch: (cause) => new GuestIoError({ cause }) });
function readRequest(socket: NodeNet.Socket) {
  const chunks = socket.iterator({ destroyOnReturn: false });
  let pending: Buffer = Buffer.alloc(0);
  const next = async () => {
    const chunk = await chunks.next();
    if (chunk.done || !Buffer.isBuffer(chunk.value)) throw new Error("Incomplete guest request");
    return chunk.value;
  };
  const header = io(async () => {
    const parts: Buffer[] = [];
    let size = 0;
    while (true) {
      const chunk = await next();
      const end = chunk.indexOf(10);
      const part = end < 0 ? chunk : chunk.subarray(0, end);
      size += part.length;
      if (size > GUEST_MESSAGE_MAX_LENGTH * 6 + 65536) throw new Error("Guest request too large");
      parts.push(part);
      if (end >= 0) {
        pending = chunk.subarray(end + 1);
        return Buffer.concat(parts).toString("utf8");
      }
    }
  }).pipe(Effect.flatMap(decodeHeader));
  /** The next `size` bytes of the body, as they arrive. */
  const body = (size: number) => {
    let left = size;
    return Stream.fromAsyncIterable(
      (async function* () {
        while (left > 0) {
          if (!pending.length) pending = await next();
          const chunk = pending.subarray(0, left);
          pending = pending.subarray(chunk.length);
          left -= chunk.length;
          yield chunk;
        }
      })(),
      (cause) => new GuestIoError({ cause }),
    );
  };
  return { header, body };
}

export const serveGuestStream = Effect.fn("GuestRelay.serveStream")(function* (
  service: GuestOperations,
  socket: NodeNet.Socket,
  relayShareId: GuestShareId,
) {
  socket.setTimeout(15000, () => socket.destroy());
  const fs = yield* FileSystem.FileSystem;
  const { header, body } = readRequest(socket);
  const write = (data: Uint8Array | string) =>
    io(
      () =>
        new Promise<void>((resolve, reject) => {
          socket.write(data, (error) => (error ? reject(error) : resolve()));
        }),
    );
  const line = (value: unknown) => write(JSON.stringify(value) + "\n");
  const ok = (data: unknown = null) => line({ ok: true, data });
  const respond = Effect.gen(function* () {
    const { session: token = "", request: req } = yield* header;
    if (req.op === "join") return yield* ok(yield* service.join(req.body, relayShareId));
    const session: GuestSession = { token, relayShareId };
    if (req.op === "session") yield* service.check(session);
    if (req.op === "messages" || req.op === "transcribe") yield* service.admit(session);
    socket.setTimeout(0);
    if (req.op === "stream" || req.op === "command-output") socket.resume();
    switch (req.op) {
      case "session":
        return yield* ok();
      case "stream": {
        const events = yield* service.stream(session, {
          compactTurnItems: true,
          dedupeBodies: true,
          compactIds: true,
          textDeltas: true,
          compactItemBodies: true,
          pruneOffWindowMessages: true,
        });
        yield* ok();
        return yield* Stream.runForEach(events, (event) =>
          encodeEvent(event).pipe(Effect.flatMap(line)),
        );
      }
      case "command-output": {
        const frames = yield* service.commandOutput(session, req.id);
        yield* ok();
        return yield* Stream.runForEach(frames, line);
      }
      case "history":
        return yield* ok(
          yield* encodeHistory(
            yield* service.history(session, req.cursor, {
              compactItemBodies: true,
              compactIds: true,
            }),
          ),
        );
      case "item":
        return yield* ok(yield* encodeDetail(yield* service.item(session, req.id)));
      case "stop":
        yield* service.stop(session, req.body);
        break;
      case "respond":
        yield* service.respond(session, req.body);
        break;
      case "hold":
        yield* service.holdQuestion(session, req.body);
        break;
      case "messages": {
        if (
          req.files.reduce((sum, file) => sum + file.size, 0) > GUEST_MESSAGE_MAX_ATTACHMENT_BYTES
        )
          return yield* line({ ok: false, reason: "too_large" });
        const uploads = yield* Effect.forEach(req.files, (file) =>
          Effect.gen(function* () {
            const path = yield* fs.makeTempFileScoped();
            yield* Stream.run(body(file.size), fs.sink(path)).pipe(Effect.timeout("60 seconds"));
            return { path, name: file.name, contentType: file.contentType };
          }),
        );
        yield* service.submit(session, req.body, uploads);
        break;
      }
      case "transcribe":
        return yield* ok({
          text: yield* service.transcribe(
            session,
            Buffer.concat(
              yield* Stream.runCollect(body(req.size)).pipe(Effect.timeout("60 seconds")),
            ),
          ),
        });
      case "attachment":
      case "media": {
        const file =
          req.op === "media"
            ? yield* service.media(session, req.path)
            : yield* service.attachment(session, req.id);
        const mime =
          "attachment" in file
            ? inlineGuestAttachment(file.attachment)
              ? file.attachment.mimeType
              : "application/octet-stream"
            : file.mimeType;
        const stat = yield* fs.stat(file.path);
        yield* ok({
          size: Number(stat.size),
          mime,
        });
        return yield* Stream.runForEach(fs.stream(file.path), write);
      }
    }
    return yield* ok();
  });
  yield* respond.pipe(
    Effect.catchTags({
      GuestShareAccessError: (error) =>
        line({ ok: false, reason: error.reason, message: error.message }),
    }),
    Effect.scoped,
    Effect.matchCauseEffect({
      onFailure: () => Effect.sync(() => socket.destroy()),
      // Closing with part of an upload unread would drop the reply on its way out, so the helper
      // closes once it has the reply. The timeout covers one that never does.
      onSuccess: () =>
        Effect.sync(() => {
          socket.setTimeout(15000);
          socket.end();
          socket.resume();
        }),
    }),
    Effect.asVoid,
  );
});
