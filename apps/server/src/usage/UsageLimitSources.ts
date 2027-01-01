import type { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import {
  UsageLimitSourceError,
  type UsageLimitSourceConsumeResetCreditInput,
  type ProviderConsumeResetCreditResult,
  type UsageLimitSourceSnapshot,
} from "@supaterm/contracts/providerUsageLimits";
import {
  DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL,
  UsageLimitSourceConfig,
  type ServerSettings,
} from "@supaterm/contracts/settings";
import { settingsSecretLiteral } from "@supaterm/contracts/settingsSecretValue";
import type { UsageLimitSourceId } from "@supaterm/contracts/usageLimitSourceId";
import { resolveServerBackgroundActivitySettings } from "@supaterm/shared/backgroundActivitySettings";
import {
  endpointHubs,
  hubRoutes,
  planUsageWindows,
  windowLimitsModel,
  blockingUsageWindows,
} from "@supaterm/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as KeyedLock from "@supaterm/shared/KeyedLock";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as SecretResolver from "@supaterm/secret-provider-core/server/SecretResolver";
import * as SecretResolverLayer from "../secrets/SecretResolver.ts";
import { resolveSettingsSecrets } from "../secrets/settingsSecretValue.ts";
import * as Settings from "../serverSettings.ts";
import { makeCliproxyApi } from "./cliproxyApi.ts";
import { makeQuotaDiscovery, readHttpQuota } from "./httpQuota.ts";

export class UsageLimitSources extends Context.Service<
  UsageLimitSources,
  {
    readonly current: Effect.Effect<ReadonlyArray<UsageLimitSourceSnapshot>>;
    readonly streamChanges: Stream.Stream<ReadonlyArray<UsageLimitSourceSnapshot>>;
    readonly refresh: Effect.Effect<void>;
    readonly refreshFresh: Effect.Effect<void>;
    readonly refreshHubs: (endpoint: string) => Effect.Effect<void>;
    readonly consumeResetCredit: (
      input: UsageLimitSourceConsumeResetCreditInput,
    ) => Effect.Effect<ProviderConsumeResetCreditResult, UsageLimitSourceError>;
  }
>()("supaterm/usage/UsageLimitSources") {}

function sourceLabel(id: string, config: UsageLimitSourceConfig): string {
  if (config.label) return config.label;
  const fallback = id.trim() || "Usage limit source";
  try {
    return new URL(config.url).host || fallback;
  } catch {
    return fallback;
  }
}

function keepLastGoodReadings(
  before: UsageLimitSourceSnapshot | undefined,
  source: UsageLimitSourceSnapshot,
): UsageLimitSourceSnapshot {
  if (!before || before.endpoint !== source.endpoint) return source;
  return {
    ...source,
    accounts: source.accounts.map((account) => {
      if (account.usageLimits.unavailable?.reason !== "probeFailed") return account;
      if (account.email === undefined && account.workspaceId === undefined) return account;
      const last = before.accounts.find(
        (candidate) =>
          candidate.id === account.id &&
          candidate.driver === account.driver &&
          candidate.usageLimits.credentialFingerprint === undefined &&
          candidate.email === account.email &&
          candidate.workspaceId === account.workspaceId,
      );
      if (!last || last.usageLimits.unavailable) return account;
      return { ...last, models: account.models };
    }),
  };
}

function samePlainValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!samePlainValue(left[index], right[index])) return false;
    }
    return true;
  }
  const before = left as Record<string, unknown>;
  const after = right as Record<string, unknown>;
  for (const key of Object.keys(before)) {
    if (!samePlainValue(before[key], Object.hasOwn(after, key) ? after[key] : undefined)) {
      return false;
    }
  }
  for (const key of Object.keys(after)) {
    if (!Object.hasOwn(before, key) && after[key] !== undefined) {
      return false;
    }
  }
  return true;
}

