import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { countLineBreaks, downloadText } from "./fullFileText";
import { RENDERED_MAX_LINES } from "./largeTextProtocol";

const encoder = new TextEncoder();

const download = (...chunks: Array<Uint8Array>) =>
  downloadText("http://localhost/assets/file.ts").pipe(
    Stream.runLast,
    Effect.map(Option.getOrThrow),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              for (const chunk of chunks) controller.enqueue(chunk.slice());
              controller.close();
            },
          }),
        ),
      ),
    ),
  );

describe("downloadText", () => {
  it.effect("fails on malformed UTF-8 past the first read, which the preview read refuses", () =>
    Effect.gen(function* () {
      const e = encoder.encode("é");
      const split = yield* download(encoder.encode("caf"), e.subarray(0, 1), e.subarray(1));
      expect(split.text).toBe("café");
      const ascii = encoder.encode("one\n");
      expect(
        Exit.isFailure(yield* Effect.exit(download(ascii, new Uint8Array([0xe9, 0x0a])))),
      ).toBe(true);
      expect(Exit.isFailure(yield* Effect.exit(download(ascii, e.subarray(0, 1))))).toBe(true);
    }),
  );

  it.effect("stops at the first text past the lines the main thread can lay out", () =>
    Effect.gen(function* () {
      const file = yield* download(encoder.encode("\n".repeat(RENDERED_MAX_LINES + 10)));
      expect(file.lines).toBeGreaterThan(RENDERED_MAX_LINES);
    }),
  );

  it.effect(
    "reads GBK split across chunks whole, and still refuses other text that is not UTF-8",
    () =>
      Effect.gen(function* () {
        const read = (...chunks: Array<ArrayLike<number>>) =>
          download(...chunks.map((chunk) => Uint8Array.from(chunk)));
        expect((yield* read([0x41, 0xd6], [0xd0, 0xce, 0xc4, 0x0a])).text).toBe("A中文\n");
        expect(Exit.isFailure(yield* Effect.exit(read([0x63, 0x61, 0x66, 0xe9, 0x20, 0x78])))).toBe(
          true,
        );
      }),
  );

  it.effect("keeps the signed asset URL out of spans", () =>
    Effect.gen(function* () {
      const spans: Array<string> = [];
      const tracer = Tracer.make({
        span: (options) => {
          spans.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      yield* download(encoder.encode("text\n")).pipe(Effect.withTracer(tracer));
      expect(spans).toEqual([]);
    }),
  );
});

describe("countLineBreaks", () => {
  it("counts a CRLF split across chunks once", () => {
    expect(countLineBreaks("a\r") + countLineBreaks("\nb\nc", true)).toBe(2);
    expect(countLineBreaks("a\r\nb\rc\n")).toBe(3);
  });
});
