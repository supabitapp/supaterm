import {
  GUEST_ATTACHMENT_ROUTE,
  GUEST_COMMAND_OUTPUT_ROUTE,
  GUEST_HISTORY_ROUTE,
  GUEST_ITEM_ROUTE,
  GUEST_MEDIA_ROUTE,
  GUEST_RENDER_ROUTE,
  GUEST_ROUTE_PREFIX,
  GUEST_SHARE_PARAM,
  GUEST_MESSAGE_MAX_ATTACHMENT_BYTES,
  GUEST_MESSAGE_MAX_ATTACHMENTS,
  GUEST_MESSAGE_MAX_LENGTH,
  GUEST_VOICE_MAX_BYTES,
  type GuestTranscription,
  GUEST_SHARE_TTL_MS,
  GuestHoldRequest,
  GuestRedeemRequest,
  GuestRespondRequest,
  GuestStopRequest,
  GuestWithdrawRequest,
  GuestStreamEvent,
  GuestSubmitRequest,
  guestSessionCookieName,
  isProviderSendTurnSupportedImageMimeType,
  OrchestrationV2CommandOutputFrame,
  OrchestrationV2GetTurnItemResult,
  OrchestrationV2ThreadHistoryPage,
} from "@supaterm/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse, Multipart } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { htmlRenderFileName } from "@supaterm/shared/htmlRender";

import { eventStreamResponse } from "../eventStreamResponse.ts";
import { assetFileResponse, downloadContentDisposition } from "../http.ts";
import type { GuestUpload } from "./guestAttachments.ts";
import * as GuestFront from "./guestFront.ts";
import { GuestShareAccessError, GuestShareService } from "./GuestShareService.ts";

const NO_STORE = { "cache-control": "no-store" };
// A file never runs as a page on this origin, whatever its bytes.
const FILE_HEADERS = {
  ...NO_STORE,
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
};

const decodeRedeem = Schema.decodeUnknownEffect(GuestRedeemRequest);
const decodeSubmit = Schema.decodeUnknownEffect(GuestSubmitRequest);
// The owner's thread types hold DateTime values; the JSON codec writes them as strings.
const encodeStreamEvent = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(GuestStreamEvent)),
);
const encodeOutputFrame = Schema.encodeEffect(
  Schema.fromJsonString(OrchestrationV2CommandOutputFrame),
);
const encodeItem = Schema.encodeEffect(Schema.toCodecJson(OrchestrationV2GetTurnItemResult));
const encodeHistoryPage = Schema.encodeEffect(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage));

const errorResponse = (error: GuestShareAccessError) =>
  HttpServerResponse.json(
    { reason: error.reason, message: error.message },
    {
      status:
        error.reason === "invalid" || error.reason === "inactive" || error.reason === "unavailable"
          ? 403
          : error.reason === "empty" ||
              error.reason === "too_many_files" ||
              error.reason === "too_large" ||
              error.reason === "unsupported_file"
            ? 400
            : error.reason === "too_fast"
              ? 429
              : 409,
      headers: NO_STORE,
    },
  );

const badRequest = HttpServerResponse.json(
  { reason: "invalid", message: "The request was not valid." },
  { status: 400, headers: NO_STORE },
);

const sessionFor = (request: HttpServerRequest.HttpServerRequest, shareId: string | null) =>
  shareId === null ? "" : (request.cookies[guestSessionCookieName(shareId)] ?? "");

const requestedShareId = (request: HttpServerRequest.HttpServerRequest) =>
  new URLSearchParams(request.url.split("?", 2)[1] ?? "").get(GUEST_SHARE_PARAM);

/** The session for the share the request names in `?share=`. */
const sessionToken = Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
  sessionFor(request, requestedShareId(request)),
);

/** The `?item=` a per-item route names. */
const itemParam = Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
  new URLSearchParams(request.url.split("?", 2)[1] ?? "").get("item"),
);

// Guest JSON bodies are a name or one action; anyone who can reach the guest address can post them.
const JSON_MAX_BODY_BYTES = 64 * 1024;
// A message's text in UTF-8, and as JSON, where one character can take a six-byte escape.
const MESSAGE_TEXT_MAX_BYTES = GUEST_MESSAGE_MAX_LENGTH * 4;
const MESSAGE_JSON_MAX_BODY_BYTES = GUEST_MESSAGE_MAX_LENGTH * 6 + JSON_MAX_BODY_BYTES;
const readJsonWithin = Effect.fn("GuestHttp.readJson")(function* (maxBytes: number) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  // A declared length over the cap is refused before reading; chunked bodies hit the reader cap.
  if (Number(request.headers["content-length"] ?? "0") > maxBytes) {
    return yield* new GuestShareAccessError({ reason: "too_large" });
  }
  return yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(maxBytes)),
  );
});
const readJson = readJsonWithin(JSON_MAX_BODY_BYTES);

