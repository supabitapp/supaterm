import {
  HttpQuotaResponse,
  type UsageLimitSourceSnapshot,
} from "@supaterm/contracts/providerUsageLimits";
import { type ServerSettings, resolveProviderInstanceEnabled } from "@supaterm/contracts/settings";
import { UsageLimitSourceId } from "@supaterm/contracts/usageLimitSourceId";
import type { ProviderInstance } from "@supaterm/provider-core/server/driver";
import { isLocalLoopbackHost } from "@supaterm/shared/hostClassification";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClientError from "effect/http/HttpClientError";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";

const decodeHttpQuotaJson = Schema.decodeUnknownEffect(Schema.fromJsonString(HttpQuotaResponse));
const decodeHttpQuotaResponse = Effect.fn("UsageLimitSources.decodeHttpQuotaResponse")(function* (
  response: HttpClientResponse.HttpClientResponse,
) {
  let bytes = 0;
  const text = yield* response.stream.pipe(
    Stream.mapEffect((chunk) => {
      bytes += chunk.byteLength;
      return bytes > 1024 * 1024
        ? Effect.fail(
            new HttpClientError.DecodeError({
              request: response.request,
              response,
              description: "HTTP quota response exceeds 1 MiB.",
            }),
          )
        : Effect.succeed(chunk);
    }),
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (text, chunk) => text + chunk,
    ),
  );
  return yield* decodeHttpQuotaJson(text);
});

export function readHttpQuota(
  http: HttpClient.HttpClient,
  url: URL,
  managementKey: string,
  timeout = 10_000,
) {
  const request = HttpClientRequest.get(url).pipe(
    HttpClientRequest.setHeader("Accept", "application/json"),
  );
  return http
    .execute(
      managementKey
        ? request.pipe(HttpClientRequest.setHeader("Authorization", `Bearer ${managementKey}`))
        : request,
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(decodeHttpQuotaResponse),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout(timeout),
      Effect.result,
    );
}

function quotaUrl(endpoint: string) {
  const url = URL.parse(endpoint);
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && isLocalLoopbackHost(url.hostname))) ||
    (url.pathname !== "/" && url.pathname !== "/v1")
  )
    return undefined;
  return new URL("/v1/quota", url);
}

export const makeQuotaDiscovery = Effect.gen(function* () {
  const instances = yield* ProviderInstanceRegistry;
  const http = yield* HttpClient.HttpClient;
  const changes = Stream.concat(
    Stream.make(false),
    Stream.fromSubscription(yield* instances.subscribeChanges).pipe(Stream.map(() => true)),
  ).pipe(
    Stream.switchMap((changed) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const candidates = yield* instances.listInstances;
          return Stream.mergeAll(
            [
              changed ? Stream.make(undefined) : Stream.empty,
              ...candidates
                .filter((instance) => instance.enabled && instance.httpQuotaToken)
                .map(({ snapshot }) =>
                  Stream.merge(
                    snapshot.streamChanges,
                    Stream.fromEffect(snapshot.getSnapshot),
                  ).pipe(
                    Stream.map((provider) => provider.auth.endpoint),
                    Stream.changes,
                  ),
                ),
            ],
            { concurrency: "unbounded" },
          );
        }),
      ),
    ),
  );
  const cache = new WeakMap<
    ProviderInstance,
    {
      endpoint: string;
      retryAt: number;
      snapshot?: UsageLimitSourceSnapshot;
    }
  >();
  const read = Effect.fn("QuotaDiscovery.read")(function* (
    settings: ServerSettings,
    now: number,
    mode: "scheduled" | "discovery" | "fresh" = "scheduled",
  ) {
    const configured = Object.values(settings.usageLimitSources);
    const candidates = yield* instances.listInstances;
    const groups = yield* Effect.forEach(
      candidates,
      Effect.fnUntraced(function* (instance): Effect.fn.Return<UsageLimitSourceSnapshot[]> {
        const { instanceId, httpQuotaToken } = instance;
        if (!instance.enabled || !httpQuotaToken) return [];
        const entry = settings.providerInstances[instanceId];
        if (
          entry?.usageAccess !== "allowed" ||
          !resolveProviderInstanceEnabled(entry) ||
          entry.driver !== instance.driverKind
        ) {
          cache.delete(instance);
          return [];
        }
        const provider = yield* instance.snapshot.getSnapshot;
        const endpoint = provider.auth.endpoint;
        const url = endpoint && quotaUrl(endpoint);
        const id = UsageLimitSourceId.make(`auto:${instanceId}`);
        if (
          !url ||
          Object.hasOwn(settings.usageLimitSources, id) ||
          configured.some((source) => {
            const manual = URL.parse(source.url);
            if (!manual) return false;
            if (source.kind === "http") return manual.href === url.href;
            const base = manual.origin + manual.pathname.replace(/(\/management\.html)?\/*$/i, "");
            return endpoint === base || endpoint.startsWith(base + "/");
          })
        ) {
          cache.delete(instance);
          return [];
        }
        const last = cache.get(instance);
        if (last?.endpoint === endpoint) {
          if (mode !== "fresh" && last.retryAt > now) return [];
          if (mode === "discovery" && last.snapshot)
            return [{ ...last.snapshot, label: provider.displayName ?? url.host }];
        }
        const token = yield* httpQuotaToken(endpoint);
        if (!token) {
          cache.delete(instance);
          return [];
        }
        const result = yield* readHttpQuota(http, url, Redacted.value(token), 3000);
        if (result._tag === "Failure") {
          const status = "response" in result.failure ? result.failure.response?.status : undefined;
          cache.set(instance, {
            endpoint,
            retryAt: now + (status === 404 || status === 405 ? 3600000 : 60000),
          });
          return [];
        }
        const snapshot: UsageLimitSourceSnapshot = {
          id,
          kind: "http",
          label: provider.displayName ?? url.host,
          checkedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
          accounts: [],
          quotaAccounts: result.success.accounts.map((account) => ({
            ...account,
            providerInstanceId: instanceId,
          })),
        };
        cache.set(instance, { endpoint, retryAt: now, snapshot });
        return [snapshot];
      }),
      { concurrency: 4 },
    );
    return groups.flat();
  });
  return { read, changes };
});
