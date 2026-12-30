import { normalizeHost } from "@supaterm/source-control-core/server/pullRequestUtils";
import { SourceControlProviderKind } from "@supaterm/contracts/sourceControl";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SourceControlRateLimit from "@supaterm/source-control-core/server/SourceControlRateLimit";

import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubQuota from "./GitHubQuota.ts";

const DEFAULT_TIMEOUT = Duration.seconds(30);
/** GitHub's secondary limits penalize concurrent bursts. */
const CONCURRENCY = 8;
const REQUEST_HEADERS = { "x-github-api-version": "2022-11-28", "user-agent": "supaterm" };

/** Pin requests to this host's credential across account switches. Keep it out of RPCs/cache keys. */
export const PinnedGitHubCredential = Context.Reference<{
  readonly host: string;
  readonly token: Redacted.Redacted<string>;
  readonly credentialFingerprint: string;
  readonly source?: GitHubCredentials.GitHubCredentialSource;
  readonly account?: string;
} | null>("@supaterm/source-control-github/server/GitHubRequestPolicy/PinnedGitHubCredential", {
  defaultValue: () => null,
});

/**
 * Which repository the requests inside are about, set by `withRepositoryAccount`, and the
 * credential chosen for it there; GraphQL batches split by its fingerprint so one batch never
 * mixes two credentials' lookups.
 */
export const GitHubCredentialRepository = Context.Reference<{
  readonly host: string;
  readonly repository: string;
  readonly held: GitHubHeldCredential | undefined;
} | null>("@supaterm/source-control-github/server/GitHubRequestPolicy/GitHubCredentialRepository", {
  defaultValue: () => null,
});

export class GitHubApiRequestError extends Schema.TaggedError<GitHubApiRequestError>()(
  "GitHubApiRequestError",
  { host: Schema.String, operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not reach GitHub at ${this.host}.`;
  }
}

export function refusedCredentialMessage(
  host: string,
  credential?: GitHubCredentials.GitHubCredentialSource,
): string {
  if (credential === "settings") return GitHubCredentials.savedTokenRefusedDetail(host);
  // It outranks the gh login and the account in Settings, and is read once at startup.
  if (credential === "env") {
    return `GitHub refused the server's environment token for ${host}. Replace or unset it, then restart the server.`;
  }
  return `GitHub refused the credential for ${host}. Run \`gh auth login --hostname ${host}\`, or check the account in Settings → Source control & issues.`;
}

export class GitHubApiAuthenticationError extends Schema.TaggedError<GitHubApiAuthenticationError>()(
  "GitHubApiAuthenticationError",
  {
    host: Schema.String,
    operation: Schema.String,
    /** The source of the refused credential, when known. */
    credential: Schema.optionalKey(GitHubCredentials.GitHubCredentialSource),
  },
) {
  override get message(): string {
    return refusedCredentialMessage(this.host, this.credential);
  }
}

export class GitHubApiRateLimitError extends Schema.TaggedError<GitHubApiRateLimitError>()(
  "GitHubApiRateLimitError",
  {
    host: Schema.String,
    operation: Schema.String,
    retryAt: Schema.optionalKey(Schema.Finite),
    resource: Schema.optionalKey(Schema.String),
  },
) {
  override get message(): string {
    return "GitHub API rate limit exceeded.";
  }
}