const redeemRoute = HttpRouter.add(
  "POST",
  `${GUEST_ROUTE_PREFIX}/redeem`,
  Effect.gen(function* () {
    const body = yield* readJson.pipe(Effect.flatMap(decodeRedeem), Effect.option);
    if (body._tag === "None") return yield* badRequest;
    const guestShares = yield* GuestShareService;
    return yield* guestShares.redeem(body.value).pipe(
      Effect.flatMap(({ token, shareId }) =>
        HttpServerResponse.empty({ status: 204, headers: NO_STORE }).pipe(
          HttpServerResponse.setCookie(guestSessionCookieName(shareId), token, {
            httpOnly: true,
            secure: true,
            sameSite: "strict",
            path: GUEST_ROUTE_PREFIX,
            maxAge: Duration.millis(GUEST_SHARE_TTL_MS),
          }),
        ),
      ),
      Effect.catchTags({ GuestShareAccessError: errorResponse }),
    );
  }),
);

// The parser stops a request with too many parts or bytes before it reaches the disk; the
// service checks the exact limits and types.
const UPLOAD_LIMITS = Multipart.limitsServices({
  maxParts: GUEST_MESSAGE_MAX_ATTACHMENTS + 4,
  maxFileSize: GUEST_MESSAGE_MAX_ATTACHMENT_BYTES,
  maxFieldSize: MESSAGE_TEXT_MAX_BYTES,
  maxTotalSize: GUEST_MESSAGE_MAX_ATTACHMENT_BYTES + MESSAGE_TEXT_MAX_BYTES + 64 * 1024,
  // By default a JSON part is read as a field, which would drop a guest's `.json` file.
  fieldMimeTypes: [],
});

/** A message as JSON (text only), or as multipart form data with `file` parts. */
const readSubmission = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!request.headers["content-type"]?.startsWith("multipart/form-data")) {
    const body = yield* readJsonWithin(MESSAGE_JSON_MAX_BODY_BYTES).pipe(
      Effect.flatMap(decodeSubmit),
      Effect.option,
    );
    return body._tag === "None" ? null : { fields: body.value, uploads: [] };
  }
  const parts = yield* request.multipart.pipe(
    Effect.provideContext(UPLOAD_LIMITS),
    Effect.mapError(
      (error) =>
        new GuestShareAccessError({
          reason:
            error.reason._tag === "TooManyParts"
              ? "too_many_files"
              : error.reason._tag === "Parse"
                ? "rejected"
                : "too_large",
        }),
    ),
  );
  const text = parts.text ?? "";
  const fields = yield* decodeSubmit({
    shareId: parts.shareId,
    ...(parts.submissionId === undefined ? {} : { submissionId: parts.submissionId }),
    // Form data sends every line break as CRLF; the textarea gave the guest LF.
    text: typeof text === "string" ? text.replaceAll("\r\n", "\n") : text,
  }).pipe(Effect.option);
  if (fields._tag === "None") return null;
  const files = parts.file;
  const uploads: ReadonlyArray<GuestUpload> = Array.isArray(files)
    ? files.filter(Multipart.isPersistedFile).map(({ name, contentType, path }) => ({
        name,
        contentType,
        path,
      }))
    : [];
  return { fields: fields.value, uploads };
});

const submitRoute = HttpRouter.add(
  "POST",
  `${GUEST_ROUTE_PREFIX}/messages`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const guestShares = yield* GuestShareService;
    // The session is checked before the body is read, so only a guest can make the server parse
    // and store up to 10 MB.
    const shareId = requestedShareId(request);
    const session = sessionFor(request, shareId);
    yield* guestShares.check(session);
    const submission = yield* readSubmission;
    if (submission === null || submission.fields.shareId !== shareId) return yield* badRequest;
    yield* guestShares.submit(session, submission.fields, submission.uploads);
    return HttpServerResponse.empty({ status: 204, headers: NO_STORE });
  }).pipe(
    Effect.catchTags({ GuestShareAccessError: errorResponse }),
    // The parser's temporary files are removed once the response is ready.
    Effect.scoped,
  ),
);