function watchedUsageLimitSettings(
  settings: Pick<ServerSettings, "usageLimitSources" | "secretProviders">,
) {
  const hasEnabledSecretSource = Object.values(settings.usageLimitSources).some(
    (config) => config.enabled && typeof config.managementKey !== "string",
  );
  return {
    usageLimitSources: settings.usageLimitSources,
    ...(hasEnabledSecretSource ? { secretProviders: settings.secretProviders } : {}),
  };
}

function missingManagementKey(config: UsageLimitSourceConfig): string {
  return typeof config.managementKey === "string"
    ? "No management key configured."
    : "Could not read the management key from its secret provider.";
}

const HUB_AUTOMATIC_READ_INTERVAL_MS = 5 * 60_000;

export const make = Effect.gen(function* () {
  const api = yield* makeCliproxyApi;
  const http = yield* HttpClient.HttpClient;
  const settingsService = yield* Settings.ServerSettingsService;
  const secrets = yield* SecretResolver.SecretResolver;
  const backgroundPolicy = yield* BackgroundPolicy.BackgroundPolicy;
  const readManagementKey = Effect.fn("UsageLimitSources.readManagementKey")(function* (
    config: UsageLimitSourceConfig,
  ) {
    const resolved = yield* resolveSettingsSecrets(secrets, UsageLimitSourceConfig, config);
    return settingsSecretLiteral(resolved.managementKey);
  });
  const discovery = yield* makeQuotaDiscovery;
  const stateRef = yield* Ref.make<ReadonlyArray<UsageLimitSourceSnapshot>>([]);
  const changes = yield* Effect.acquireRelease(
    PubSub.unbounded<ReadonlyArray<UsageLimitSourceSnapshot>>(),
    PubSub.shutdown,
  );

  const readSource = Effect.fn("UsageLimitSources.readSource")(function* (
    id: UsageLimitSourceId,
    config: UsageLimitSourceConfig,
  ) {
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    const url = URL.parse(config.url);
    const base = {
      id,
      kind: config.kind,
      label: sourceLabel(id, config),
      ...(config.kind === "cliproxy" && url && /^https?:$/.test(url.protocol)
        ? {
            origin: url.origin,
            endpoint: `${url.origin}${url.pathname.replace(/(\/management\.html)?\/*$/i, "")}`,
          }
        : {}),
      ...(config.kind === "http" &&
      url &&
      /^https?:$/.test(url.protocol) &&
      !url.search &&
      config.managementKey === ""
        ? { endpoint: `${url.origin}${url.pathname}` }
        : {}),
      checkedAt,
    } as const;
    const managementKey = yield* readManagementKey(config);
    if (config.kind === "http") {
      if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
        return { ...base, accounts: [], error: "Invalid HTTP quota source URL." };
      }
      if (typeof config.managementKey !== "string" && !managementKey) {
        return { ...base, accounts: [], error: "Could not resolve the quota source token." };
      }
      const result = yield* readHttpQuota(http, url, managementKey);
      return result._tag === "Success"
        ? { ...base, accounts: [], quotaAccounts: result.success.accounts }
        : { ...base, accounts: [], error: "Could not read the HTTP quota source." };
    }
    if (managementKey.length === 0) {
      return { ...base, accounts: [], error: missingManagementKey(config) };
    }
    const accounts = yield* api
      .readAccounts({ url: config.url, managementKey })
      .pipe(Effect.result);
    if (accounts._tag === "Failure") {
      yield* Effect.logDebug("usage limit source read failed", { id, cause: accounts.failure });
      return { ...base, accounts: [], error: accounts.failure.detail };
    }
    const { unreadProviders } = accounts.success;
    return {
      ...base,
      accounts: accounts.success.accounts,
      ...(unreadProviders.length > 0 ? { unreadProviders } : {}),
    };
  });

  type Reading = { config: UsageLimitSourceConfig; snapshot?: UsageLimitSourceSnapshot };
  let manual = new Map<UsageLimitSourceId, Reading>();
  let discovered: readonly UsageLimitSourceSnapshot[] = [];
  const publication = Symbol();
  const preparation = Symbol();
  const autoDiscovery = Symbol();
  const locks = yield* KeyedLock.make<UsageLimitSourceId | symbol>();
  const publish = locks.withLock(
    publication,
    Effect.gen(function* () {
      const next = [
        ...Array.from(manual.values()).flatMap(({ snapshot }) => (snapshot ? [snapshot] : [])),
        ...discovered.filter((source) => !manual.has(source.id)),
      ];
      const changed = yield* Ref.modify(stateRef, (previous) =>
        samePlainValue(previous, next) ? [false, previous] : [true, next],
      );
      if (changed) yield* PubSub.publish(changes, next);
    }),
  );

  const updateReading = Effect.fn("UsageLimitSources.updateReading")(function* (
    id: UsageLimitSourceId,
    reading: Reading,
  ) {
    if (manual.get(id) !== reading) return;
    const snapshot = yield* readSource(id, reading.config);
    if (manual.get(id) !== reading) return;
    reading.snapshot = keepLastGoodReadings(reading.snapshot, snapshot);
    yield* publish;
  });

  const refreshSources = Effect.fn("UsageLimitSources.refresh")(
    function* (mode: "manual" | "scheduled" | "discovery" | "fresh", endpoint?: string) {
      const settings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
      if (!settings) return [];
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const tasks: Effect.Effect<void>[] = [];
      if (endpoint === undefined) {
        if (mode !== "discovery") {
          const next = new Map<UsageLimitSourceId, Reading>();
          for (const [key, config] of Object.entries(settings.usageLimitSources)) {
            if (!config.enabled) continue;
            const id = key as UsageLimitSourceId;
            const last = manual.get(id);
            next.set(id, last && samePlainValue(last.config, config) ? last : { config });
          }
          manual = next;
          yield* publish;
        }
        tasks.push(
          locks.withLock(
            autoDiscovery,
            Effect.gen(function* () {
              discovered = yield* discovery.read(
                settings,
                now,
                mode === "manual" ? "scheduled" : mode,
              );
              yield* publish;
            }),
          ),
        );
      }
      if (mode !== "discovery") {
        const targets =
          endpoint === undefined ? undefined : endpointHubs(endpoint, yield* Ref.get(stateRef));
        for (const [id, reading] of manual) {
          if (targets && !targets.some((target) => target.id === id)) continue;
          if (
            mode === "scheduled" &&
            reading.config.kind === "cliproxy" &&
            reading.snapshot &&
            now - Date.parse(reading.snapshot.checkedAt) < HUB_AUTOMATIC_READ_INTERVAL_MS
          )
            continue;
          tasks.push(locks.withLock(id, updateReading(id, reading)));
        }
      }
      return tasks;
    },
    (effect) => locks.withLock(preparation, effect),
    Effect.flatMap((tasks) => Effect.all(tasks, { concurrency: "unbounded", discard: true })),
    Effect.ignoreCause({ log: true }),
  );
  const refresh = refreshSources("manual");
  const automaticRefresh = refreshSources("scheduled");

  const consumeResetCredit = Effect.fn("UsageLimitSources.consumeResetCredit")(
    function* (input: UsageLimitSourceConsumeResetCreditInput) {
      const settings = yield* settingsService.getSettings.pipe(
        Effect.mapError(
          // oxlint-disable-next-line supaterm/require-error-cause -- RPC wire error with no cause field; clients show only this detail
          () => new UsageLimitSourceError({ detail: "Could not read hub settings." }),
        ),
      );
      const config = settings.usageLimitSources[input.sourceId];
      if (!config?.enabled || config.kind !== "cliproxy") {
        return yield* new UsageLimitSourceError({
          detail: "The usage limit source is missing or disabled.",
        });
      }
      const managementKey = yield* readManagementKey(config);
      if (managementKey.length === 0) {
        return yield* new UsageLimitSourceError({ detail: missingManagementKey(config) });
      }
      const result = yield* api.consume(
        { url: config.url, managementKey },
        input.accountId,
        input.creditId,
      );
      const reading = manual.get(input.sourceId);
      if (reading && samePlainValue(reading.config, config))
        yield* updateReading(input.sourceId, reading);
      return result;
    },
    (effect, input) => locks.withLock(input.sourceId, effect),
  );

  const emptyWatchedSettings = {
    usageLimitSources: {} as ServerSettings["usageLimitSources"],
  };
  const intervalOf = (settings: ServerSettings) =>
    Duration.toMillis(
      resolveServerBackgroundActivitySettings(settings).providerHealthRefreshInterval,
    );
  const intervalChanges = yield* Queue.sliding<void>(1);
  const lastInterval = yield* Ref.make<number | undefined>(undefined);
  const settingsChanges = (yield* settingsService.subscribeChanges).pipe(
    Stream.tap((settings) =>
      Ref.getAndSet(lastInterval, intervalOf(settings)).pipe(
        Effect.flatMap((previous) =>
          previous === intervalOf(settings)
            ? Effect.void
            : Queue.offer(intervalChanges, undefined).pipe(Effect.asVoid),
        ),
      ),
    ),
  );
  yield* Stream.concat(
    Stream.fromEffect(
      settingsService.getSettings.pipe(
        Effect.map(watchedUsageLimitSettings),
        Effect.orElseSucceed(() => emptyWatchedSettings),
      ),
    ),
    settingsChanges.pipe(Stream.map(watchedUsageLimitSettings)),
  ).pipe(
    Stream.changesWith((previous, next) => samePlainValue(previous, next)),
    Stream.drop(1),
    Stream.runForEach(() => refresh),
    Effect.forkScoped,
  );

  const interval = settingsService.getSettings.pipe(
    Effect.map(
      (settings) => resolveServerBackgroundActivitySettings(settings).providerHealthRefreshInterval,
    ),
    Effect.orElseSucceed(() => DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL),
  );
  yield* Effect.forever(
    interval.pipe(
      Effect.tap((wait) => Ref.set(lastInterval, Duration.toMillis(wait))),
      Effect.flatMap((wait) =>
        // oxlint-disable-next-line effecttsgo/race-first-with-sleep-to-timeout -- races the interval against a settings-change signal, not a timeout
        Effect.raceFirst(
          Effect.sleep(Duration.isPositive(wait) ? wait : "60 seconds").pipe(Effect.as(true)),
          Queue.take(intervalChanges).pipe(Effect.as(false)),
        ),
      ),
      Effect.flatMap((elapsed) => (elapsed ? interval : Effect.succeed(Duration.zero))),
      Effect.flatMap((current) =>
        Duration.isPositive(current)
          ? backgroundPolicy.shouldRunScopeWork({ type: "provider-status" })
          : Effect.succeed(false),
      ),
      Effect.flatMap((shouldRun) => (shouldRun ? automaticRefresh : Effect.void)),
      Effect.ignoreCause({ log: true }),
    ),
  ).pipe(Effect.forkScoped);

  yield* discovery.changes.pipe(
    Stream.runForEach(() => refreshSources("discovery")),
    Effect.forkScoped,
  );
  yield* refresh.pipe(Effect.forkScoped);

  return {
    current: Ref.get(stateRef),
    consumeResetCredit,
    refresh,
    refreshFresh: refreshSources("fresh"),
    refreshHubs: (endpoint) => refreshSources("manual", endpoint),
    get streamChanges() {
      return Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(changes);
          const snapshot = yield* Ref.get(stateRef);
          return Stream.concat(Stream.make(snapshot), Stream.fromSubscription(subscription)).pipe(
            Stream.changesWith((previous, next) => samePlainValue(previous, next)),
          );
        }),
      );
    },
  } satisfies UsageLimitSources["Service"];
});