export class GitHubApiNotFoundError extends Schema.TaggedError<GitHubApiNotFoundError>()(
  "GitHubApiNotFoundError",
  {
    host: Schema.String,
    operation: Schema.String,
    githubErrors: Schema.optionalKey(Schema.Array(Schema.String)),
    /** The source of the credential the refused request carried, when known. */
    credential: Schema.optionalKey(GitHubCredentials.GitHubCredentialSource),
    /** The login that credential belongs to, when known. */
    account: Schema.optionalKey(Schema.String),
    /** GitHub read the repository and missed something in it, so the credential is not why. */
    repositoryVisible: Schema.optionalKey(Schema.Boolean),
  },
) {
  /** Which credential was refused and where to change it; none when it read the repository. */
  get accessHint(): string | undefined {
    return this.repositoryVisible === true
      ? undefined
      : GitHubCredentials.credentialAccessHint({
          host: this.host,
          source: this.credential,
          account: this.account,
        });
  }

  /** What is missing, for a caller that knows the credential can read the repository. */
  get withinRepository(): string {
    return `GitHub could not find the requested resource.${this.said}`;
  }

  private get said(): string {
    return this.githubErrors !== undefined && this.githubErrors.length > 0
      ? ` GitHub said: ${this.githubErrors.join("; ")}`
      : "";
  }

  override get message(): string {
    const hint = this.accessHint;
    return hint === undefined
      ? this.withinRepository
      : `GitHub could not find the requested resource, or the credential cannot see it.${this.said} ${hint} ${GitHubCredentials.ACCESS_HINT_STAKES}`;
  }
}

export class GitHubApiResponseError extends Schema.TaggedError<GitHubApiResponseError>()(
  "GitHubApiResponseError",
  {
    host: Schema.String,
    operation: Schema.String,
    status: Schema.Int,
    githubErrors: Schema.optionalKey(Schema.Array(Schema.String)),
    githubErrorTypes: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
  },
) {
  override get message(): string {
    return this.githubErrors !== undefined && this.githubErrors.length > 0
      ? `GitHub returned an error: ${this.githubErrors.join("; ")}`
      : `GitHub returned HTTP ${this.status}.`;
  }
}

export type GitHubApiError =
  | GitHubCredentials.GitHubCredentialUnavailableError
  | GitHubApiRequestError
  | GitHubApiAuthenticationError
  | GitHubApiRateLimitError
  | GitHubApiNotFoundError
  | GitHubApiResponseError
  | SourceControlRateLimit.SourceControlRateLimitPausedError;

export function gitHubApiUrls(host: string): { readonly rest: string; readonly graphql: string } {
  const normalized = normalizeHost(host);
  if (normalized === "github.com") {
    return { rest: "https://api.github.com", graphql: "https://api.github.com/graphql" };
  }
  if (normalized.endsWith(".ghe.com")) {
    return {
      rest: `https://api.${normalized}`,
      graphql: `https://api.${normalized}/graphql`,
    };
  }
  return { rest: `https://${normalized}/api/v3`, graphql: `https://${normalized}/api/graphql` };
}

function rateLimitAttributes(
  headers: Readonly<Record<string, string | undefined>>,
): Record<string, number | string> {
  const attributes: Record<string, number | string> = {};
  for (const [header, name] of [
    ["x-ratelimit-limit", "github.ratelimit.limit"],
    ["x-ratelimit-remaining", "github.ratelimit.remaining"],
    ["x-ratelimit-used", "github.ratelimit.used"],
    ["x-ratelimit-reset", "github.ratelimit.reset"],
  ] as const) {
    const value = Number(headers[header]);
    if (headers[header] !== undefined && Number.isFinite(value)) attributes[name] = value;
  }
  const resource = headers["x-ratelimit-resource"];
  if (resource !== undefined) attributes["github.ratelimit.resource"] = resource;
  return attributes;
}

function retryAtFrom(answer: GitHubAnswer<unknown>, now: number): number | undefined {
  const { headers } = answer;
  const fromRetryAfter = SourceControlRateLimit.retryAtFromHeader(headers["retry-after"], now);
  if (fromRetryAfter !== undefined) return fromRetryAfter;
  // The reset belongs to the primary quota; it says nothing about a secondary limit.
  if (answer._tag === "SecondaryRateLimited" && headers["x-ratelimit-remaining"] !== "0") {
    return undefined;
  }
  const reset = Number(headers["x-ratelimit-reset"]) * 1_000;
  return Number.isFinite(reset) && reset > now ? reset : undefined;
}

