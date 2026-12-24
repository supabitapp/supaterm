import * as NodeWS from "@effect/platform-node/NodeWS";
import { AuthOrchestrationReadScope, AuthDiagnosticsReadScope } from "@supaterm/contracts/auth";
import {
  CLIENT_CAPABILITIES_QUERY_PARAM,
  HTTP_USAGE_LIMIT_SOURCES_CAPABILITY,
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@supaterm/contracts/environment";
import type { ServerProviderUsageWindow } from "@supaterm/contracts/providerUsageLimits";
import { WS_METHODS, WsRpcGroup } from "@supaterm/contracts/rpc";
import type { ServerConfig as ServerConfigSnapshot } from "@supaterm/contracts/server";
import { UsageDay, type UsageSummary } from "@supaterm/contracts/usage";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitNotices,
  remainingPercent,
} from "@supaterm/shared/usageLimits";
import { CacheSavings } from "@supaterm/shared/usageMerge";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import {
  baseDirFlag,
  resolveCliAuthConfig,
  resolveCliWorktreeHome,
  type CliAuthLocationFlags,
} from "./config.ts";
import { jsonFlag } from "./json.ts";
import { failServerNotRunning } from "./serverNotRunning.ts";

class UsageCommandError extends Schema.TaggedError<UsageCommandError>()("UsageCommandError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override readonly [Runtime.errorReported] = false;
}

const encodeReport = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const isUsageCommandError = Schema.is(UsageCommandError);
const CalendarDay = UsageDay.check(
  Schema.makeFilter(
    (day) => {
      const date = DateTime.make(`${day}T00:00:00Z`);
      return Option.isSome(date) && DateTime.formatIsoDate(date.value) === day;
    },
    { message: "Expected a valid calendar date (YYYY-MM-DD)." },
  ),
);

const reportWindow = (window: ServerProviderUsageWindow) => ({
  ...window,
  remainingPercent: remainingPercent(window),
});

function pendingSources(snapshot: ServerConfigSnapshot) {
  return Object.entries(snapshot.settings.usageLimitSources).filter(
    ([id, source]) =>
      source.enabled && !snapshot.usageLimitSources?.some((reading) => reading.id === id),
  );
}

function limitsReport(snapshot: ServerConfigSnapshot, readAt: string) {
  const presentations = new Map([
    [
      snapshot.environment.environmentId,
      {
        entry: { target: { label: snapshot.environment.label } },
        serverConfig: snapshot,
      },
    ],
  ]);
  return {
    readAt,
    cached: true,
    accounts: collectLimitAccounts(presentations).map((account) => ({
      id: account.key,
      driver: account.driver,
      displayName: account.displayName,
      email: account.email,
      plan: account.plan,
      sourceLabel: account.sourceLabel,
      limits: {
        checkedAt: account.limits.checkedAt,
        windows: account.limits.windows.map(reportWindow),
        ...(account.limits.resetCredits
          ? {
              resetCredits: {
                availableCount: account.limits.resetCredits.availableCount,
                nextExpiresAt: account.limits.resetCredits.nextExpiresAt,
              },
            }
          : {}),
      },
    })),
    quotaSources: collectHttpQuotaSources(presentations).map((source) => ({
      id: source.id,
      label: source.label,
      checkedAt: source.checkedAt,
      accounts: source.quotaAccounts?.map((account) => ({
        ...account,
        windows: account.windows.map(reportWindow),
      })),
    })),
    notices: [
      ...collectLimitNotices(presentations),
      ...pendingSources(snapshot).map(
        ([id, source]) => (source.label ?? id) + ": Waiting for the first quota reading.",
      ),
    ],
  };
}