export const layer = Layer.effect(UsageLimitSources, make).pipe(
  Layer.provide(SecretResolverLayer.layer),
);

export function hubPoolResetAt(
  sources: ReadonlyArray<UsageLimitSourceSnapshot>,
  driver: ProviderDriverKind,
  model: string | null,
  now: number,
): string | null {
  let earliest: number | null = null;
  const routes = hubRoutes(sources, driver, model);
  for (const account of sources.flatMap((source) => source.accounts).filter(routes)) {
    if (account.usageLimits.unavailable) return null;
    const spent = blockingUsageWindows(account.driver, account.usageLimits.windows).filter(
      (window) => window.usedPercent >= 100 && windowLimitsModel(window, model),
    );
    if (spent.length === 0) return null;
    const resets = spent.map((window) => Date.parse(window.resetsAt ?? ""));
    if (resets.some((reset) => !Number.isFinite(reset))) return null;
    const recoversAt = Math.max(...resets);
    if (recoversAt <= now) return null;
    earliest = earliest === null ? recoversAt : Math.min(earliest, recoversAt);
  }
  return earliest === null ? null : DateTime.formatIso(DateTime.makeUnsafe(earliest));
}

/** Whether a read newer than `since` shows an account the hub routes the model to with room. */
export function hubRouteOpen(
  sources: ReadonlyArray<UsageLimitSourceSnapshot>,
  driver: ProviderDriverKind,
  model: string,
  since: number,
  now: number,
): boolean {
  const routes = hubRoutes(sources, driver, model, { requireListedModel: true });
  return sources
    .flatMap((source) => source.accounts)
    .filter(routes)
    .some(({ driver: accountDriver, usageLimits }) => {
      if (usageLimits.unavailable || !(Date.parse(usageLimits.checkedAt) > since)) return false;
      const windows = planUsageWindows(accountDriver, usageLimits.windows);
      const hasPlan =
        accountDriver === "claudeAgent" &&
        windows.some((w) => w.id === "five_hour" || w.id === "seven_day");
      const applicable = windows.filter(
        (w) =>
          !(hasPlan && w.id === "monthly_spend") &&
          windowLimitsModel(w, model) &&
          (!w.modelIds || w.modelIds.includes(model)) &&
          (!w.providerIds || w.providerIds.includes(model.split("/")[0] ?? "")),
      );
      return (
        applicable.length > 0 &&
        applicable.every(
          (w) => w.overageAllowed || w.usedPercent < 100 || Date.parse(w.resetsAt ?? "") <= now,
        )
      );
    });
}