/**
 * HTTP 200 GraphQL rate limits use RATE_LIMITED or untyped errors with quota headers. A 403 is a
 * limit only when its quota, body or GraphQL errors name one (older hosts say "abuse detection
 * mechanism"): a proxy in front of GitHub Enterprise can refuse with `Retry-After` alone.
 */
export function rateLimitTag(input: {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly graphqlErrors?: ReadonlyArray<{ readonly type?: unknown; readonly message?: unknown }>;
  readonly body?: string;
}): "RateLimited" | "SecondaryRateLimited" | undefined {
  const { status, headers, graphqlErrors: errors } = input;
  const limited =
    status === 429 ||
    (errors !== undefined &&
      (headers["x-ratelimit-remaining"] === "0" ||
        errors.some(
          (error) =>
            error.type === "RATE_LIMITED" ||
            (typeof error.message === "string" &&
              /rate limit (already )?exceeded/i.test(error.message)),
        ))) ||
    (status === 403 &&
      (headers["x-ratelimit-remaining"] === "0" ||
        namesLimit(input.body) ||
        (errors ?? []).some((error) => namesLimit(error.message))));
  if (!limited) return undefined;
  const secondary = (text: unknown) =>
    typeof text === "string" && /secondary rate limit|abuse detection mechanism/i.test(text);
  return headers["retry-after"] !== undefined ||
    secondary(input.body) ||
    errors?.some((error) => secondary(error.message))
    ? "SecondaryRateLimited"
    : "RateLimited";
}

function namesLimit(text: unknown): boolean {
  return typeof text === "string" && /rate limit|abuse detection mechanism/i.test(text);
}

export type GitHubAnswer<A> = {
  readonly status: number | undefined;
  readonly headers: Readonly<Record<string, string | undefined>>;
} & (
  | { readonly _tag: "Ok"; readonly value: A }
  | { readonly _tag: "RateLimited" | "SecondaryRateLimited" | "Unauthorized" | "NotFound" }
  | { readonly _tag: "Failed"; readonly messages?: ReadonlyArray<string> | undefined }
);

export interface GitHubRequest {
  readonly host: string;
  readonly operation: string;
  /** The quota the request spends: `core` for REST, `graphql` for GraphQL. */
  readonly resource: string;
  readonly allowReserve: boolean;
  /** Covers sending and reading the answer. Defaults to 30 seconds. */
  readonly timeout?: Duration.Input | undefined;
}