const transcribeRoute = HttpRouter.add(
  "POST",
  `${GUEST_ROUTE_PREFIX}/transcribe`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const guestShares = yield* GuestShareService;
    // The session is checked before the recording is read into memory.
    const session = sessionFor(request, requestedShareId(request));
    yield* guestShares.check(session);
    const tooLarge = new GuestShareAccessError({ reason: "voice_unavailable" });
    if (Number(request.headers["content-length"] ?? "0") > GUEST_VOICE_MAX_BYTES) {
      return yield* tooLarge;
    }
    const audio = yield* request.arrayBuffer.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(GUEST_VOICE_MAX_BYTES)),
      Effect.mapError(() => tooLarge),
    );
    const text = yield* guestShares.transcribe(session, new Uint8Array(audio));
    return HttpServerResponse.jsonUnsafe({ text } satisfies GuestTranscription, {
      headers: NO_STORE,
    });
  }).pipe(Effect.catchTags({ GuestShareAccessError: errorResponse })),
);

/**
 * A guest's action on the shared thread: the body names the share the page shows, and the session
 * is the one for the share the request names.
 */
const actionRoute = <Body extends { readonly shareId: string }>(
  name: string,
  schema: Schema.Codec<Body, unknown>,
  act: (
    guestShares: GuestShareService["Service"],
    session: string,
    body: Body,
  ) => Effect.Effect<void, GuestShareAccessError>,
) =>
  HttpRouter.add(
    "POST",
    `${GUEST_ROUTE_PREFIX}/${name}`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const shareId = requestedShareId(request);
      const body = yield* readJson.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
        Effect.option,
      );
      if (body._tag === "None" || body.value.shareId !== shareId) return yield* badRequest;
      const guestShares = yield* GuestShareService;
      yield* act(guestShares, sessionFor(request, shareId), body.value);
      return HttpServerResponse.empty({ status: 204, headers: NO_STORE });
    }).pipe(Effect.catchTags({ GuestShareAccessError: errorResponse })),
  );

const withdrawRoute = actionRoute("withdraw", GuestWithdrawRequest, (guestShares, session, body) =>
  guestShares.withdraw(session, body),
);
const stopRoute = actionRoute("stop", GuestStopRequest, (guestShares, session, body) =>
  guestShares.stop(session, body),
);
const respondRoute = actionRoute("respond", GuestRespondRequest, (guestShares, session, body) =>
  guestShares.respond(session, body),
);
const holdRoute = actionRoute("hold", GuestHoldRequest, (guestShares, session, body) =>
  guestShares.holdQuestion(session, body),
);

const streamRoute = HttpRouter.add(
  "GET",
  `${GUEST_ROUTE_PREFIX}/stream`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = new URLSearchParams(request.url.split("?", 2)[1] ?? "");
    const compactTurnItems = params.get("compactTurnItems") === "1";
    const dedupeBodies = params.get("dedupeBodies") === "1";
    const compactIds = params.get("compactIds") === "1";
    const textDeltas = params.get("textDeltas") === "1";
    const compactItemBodies = params.get("compactItemBodies") === "1";
    const pruneOffWindowMessages = params.get("pruneOffWindowMessages") === "1";
    const guestShares = yield* GuestShareService;
    return yield* guestShares
      .stream(yield* sessionToken, {
        compactTurnItems,
        dedupeBodies,
        compactIds,
        textDeltas,
        compactItemBodies,
        pruneOffWindowMessages,
      })
      .pipe(
        Effect.map((events) => eventStreamResponse(events, encodeStreamEvent)),
        Effect.catchTags({ GuestShareAccessError: errorResponse }),
      );
  }),
);

// Lets a returning guest skip the name form when this browser already joined the share.
const sessionRoute = HttpRouter.add(
  "GET",
  `${GUEST_ROUTE_PREFIX}/session`,
  Effect.gen(function* () {
    const guestShares = yield* GuestShareService;
    return yield* guestShares
      .check(yield* sessionToken)
      .pipe(
        Effect.as(HttpServerResponse.empty({ status: 204, headers: NO_STORE })),
        Effect.catchTags({ GuestShareAccessError: errorResponse }),
      );
  }),
);

// The response carries the asset route's sandbox CSP: the page gets an opaque origin, so its
// scripts cannot send the guest cookie or call these routes as the guest.
const renderRoute = HttpRouter.add(
  "GET",
  GUEST_RENDER_ROUTE,
  Effect.gen(function* () {
    const itemId = yield* itemParam;
    if (!itemId) return yield* badRequest;
    const guestShares = yield* GuestShareService;
    return yield* guestShares.render(yield* sessionToken, itemId).pipe(
      Effect.flatMap(({ path, title }) =>
        assetFileResponse({ path, mimeType: "text/html", fileName: htmlRenderFileName(title) }),
      ),
      // Each load re-checks the share, so a closed, replaced, or expired link stops it at once.
      Effect.map((response) => HttpServerResponse.setHeaders(response, NO_STORE)),
      Effect.catchTags({ GuestShareAccessError: errorResponse }),
    );
  }),
);