export class UsageLimitResetFallback extends Context.Reference<{
  readonly resetAt: (
    driver: ProviderDriverKind,
    endpoint: string,
    model: string | null,
  ) => Effect.Effect<string | null>;
}>("supaterm/usage/UsageLimitResetFallback", {
  defaultValue: () => ({ resetAt: () => Effect.succeed(null) }),
}) {}

export const layerResetFallback = Layer.effect(
  UsageLimitResetFallback,
  Effect.gen(function* () {
    const sources = yield* UsageLimitSources;
    return {
      resetAt: Effect.fn("UsageLimitResetFallback.resetAt")(function* (driver, endpoint, model) {
        const atEndpoint = Effect.map(sources.current, (current) =>
          endpointHubs(endpoint, current),
        );
        const cached = yield* atEndpoint;
        if (cached.length === 0) return null;
        const reset = hubPoolResetAt(
          cached,
          driver,
          model,
          DateTime.toEpochMillis(yield* DateTime.now),
        );
        if (reset) return reset;
        yield* sources.refreshHubs(endpoint).pipe(Effect.timeout("750 millis"), Effect.ignore);
        return hubPoolResetAt(
          yield* atEndpoint,
          driver,
          model,
          DateTime.toEpochMillis(yield* DateTime.now),
        );
      }),
    };
  }),
);