function usageReport(name: "tokens" | "cost", summary: UsageSummary) {
  if (name === "cost") {
    const savings = new CacheSavings();
    for (const bucket of summary.buckets) savings.add(bucket);
    return {
      ...summary,
      costKind: "api-equivalent",
      costUsd: summary.buckets.reduce((sum, bucket) => sum + bucket.costUsd, 0),
      cacheSavingsUsd: savings.amount,
      cacheSavingsStatus: savings.status,
      unpricedRecords: summary.buckets.reduce((sum, bucket) => sum + bucket.unpricedRecords, 0),
    };
  }
  const totals = {
    uncachedInputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  };
  for (const bucket of summary.buckets) {
    totals.uncachedInputTokens += bucket.totals.uncachedInputTokens;
    totals.cachedInputTokens += bucket.totals.cachedInputTokens;
    totals.cacheCreationTokens += bucket.totals.cacheCreationTokens;
    totals.outputTokens += bucket.totals.outputTokens;
    totals.reasoningTokens += bucket.totals.reasoningTokens;
  }
  return {
    ...summary,
    totals,
    totalTokens:
      totals.uncachedInputTokens +
      totals.cachedInputTokens +
      totals.cacheCreationTokens +
      totals.outputTokens,
  };
}

const runUsage = Effect.fn("cli.usage")(
  function* (
    name: "limits" | "tokens" | "cost",
    flags: CliAuthLocationFlags & {
      readonly since?: Option.Option<UsageDay>;
      readonly until?: Option.Option<UsageDay>;
    },
  ) {
    const today = UsageDay.make(DateTime.formatIsoDate(yield* DateTime.now));
    const sinceDay = flags.since ? Option.getOrElse(flags.since, () => today) : today;
    const untilDay = flags.until ? Option.getOrElse(flags.until, () => today) : today;
    if (name !== "limits" && sinceDay > untilDay) {
      return yield* new UsageCommandError({ message: "--since must not be after --until." });
    }
    const worktreeHome = yield* resolveCliWorktreeHome(flags.baseDir);
    const config = yield* resolveCliAuthConfig(
      { ...flags, baseDir: worktreeHome === undefined ? flags.baseDir : Option.some(worktreeHome) },
      yield* GlobalFlag.LogLevel,
      { quietLogs: true, prepareDirectories: false },
    );
    const state = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath);
    if (Option.isNone(state)) {
      return yield* failServerNotRunning({
        baseDir: config.baseDir,
        explicitBaseDir: flags.baseDir,
        inLinkedWorktree: worktreeHome !== undefined,
      });
    }
    const url = new URL("/ws", state.value.origin);
    url.searchParams.set(
      ORCHESTRATION_PROTOCOL_QUERY_PARAM,
      String(ORCHESTRATION_PROTOCOL_VERSION),
    );
    url.searchParams.set(CLIENT_CAPABILITIES_QUERY_PARAM, HTTP_USAGE_LIMIT_SOURCES_CAPABILITY);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

    const report = yield* Effect.gen(function* () {
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      return yield* Effect.acquireUseRelease(
        auth.issueSession({
          scopes: [name === "limits" ? AuthOrchestrationReadScope : AuthDiagnosticsReadScope],
          subject: "cli",
          label: "supaterm usage cli",
          ttl: Duration.minutes(1),
        }),
        (session) =>
          Effect.gen(function* () {
            const protocolLayer = RpcClient.layerProtocolSocket().pipe(
              Layer.provide(
                Socket.layerWebSocket(url.toString(), {
                  headers: { authorization: `Bearer ${session.token}` },
                }).pipe(Layer.provide(NodeWS.layerWebSocketConstructor)),
              ),
              Layer.provide(RpcSerialization.layerJson),
            );
            return yield* Effect.gen(function* () {
              const client = yield* RpcClient.make(WsRpcGroup);
              if (name === "limits") {
                const receivedConfig = yield* Deferred.make<void>();
                const result = yield* client[WS_METHODS.subscribeServerConfig]({
                  usageLimitSources: true,
                }).pipe(
                  Stream.scan(
                    () => undefined as ServerConfigSnapshot | undefined,
                    (snapshot, event) => {
                      if (event.type === "snapshot") return event.config;
                      if (!snapshot) return snapshot;
                      if (event.type === "settingsUpdated")
                        return { ...snapshot, settings: event.payload.settings };
                      if (event.type === "providerStatuses")
                        return { ...snapshot, providers: event.payload.providers };
                      if (event.type === "usageLimitSourcesUpdated")
                        return { ...snapshot, usageLimitSources: event.payload.sources };
                      return snapshot;
                    },
                  ),
                  Stream.filter((snapshot) => snapshot !== undefined),
                  Stream.tap(() => Deferred.succeed(receivedConfig, undefined)),
                  Stream.takeUntil(
                    (snapshot) =>
                      !snapshot.environment.capabilities.usageLimitSources ||
                      (snapshot.usageLimitSources !== undefined &&
                        pendingSources(snapshot).length === 0),
                  ),
                  Stream.interruptWhen(
                    Deferred.await(receivedConfig).pipe(Effect.andThen(Effect.sleep("1 second"))),
                  ),
                  Stream.runLast,
                );
                const snapshot = Option.getOrUndefined(result);
                if (!snapshot)
                  return yield* new UsageCommandError({
                    message: "The server did not return a limits snapshot.",
                  });
                return limitsReport(snapshot, DateTime.formatIso(yield* DateTime.now));
              }
              const input = { sinceDay, untilDay, timeZone: "UTC" };
              const initial = yield* client[WS_METHODS.serverGetUsageSummary](input);
              const summary = initial.sources.some((source) => source.refreshing === true)
                ? yield* client[WS_METHODS.serverGetUsageSummary]({ ...input, awaitRefresh: true })
                : initial;
              return usageReport(name, summary);
            }).pipe(
              Effect.scoped,
              Effect.provide(protocolLayer),
              Effect.timeout("30 seconds"),
              Effect.mapError((cause) =>
                isUsageCommandError(cause)
                  ? cause
                  : new UsageCommandError({
                      cause,
                      message:
                        "Could not read usage from the running Supaterm server. Check that it is running and up to date.",
                    }),
              ),
            );
          }),
        (session) => auth.revokeSession(session.sessionId).pipe(Effect.ignore({ log: true })),
      );
    }).pipe(
      Effect.provide(
        EnvironmentAuth.layerRuntime.pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(ServerConfig.layer(config)),
        ),
      ),
      Effect.provideService(Logger.LogToStderr, true),
    );
    yield* Console.log(yield* encodeReport(report));
  },
  Effect.tapError((error) =>
    isUsageCommandError(error) ? Console.error(error.message) : Effect.void,
  ),
);