const itemRoute = HttpRouter.add(
  "GET",
  GUEST_ITEM_ROUTE,
  Effect.gen(function* () {
    const itemId = yield* itemParam;
    if (!itemId) return yield* badRequest;
    const guestShares = yield* GuestShareService;
    return yield* guestShares.item(yield* sessionToken, itemId).pipe(
      Effect.flatMap((result) =>
        encodeItem(result).pipe(
          Effect.mapError((cause) => new GuestShareAccessError({ reason: "unavailable", cause })),
        ),
      ),
      Effect.map((body) => HttpServerResponse.jsonUnsafe(body, { headers: NO_STORE })),
      Effect.catchTags({ GuestShareAccessError: errorResponse }),
    );
  }),
);

const historyRoute = HttpRouter.add(
  "GET",
  GUEST_HISTORY_ROUTE,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = new URLSearchParams(request.url.split("?", 2)[1] ?? "");
    const cursor = params.get("cursor");
    if (!cursor) return yield* badRequest;
    const compactIds = params.get("compactIds") === "1";
    const compactItemBodies = params.get("compactItemBodies") === "1";
    const guestShares = yield* GuestShareService;
    return yield* guestShares.history(yield* sessionToken, cursor, { compactItemBodies }).pipe(
      Effect.flatMap((page) =>
        encodeHistoryPage(compactIds ? { ...page, idTable: true as const } : page).pipe(
          Effect.mapError((cause) => new GuestShareAccessError({ reason: "unavailable", cause })),
        ),
      ),
      Effect.map((body) => HttpServerResponse.jsonUnsafe(body, { headers: NO_STORE })),
      Effect.catchTags({ GuestShareAccessError: errorResponse }),
    );
  }),
);

// Ends when the command settles; the page closes its EventSource on that last frame, so the
// browser does not reconnect.
const commandOutputRoute = HttpRouter.add(
  "GET",
  GUEST_COMMAND_OUTPUT_ROUTE,
  Effect.gen(function* () {
    const itemId = yield* itemParam;
    if (!itemId) return yield* badRequest;
    const guestShares = yield* GuestShareService;
    return yield* guestShares.commandOutput(yield* sessionToken, itemId).pipe(
      Effect.map((frames) => eventStreamResponse(frames, encodeOutputFrame)),
      Effect.catchTags({ GuestShareAccessError: errorResponse }),
    );
  }),
);

// Images of the four checked types load inline; anything else downloads as bytes, so a guest's
// HTML or SVG never renders as a page on this origin.
const attachmentRoute = HttpRouter.add(
  "GET",
  GUEST_ATTACHMENT_ROUTE,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const attachmentId = new URLSearchParams(request.url.split("?", 2)[1] ?? "").get("id");
    if (!attachmentId) return yield* badRequest;
    const guestShares = yield* GuestShareService;
    return yield* guestShares.attachment(yield* sessionToken, attachmentId).pipe(
      Effect.flatMap(({ path, attachment }) =>
        HttpServerResponse.file(path, {
          headers: {
            ...FILE_HEADERS,
            ...(attachment.type === "image" &&
            isProviderSendTurnSupportedImageMimeType(attachment.mimeType)
              ? { "content-type": attachment.mimeType }
              : {
                  "content-type": "application/octet-stream",
                  "content-disposition": downloadContentDisposition(attachment.name),
                }),
          },
        }),
      ),
      Effect.catchTags({ GuestShareAccessError: errorResponse }),
      Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500, headers: NO_STORE })),
    );
  }),
);

// Only an image an agent reply shows loads; anything else on the host is refused.
const mediaRoute = HttpRouter.add(
  "GET",
  GUEST_MEDIA_ROUTE,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const path = new URLSearchParams(request.url.split("?", 2)[1] ?? "").get("path");
    if (!path) return yield* badRequest;
    const guestShares = yield* GuestShareService;
    return yield* guestShares.media(yield* sessionToken, path).pipe(
      Effect.flatMap(({ path, mimeType }) =>
        HttpServerResponse.file(path, { headers: { ...FILE_HEADERS, "content-type": mimeType } }),
      ),
      Effect.catchTags({ GuestShareAccessError: errorResponse }),
      Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500, headers: NO_STORE })),
    );
  }),
);

/** The routes without the transport guard, for wire tests that have no socket. */
export const layerRoutes = Layer.mergeAll(
  redeemRoute,
  sessionRoute,
  submitRoute,
  transcribeRoute,
  withdrawRoute,
  stopRoute,
  respondRoute,
  holdRoute,
  streamRoute,
  renderRoute,
  itemRoute,
  historyRoute,
  commandOutputRoute,
  attachmentRoute,
  mediaRoute,
);

export const layer = layerRoutes.pipe(Layer.provide(GuestFront.layer));