/** REST/GraphQL share credentials, slots, quota reserves and host-wide pauses. */
export class GitHubRequestPolicy extends Context.Service<
  GitHubRequestPolicy,
  {
    /**
     * send receives auth/version headers and where the credential they carry came from; its
     * failures pass through unchanged.
     */
    readonly request: <A, E, R>(
      input: GitHubRequest,
      send: (
        headers: Readonly<Record<string, string>>,
        held: GitHubCredentialOrigin,
      ) => Effect.Effect<GitHubAnswer<A>, E, R>,
    ) => Effect.Effect<A, E | GitHubApiError, R>;
    readonly credential: (
      host: string,
      options?: { readonly repository?: string | null },
    ) => Effect.Effect<GitHubHeldCredential, GitHubApiError>;
    readonly withRepositoryAccount: <A, E, R>(
      input: { readonly host: string; readonly repository: string | null },
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /**
     * The fingerprint of the credential `repository` is read with on `host`, after any chosen
     * login `gh` no longer holds gave way; empty when there is none, which the read then reports.
     */
    readonly credentialScope: (host: string, repository: string) => Effect.Effect<string>;
    /** Whether a background read would go out now, past both quota reserves and any pause. */
    readonly admitsRead: (host: string, repository: string) => Effect.Effect<boolean>;
  }
>()("@supaterm/source-control-github/server/GitHubRequestPolicy") {}

/** Where a credential came from and whose it is: safe to put in an error, unlike the token. */
export interface GitHubCredentialOrigin {
  readonly source?: GitHubCredentials.GitHubCredentialSource;
  readonly account?: string;
}

const originOf = (held: GitHubCredentialOrigin): GitHubCredentialOrigin => ({
  ...(held.source === undefined ? {} : { source: held.source }),
  ...(held.account === undefined ? {} : { account: held.account }),
});

export interface GitHubHeldCredential {
  readonly source?: GitHubCredentials.GitHubCredentialSource;
  readonly account?: string;
  readonly token: Redacted.Redacted<string>;
  readonly fingerprint: string;
}

/** @public */
export const make = Effect.gen(function* () {
  const credentials = yield* GitHubCredentials.GitHubCredentials;
  const quota = yield* GitHubQuota.GitHubQuota;
  const limits = yield* SourceControlRateLimit.SourceControlRateLimit;
  const slots = yield* Semaphore.make(CONCURRENCY);

  const credential: GitHubRequestPolicy["Service"]["credential"] = Effect.fn(
    "GitHubRest.credential",
  )(function* (host, options) {
    const normalized = normalizeHost(host);
    const pinned = yield* PinnedGitHubCredential;
    if (pinned !== null) {
      if (pinned.host !== normalized) {
        return yield* new GitHubApiAuthenticationError({
          host: normalized,
          operation: "credential",
        });
      }
      return {
        token: pinned.token,
        fingerprint: pinned.credentialFingerprint,
        ...originOf(pinned),
      };
    }
    const selected = yield* GitHubCredentialRepository;
    const scoped = selected?.host === normalized ? selected : null;
    if (options?.repository === undefined && scoped?.held !== undefined) return scoped.held;
    const held = yield* credentials.get(normalized, options?.repository ?? scoped?.repository);
    return { token: held.token, fingerprint: held.fingerprint, ...originOf(held) };
  });

  // The REST/GraphQL transport span owns request and quota metadata.
  const credentialScope: GitHubRequestPolicy["Service"]["credentialScope"] = (host, repository) =>
    credential(host, { repository }).pipe(
      Effect.map((held) => held.fingerprint),
      Effect.orElseSucceed(() => ""),
    );

  // Sends nothing, so it adds no span of its own.
  const admitsRead: GitHubRequestPolicy["Service"]["admitsRead"] = Effect.fnUntraced(
    function* (input, repository) {
      const host = normalizeHost(input);
      const held = yield* credential(host, { repository });
      const scope = (yield* SourceControlRateLimit.CredentialScope) || held.fingerprint;
      const key = { provider: SourceControlProviderKind.make("github"), host };
      yield* Effect.all(
        [quota.admit(host, "graphql"), quota.admit(host, "core"), limits.check(key)],
        { discard: true },
      ).pipe(Effect.provideService(SourceControlRateLimit.CredentialScope, scope));
      return true;
    },
    Effect.orElseSucceed(() => false),
  );

  // Runs around every repository read, so it adds no span of its own.
  const withRepositoryAccount: GitHubRequestPolicy["Service"]["withRepositoryAccount"] =
    Effect.fnUntraced(function* <A, E, R>(
      input: { readonly host: string; readonly repository: string | null },
      effect: Effect.Effect<A, E, R>,
    ) {
      const host = normalizeHost(input.host);
      if (input.repository === null || (yield* GitHubCredentialRepository)?.host === host) {
        return yield* effect;
      }
      const held = yield* credential(host, { repository: input.repository }).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      return yield* effect.pipe(
        Effect.provideService(GitHubCredentialRepository, {
          host,
          repository: input.repository,
          held,
        }),
      );
    });

  const request: GitHubRequestPolicy["Service"]["request"] = Effect.fnUntraced(function* <A, E, R>(
    input: GitHubRequest,
    send: (
      headers: Readonly<Record<string, string>>,
      held: GitHubCredentialOrigin,
    ) => Effect.Effect<GitHubAnswer<A>, E, R>,
  ) {
    const host = normalizeHost(input.host);
    const context = { host, operation: input.operation };
    yield* Effect.annotateCurrentSpan({
      "github.host": host,
      "github.operation": input.operation,
    });
    const held = yield* credential(host);
    const scope = yield* SourceControlRateLimit.CredentialScope;
    const key = { provider: SourceControlProviderKind.make("github"), host };

    // Settlement annotates the request span with status and rate-limit attributes.
    const settle = Effect.fnUntraced(function* (lease: number, answer: GitHubAnswer<A>) {
      const exhausted = yield* quota.observe(host, answer.headers);
      yield* Effect.annotateCurrentSpan({
        ...(answer.status === undefined ? {} : { "http.response.status_code": answer.status }),
        ...rateLimitAttributes(answer.headers),
      });
      switch (answer._tag) {
        case "Ok":
          yield* limits.recordSuccess({ ...key, lease });
          return answer.value;
        case "SecondaryRateLimited":
        case "RateLimited": {
          const deadline = retryAtFrom(answer, yield* Clock.currentTimeMillis);
          // Only a confirmed primary limit is fully enforced by quota.admit.
          const primary = answer._tag === "RateLimited" && exhausted === input.resource;
          const retryAt = primary
            ? deadline
            : yield* limits.recordRateLimit({
                ...key,
                lease,
                retryAt: deadline,
                initialCooldown:
                  answer._tag === "SecondaryRateLimited" ? Duration.minutes(1) : undefined,
              });
          yield* Effect.annotateCurrentSpan({
            "github.rate_limited": true,
            ...(retryAt === undefined ? {} : { "github.retry_at": retryAt }),
          });
          return yield* new GitHubApiRateLimitError({
            ...context,
            ...(primary ? { resource: input.resource } : {}),
            ...(retryAt === undefined ? {} : { retryAt }),
          });
        }
        case "Unauthorized":
          // The source may hold a newer token than the one that was refused.
          yield* credentials.invalidate(host);
          return yield* new GitHubApiAuthenticationError({
            ...context,
            ...(held.source === undefined ? {} : { credential: held.source }),
          });
        case "NotFound":
          return yield* new GitHubApiNotFoundError({
            ...context,
            ...(held.source === undefined ? {} : { credential: held.source }),
            ...(held.account === undefined ? {} : { account: held.account }),
          });
        case "Failed":
          return yield* new GitHubApiResponseError({
            ...context,
            status: answer.status ?? 200,
            ...(answer.messages === undefined ? {} : { githubErrors: answer.messages }),
          });
      }
    });

    const run = Effect.gen(function* () {
      const lease = yield* quota
        .admit(host, input.resource, { allowReserve: input.allowReserve })
        .pipe(
          Effect.andThen(limits.check(key, input.allowReserve ? { allowPaused: true } : undefined)),
          Effect.tapError((paused) =>
            Effect.annotateCurrentSpan({
              "github.paused": true,
              "github.retry_at": paused.retryAt,
            }),
          ),
        );
      // One deadline covers the headers and the body: a host that answers headers and then
      // stalls must not hold a shared slot for undici's own five-minute body timeout.
      const answer = yield* send(
        { ...REQUEST_HEADERS, authorization: `Bearer ${Redacted.value(held.token)}` },
        originOf(held),
      ).pipe(
        Effect.timeoutOrElse({
          duration: input.timeout ?? DEFAULT_TIMEOUT,
          orElse: () =>
            Effect.fail(new GitHubApiRequestError({ ...context, cause: new Cause.TimeoutError() })),
        }),
      );
      return yield* settle(lease, answer);
    });
    // The rate-limit scope follows the credential, so a pause on one account never blocks another.
    return yield* slots
      .withPermit(run)
      .pipe(
        Effect.provideService(SourceControlRateLimit.CredentialScope, scope || held.fingerprint),
      );
  });

  return GitHubRequestPolicy.of({
    request,
    credential,
    withRepositoryAccount,
    credentialScope,
    admitsRead,
  });
});

export const layer = Layer.effect(GitHubRequestPolicy, make);