const jsonOutputFlag = jsonFlag.pipe(Flag.withDescription("Print JSON. Always on."));

export const usageCommand = Command.make("usage").pipe(
  Command.withDescription("Print token usage, cost, and subscription limits as JSON."),
  Command.withSubcommands([
    Command.make("limits", { baseDir: baseDirFlag, json: jsonOutputFlag }).pipe(
      Command.withDescription(
        "Print your subscription limits as of the last check. Never uses up a reset.",
      ),
      Command.withHandler((flags) => runUsage("limits", flags)),
    ),
    ...(["tokens", "cost"] as const).map((name) =>
      Command.make(name, {
        baseDir: baseDirFlag,
        json: jsonOutputFlag,
        since: Flag.String("since").pipe(
          Flag.withSchema(CalendarDay),
          Flag.withDescription("First day, as YYYY-MM-DD in UTC. Defaults to today."),
          Flag.optional,
        ),
        until: Flag.String("until").pipe(
          Flag.withSchema(CalendarDay),
          Flag.withDescription("Last day, as YYYY-MM-DD in UTC. Defaults to today."),
          Flag.optional,
        ),
      }).pipe(
        Command.withDescription(
          name === "tokens"
            ? "Print token totals by day and model."
            : "Print what the usage would cost at API prices, not what your subscription charges.",
        ),
        Command.withHandler((flags) => runUsage(name, flags)),
      ),
    ),
  ]),
);
