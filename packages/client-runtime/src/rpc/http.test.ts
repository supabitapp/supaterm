import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { readPlainHttpUrl } from "@supaterm/shared/url";

import { environmentEndpointUrl } from "../environment/endpoint.ts";
import {
  layerRemoteHttpClient,
  makeEnvironmentHttpApiGroupClient,
  makeEnvironmentHttpApiUrlBuilder,
} from "./http.ts";

describe("layerRemoteHttpClient", () => {
  it.effect("redacts credential query parameters on HTTP client spans", () => {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    return Effect.gen(function* () {
      yield* HttpClient.get("https://example.com/ws?wsTicket=secret&clientOs=linux&code=abc");
      const span = spans.find((candidate) => candidate.kind === "client")!;
      expect(span.attributes.get("url.full")).toBe(
        "https://example.com/ws?wsTicket=REDACTED&clientOs=linux&code=REDACTED",
      );
      expect(span.attributes.get("url.query")).toBe(
        "wsTicket=REDACTED&clientOs=linux&code=REDACTED",
      );
    }).pipe(
      Effect.provide(layerRemoteHttpClient(async () => new Response("ok"))),
      Effect.withTracer(tracer),
    );
  });
});

const recordingClient = (requested: Array<string>) =>
  HttpClient.make((request, url) => {
    requested.push(url.toString());
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 503 })));
  });

const metadataClient = (httpClient: HttpClient.HttpClient, httpBaseUrl: string) =>
  makeEnvironmentHttpApiGroupClient(httpBaseUrl, "metadata").pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
  );

describe("environment HTTP API clients", () => {
  it.effect("are reused per HTTP client and origin, and send through their own", () =>
    Effect.gen(function* () {
      const toFirst: Array<string> = [];
      const toSecond: Array<string> = [];
      const first = recordingClient(toFirst);
      const second = recordingClient(toSecond);

      const client = yield* metadataClient(first, "https://a.test/some/path");
      expect(yield* metadataClient(first, "https://a.test/")).toBe(client);

      yield* Effect.ignore((yield* metadataClient(first, "https://b.test/")).descriptor());
      yield* Effect.ignore((yield* metadataClient(second, "https://a.test/")).descriptor());
      expect(toFirst).toEqual(["https://b.test/.well-known/supaterm/environment"]);
      expect(toSecond).toEqual(["https://a.test/.well-known/supaterm/environment"]);

      expect(makeEnvironmentHttpApiUrlBuilder("https://a.test/x")).toBe(
        makeEnvironmentHttpApiUrlBuilder("https://a.test/"),
      );
      expect(makeEnvironmentHttpApiUrlBuilder("https://b.test/").metadata.descriptor()).toBe(
        "https://b.test/.well-known/supaterm/environment",
      );
    }),
  );

  it("reads plain addresses without URL exactly as URL does, and leaves it the rest", () => {
    const plain = [
      "http://100.64.0.7:3773",
      "http://100.64.0.7:80/path",
      "https://machine.tail-net.ts.net:443/",
      "https://machine.ts.net:80?query",
      "https://machine.ts.net:8443#@other",
      "http://localhost:65535/ trailing",
    ];
    for (const value of plain) {
      const { hostname, origin } = new URL(value);
      expect(readPlainHttpUrl(value), value).toEqual({ hostname, origin });
    }
    const special = [
      "http://127.1/",
      "http://010.0.0.1/",
      "http://256.0.0.1/",
      "http://host.0x7f/",
      "http://[::1]:3773/",
      "https://user:secret@host.test/",
      "https://host.test\\path",
      "https://HOST.test/",
      "https://xn--a.test/",
      "https://h\tost.test/",
      " https://host.test/",
      "http://host.test:65536/",
      "http://host.test:0080/",
      "ws://host.test/",
      "not a url",
    ];
    for (const value of special) expect(readPlainHttpUrl(value), value).toBeNull();
  });

  it("puts a path on an address exactly as URL does", () => {
    for (const base of [
      "https://host.test",
      "http://100.64.0.7:3773/base?a=1#b",
      "http://[::1]/",
    ]) {
      for (const pathname of [
        "/oauth/token",
        "/.well-known/supaterm/environment",
        "/a/../b c/",
        "x",
      ]) {
        const url = new URL(base);
        url.pathname = pathname;
        url.search = "";
        url.hash = "";
        expect(environmentEndpointUrl(base, pathname)).toBe(url.toString());
      }
    }
  });
});
