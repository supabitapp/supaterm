import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { EnvironmentHttpApi } from "@supaterm/contracts/environmentHttp";
import { isLocalLoopbackHost, normalizeHostname } from "@supaterm/shared/hostClassification";
import {
  buildTailscaleHttpsBaseUrl,
  probeTailscaleHttpsEndpoint,
  readTailscaleServeRoutesTo,
  readTailscaleStatus,
} from "@supaterm/tailscale";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as CliError from "effect/cli/CliError";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpApiClient from "effect/http-api/HttpApiClient";

import { readLiveServerRuntimeState } from "../serverRuntimeState.ts";
import { projectLocationFlags, resolveCliAuthConfig, resolveCliWorktreeHome } from "./config.ts";
import { jsonFlag, printJson } from "./json.ts";
import { failServerNotRunning } from "./serverNotRunning.ts";

const LIVE_SERVER_TIMEOUT = Duration.seconds(5);

const findServeOrigin = Effect.fn("cli.mcp.findServeOrigin")(
  function* (local: URL, environmentId: EnvironmentId) {
    const routes = yield* readTailscaleServeRoutesTo({
      host: normalizeHostname(local.hostname),
      port: Number(local.port || "80"),
    });
    const roots = routes.filter((route) => route.mount === "/" && route.ambiguous === undefined);
    if (roots.length === 0) return Option.none<string>();

    const status = yield* readTailscaleStatus;
    if (status.running === false || status.magicDnsName === null) return Option.none<string>();
    const magicDnsName = normalizeHostname(status.magicDnsName);
    const urls = roots
      .filter((route) => route.host?.toLowerCase() === magicDnsName)
      .map(({ servePort }) => buildTailscaleHttpsBaseUrl({ magicDnsName, servePort }));
    return yield* Effect.findFirst(urls, (baseUrl) =>
      probeTailscaleHttpsEndpoint({ baseUrl, environmentId }).pipe(
        Effect.map((result) => result === "matched"),
      ),
    );
  },
  Effect.scoped,
  Effect.timeout(LIVE_SERVER_TIMEOUT),
  Effect.orElseSucceed(() => Option.none<string>()),
);

const mcpUrlCommand = Command.make("url", {
  ...projectLocationFlags,
  json: jsonFlag,
}).pipe(
  Command.withDescription("Print the MCP address of the server on this machine."),
  Command.withHandler(
    Effect.fn("cli.mcp.url")(function* (flags) {
      const worktreeHome = yield* resolveCliWorktreeHome(flags.baseDir);
      const config = yield* resolveCliAuthConfig(
        { baseDir: worktreeHome === undefined ? flags.baseDir : Option.some(worktreeHome) },
        yield* GlobalFlag.LogLevel,
        { quietLogs: true, prepareDirectories: false },
      );
      const running = yield* readLiveServerRuntimeState(config.serverRuntimeStatePath).pipe(
        Effect.provideService(References.MinimumLogLevel, "None"),
      );
      if (Option.isNone(running)) {
        return yield* failServerNotRunning({
          baseDir: config.baseDir,
          explicitBaseDir: flags.baseDir,
          inLinkedWorktree: worktreeHome !== undefined,
        });
      }
      const { origin } = running.value;
      const client = yield* HttpApiClient.group(EnvironmentHttpApi, {
        group: "metadata",
        httpClient: yield* HttpClient.HttpClient,
        baseUrl: origin,
      });
      const descriptor = yield* client.descriptor().pipe(
        Effect.timeout(LIVE_SERVER_TIMEOUT),
        Effect.scoped,
        Effect.mapError(
          (cause) =>
            new CliError.UserError({
              cause,
              userMessage: "Could not reach the running Supaterm server.",
            }),
        ),
      );
      const local = new URL(origin);
      const served =
        local.protocol === "http:"
          ? yield* findServeOrigin(local, descriptor.environmentId)
          : Option.none<string>();
      const endpoint = Option.isSome(served) ? new URL(served.value) : local;
      const loopback = isLocalLoopbackHost(endpoint.hostname);
      if (endpoint.protocol !== "https:" && !loopback) {
        return yield* new CliError.UserError({
          cause: "no-mcp-url",
          userMessage:
            "MCP sign-in requires HTTPS or localhost. Serve Supaterm over HTTPS, then retry.",
        });
      }
      if (loopback) {
        yield* Console.error("Only agents on this machine can reach this URL.");
      }
      const url = `${endpoint.origin}/mcp`;
      yield* flags.json ? printJson({ url }) : Console.log(url);
    }),
  ),
);

export const mcpCommand = Command.make("mcp").pipe(
  Command.withDescription("Connect other agents to Supaterm over MCP."),
  Command.withSubcommands([mcpUrlCommand]),
);
