import { TrimmedNonEmptyString, trimAsciiWhitespace } from "@supaterm/contracts/baseSchemas";
import {
  SourceControlProviderKind,
  SourceControlProviderError,
  type ChangeRequest,
  type SourceControlRepositoryCloneUrls,
} from "@supaterm/contracts/sourceControl";
import * as Cache from "effect/Cache";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as GraphQL from "effect/graphql/GraphQL";
import * as GraphQLClient from "effect/graphql/GraphQLClient";
import * as GraphQLClientError from "effect/graphql/GraphQLClientError";
import * as GraphQLGroup from "effect/graphql/GraphQLGroup";
import * as GraphQLResolver from "effect/graphql/GraphQLResolver";
import * as Option from "effect/Option";
import * as RequestResolver from "effect/RequestResolver";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { GH_RESOLVED_CONFIG_ARGS, normalizeGitRemoteUrl } from "@supaterm/shared/git";
import * as HostProcess from "@supaterm/shared/HostProcess";
import { decodeJsonResult } from "@supaterm/shared/schemaJson";
import { isSshRemoteUrl } from "@supaterm/shared/sourceControl";

import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubRest from "./GitHubRest.ts";
import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubChangeRequestTemplate from "./gitHubChangeRequestTemplate.ts";
import * as GitHubGraphQlClient from "./gitHubGraphQlClient.ts";
import {
  normalizeGitHubPullRequestRecord,
  type NormalizedGitHubPullRequestRecord,
} from "./gitHubPullRequests.ts";
import {
  gitHubApiHostForRemote,
  parseFetchRemotes,
  parseGitHubRepositorySelector,
  parsePullRequestReference,
  resolveGitHubRepository,
  type GitHubRepositoryLocator,
} from "./gitHubRepositoryResolution.ts";
import * as SourceControlRateLimit from "@supaterm/source-control-core/server/SourceControlRateLimit";
import * as SourceControlProvider from "@supaterm/source-control-core/server/SourceControlProvider";
import * as SourceControlHost from "@supaterm/source-control-core/server/SourceControlHost";
import {
  parseGitRemoteHost,
  unknownRemoteProvider,
} from "@supaterm/source-control-core/shared/definition";
import {
  PullRequestByNumber,
  PullRequestNode,
  PullRequestsByHead,
} from "./sourceControlProvider.graphql.ts";

/**
 * The generated head lookup with its rows left undecoded, so `listByHead` decodes them one at a
 * time: a row whose fields no longer decode is skipped rather than failing every lookup that
 * shared its document.
 */
const LenientPullRequestsByHead = GraphQL.query(PullRequestsByHead.name, {
  // The template, not the joined text: `GraphQLResolver.aliased` repeats it per lookup.
  document: PullRequestsByHead.template!,
  variables: PullRequestsByHead.variables,
  result: Schema.Struct({
    repository: Schema.NullOr(
      Schema.Struct({
        pullRequests: Schema.Struct({ nodes: Schema.NullOr(Schema.Array(Schema.Unknown)) }),
      }),
    ),
  }),
});
const decodePullRequestNode = Schema.decodeUnknownOption(PullRequestNode);

const decodeLinkSubject = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ title: Schema.String, body: Schema.optional(Schema.NullOr(Schema.String)) }),
  ),
);

function toChangeRequest(record: NormalizedGitHubPullRequestRecord): ChangeRequest {
  return { provider: SourceControlProviderKind.make("github"), ...record };
}

class GitHubFailure extends Schema.TaggedError<GitHubFailure>()("GitHubFailure", {
  detail: Schema.String,
  cause: Schema.Defect(),
}) {}

class GitHubRepositoryLookupError extends Schema.TaggedError<GitHubRepositoryLookupError>()(
  "GitHubRepositoryLookupError",
  {
    userFacingDetail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const failure = (detail: string, cause?: unknown) => new GitHubFailure({ detail, cause });

// A gh login confirms a GitHub Enterprise Server whose hostname does not identify its provider.
const refineRepositoryIdentity: NonNullable<
  SourceControlProvider.SourceControlProvider["Service"]["refineRepositoryIdentity"]
> = Effect.fn("GitHubSourceControlProvider.refineRepositoryIdentity")(function* ({
  identity,
  resolveContext,
}) {
  if (!identity.rootPath || (identity.provider !== undefined && identity.provider !== "unknown"))
    return identity;
  const remote = parseGitRemoteHost(identity.locator.remoteUrl);
  if (remote === null) return identity;
  const context = yield* resolveContext({
    cwd: identity.rootPath,
    context: {
      provider: unknownRemoteProvider(remote),
      remoteName: identity.locator.remoteName,
      remoteUrl: identity.locator.remoteUrl,
    },
  });
  return context?.provider.kind === "github"
    ? { ...identity, provider: SourceControlProviderKind.make("github") }
    : identity;
});

const PULL_REQUEST_NOT_FOUND = "Pull request not found. Check the PR number or URL and try again.";
const REPOSITORY_NOT_FOUND = "Repository not found. Check the owner and name and try again.";
/** For lookups that name no pull request: only the repository can be what GitHub would not show. */
const repositoryUnreadable = (locator: GitHubRepositoryLocator) =>
  `GitHub could not find the repository ${locator.owner}/${locator.name} on ${locator.host}, or the credential cannot see it.`;
const isGitHubApiNotFoundError = Schema.is(GitHubRequestPolicy.GitHubApiNotFoundError);

function rateLimitReset(retryAt: number | undefined): string {
  return Option.match(Option.flatMap(Option.fromNullishOr(retryAt), DateTime.make), {
    onNone: () => "when the limit resets",
    onSome: (reset) => `at ${DateTime.formatIso(reset).slice(0, 19).replace("T", " ")} UTC`,
  });
}

function fromGitHubApiError(
  error: GitHubRequestPolicy.GitHubApiError,
  notFound = PULL_REQUEST_NOT_FOUND,
): GitHubFailure {
  switch (error._tag) {
    case "GitHubCliMissingError":
      return failure(
        GitHubCredentials.isGitHubDotCom(error.host)
          ? "No GitHub credential on the server. Set GH_TOKEN, or install the GitHub CLI and run `gh auth login`."
          : GitHubCredentials.missingCredentialMessage(error.host),
        error,
      );
    case "GitHubNotSignedInError":
    case "GitHubHostDisabledError":
    case "SettingsSecretUnresolvedError":
      return failure(error.message, error);
    case "GitHubApiAuthenticationError":
      return failure(
        GitHubCredentials.isGitHubDotCom(error.host) &&
          error.credential !== "settings" &&
          error.credential !== "env"
          ? "GitHub is not authenticated. Run `gh auth login` (or set GH_TOKEN) and retry."
          : GitHubRequestPolicy.refusedCredentialMessage(error.host, error.credential),
        error,
      );
    case "GitHubApiRateLimitError":
    case "SourceControlRateLimitPausedError":
      return failure(
        `GitHub API rate limit exceeded. Requests resume ${rateLimitReset(error.retryAt)}.`,
        error,
      );
    case "GitHubApiNotFoundError":
      return failure(
        error.accessHint === undefined
          ? notFound
          : `${notFound} ${error.accessHint} ${GitHubCredentials.ACCESS_HINT_STAKES}`,
        error,
      );
    case "GitHubCliFailedError":
    case "GitHubCliOutdatedError":
    case "GitHubCliTimeoutError":
    case "GitHubApiResponseError":
    case "GitHubApiRequestError":
      return failure(error.message.trim() || "GitHub request failed.", error);
  }
}

const notFound = (cause: string) => failure(PULL_REQUEST_NOT_FOUND, new Error(cause));

const RawRepositorySchema = Schema.Struct({
  full_name: TrimmedNonEmptyString,
  html_url: TrimmedNonEmptyString,
  ssh_url: TrimmedNonEmptyString,
  default_branch: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeRawRepository = decodeJsonResult(RawRepositorySchema);
const decodeRepositoryIds = decodeJsonResult(
  Schema.Struct({
    id: Schema.Number,
    source: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.Number }))),
  }),
);

function repositoryCloneUrls(
  raw: typeof RawRepositorySchema.Type,
): SourceControlRepositoryCloneUrls {
  return { nameWithOwner: raw.full_name, url: raw.html_url, sshUrl: raw.ssh_url };
}

const decodeViewerLogin = decodeJsonResult(Schema.Struct({ login: TrimmedNonEmptyString }));

const decodeJsonBody = decodeJsonResult(Schema.Unknown);
const decodeRestPullRequests = decodeJsonResult(Schema.Array(Schema.Unknown));
const decodeRestPullRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    number: Schema.Number,
    title: Schema.String,
    html_url: Schema.String,
    state: Schema.String,
    draft: Schema.optional(Schema.Boolean),
    merged_at: Schema.NullOr(Schema.String),
    closed_at: Schema.NullOr(Schema.String),
    updated_at: Schema.String,
    base: Schema.Struct({ ref: Schema.String, repo: Schema.Struct({ full_name: Schema.String }) }),
    head: Schema.Struct({
      ref: Schema.String,
      sha: Schema.String,
      repo: Schema.NullOr(
        Schema.Struct({
          name: Schema.String,
          full_name: Schema.String,
          owner: Schema.Struct({ login: Schema.String, type: Schema.String }),
        }),
      ),
    }),
  }),
);

const decodeCreatedBase = Schema.decodeUnknownOption(
  Schema.Struct({
    base: Schema.Struct({
      ref: Schema.String,
      repo: Schema.Struct({ default_branch: Schema.String }),
    }),
  }),
);

/** Reshapes a REST pull request into the GraphQL node so both decode the same way. */
function restPullRequestNode(entry: unknown) {
  const pr = Option.getOrNull(decodeRestPullRequest(entry));
  if (pr === null) return null;
  return {
    number: pr.number,
    title: pr.title,
    url: pr.html_url,
    baseRefName: pr.base.ref,
    headRefName: pr.head.ref,
    headRefOid: pr.head.sha,
    state: pr.merged_at === null ? pr.state.toUpperCase() : "MERGED",
    isDraft: pr.draft === true,
    mergedAt: pr.merged_at,
    closedAt: pr.closed_at,
    updatedAt: pr.updated_at,
    isCrossRepository: pr.head.repo?.full_name !== pr.base.repo.full_name,
    headRepository: pr.head.repo && {
      name: pr.head.repo.name,
      nameWithOwner: pr.head.repo.full_name,
    },
    headRepositoryOwner: pr.head.repo && {
      __typename: pr.head.repo.owner.type,
      login: pr.head.repo.owner.login,
    },
  };
}

type PullRequestListState = "open" | "closed" | "merged" | "all";

const GRAPHQL_STATES: Record<
  PullRequestListState,
  NonNullable<PullRequestsByHead.Variables["states"]>
> = {
  open: ["OPEN"],
  closed: ["CLOSED"],
  merged: ["MERGED"],
  all: ["OPEN", "CLOSED", "MERGED"],
};

const REPOSITORY_ID_TTL = Duration.minutes(10);
const REPOSITORY_ID_FAILURE_TTL = Duration.seconds(30);

const HEAD_LOOKUPS_PER_DOCUMENT = 50;

const HEAD_LOOKUP_BATCH_WINDOW = "50 millis";
const BACKGROUND_HEAD_LOOKUP_BATCH_WINDOW = "500 millis";

const BACKGROUND_HEAD_LOOKUPS_PER_DOCUMENT = 25;

const HEAD_LOOKUP_MAX_RESPONSE_BYTES = 16_000_000;

const OWNER_HEAD_SCAN_LIMIT = 100;

function trimmed(value: string): string | null {
  const text = value.trim();
  return text.length > 0 ? text : null;
}

/**
 * A pull request as every read reports it, or null for a row this cannot use: a number below
 * one, a blank title, URL or branch name, or an `updatedAt` that is not a date. A list skips a
 * null, so one such row cannot hide the rest. The generated schema already holds every row to
 * GitHub's own types, with `state` as a lenient enum.
 */
function toPullRequestRecord(node: PullRequestNode): NormalizedGitHubPullRequestRecord | null {
  const title = trimmed(node.title);
  const url = trimmed(node.url);
  const baseRefName = trimAsciiWhitespace(node.baseRefName) || null;
  const headRefName = trimAsciiWhitespace(node.headRefName) || null;
  const updatedAt = DateTime.make(node.updatedAt);
  if (node.number < 1 || !title || !url || !baseRefName || !headRefName) return null;
  if (Option.isNone(updatedAt)) return null;
  return normalizeGitHubPullRequestRecord({
    ...node,
    title,
    url,
    baseRefName,
    headRefName,
    updatedAt: Option.some(DateTime.toUtc(updatedAt.value)),
  });
}

function restPullRequestRecord(entry: unknown): NormalizedGitHubPullRequestRecord | null {
  const node = Option.getOrNull(decodePullRequestNode(restPullRequestNode(entry)));
  return node === null ? null : toPullRequestRecord(node);
}

export function pullRequestCheckoutBranchName(input: {
  readonly headRefName: string;
  readonly headOwner: string | null;
  readonly isCrossRepository: boolean;
  readonly defaultBranch: string | null;
}): string {
  return input.isCrossRepository &&
    input.headOwner !== null &&
    input.defaultBranch !== null &&
    input.headRefName === input.defaultBranch
    ? `${input.headOwner}/${input.headRefName}`
    : input.headRefName;
}

const contextHost = (context: SourceControlProvider.SourceControlProviderContext | undefined) =>
  context === undefined ? undefined : new URL(context.provider.baseUrl).host;

export const make = Effect.gen(function* () {
  const api = yield* GitHubRest.GitHubRest;
  const sourceControlHost = yield* SourceControlHost.SourceControlHost;
  const process = sourceControlHost.process;
  const environment = yield* HostProcess.Environment;
  const git = sourceControlHost.git;
  const fileSystem = yield* FileSystem.FileSystem;

  const gitRead = (cwd: string, args: ReadonlyArray<string>) =>
    process.run({
      operation: "GitHubSourceControlProvider.resolveRepository",
      command: "git",
      args,
      cwd,
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    });

  const readRemotes = (cwd: string) =>
    Effect.all([gitRead(cwd, ["remote", "-v"]), gitRead(cwd, GH_RESOLVED_CONFIG_ARGS)]).pipe(
      Effect.orElseSucceed(() => [null, null] as const),
      Effect.map(([remotes, resolved]) => ({
        remotes: remotes?.exitCode === 0 ? remotes.stdout : "",
        resolved: resolved?.exitCode === 0 ? resolved.stdout : "",
        // `git config` exits 1 when no remote is marked.
        complete: remotes?.exitCode === 0 && resolved !== null && resolved.exitCode <= 1,
      })),
    );

  type Remotes = Effect.Success<ReturnType<typeof readRemotes>>;
  const remotesByLookup = new WeakMap<object, Remotes>();
  /** Only the first listing takes them: a later one follows a request, and git may have changed. */
  const takeLookupRemotes = Effect.map(SourceControlProvider.BranchLookup, (lookup) => {
    if (lookup === null) return undefined;
    const remotes = remotesByLookup.get(lookup);
    remotesByLookup.delete(lookup);
    return remotes;
  });

  const resolveRepository = Effect.fn("GitHubSourceControlProvider.resolveRepository")(
    function* (input: {
      readonly cwd: string;
      readonly host?: string | undefined;
      readonly context?: SourceControlProvider.SourceControlProviderContext | undefined;
      readonly remotes?: Remotes | undefined;
    }) {
      const envRepository = environment.GH_REPO?.trim();
      const hostHint = input.host ?? contextHost(input.context);
      const defaultHost = (hostHint ?? environment.GH_HOST ?? "github.com").toLowerCase();
      if (envRepository) {
        const locator = parseGitHubRepositorySelector(envRepository, defaultHost);
        if (locator !== null) return locator;
      }
      const { host, locator } = resolveGitHubRepository({
        ...(input.remotes ?? (yield* readRemotes(input.cwd))),
        hostHint,
        defaultHost,
      });
      if (locator !== null) return locator;
      if (input.context) {
        const remote = normalizeGitRemoteUrl(input.context.remoteUrl);
        const fallback = parseGitHubRepositorySelector(
          `${host}/${remote.slice(remote.indexOf("/") + 1)}`,
          host,
        );
        if (fallback !== null) return fallback;
      }
      return yield* failure(
        `No GitHub repository on ${host} was found among this checkout's git remotes.`,
      );
    },
  );

  const client = yield* GraphQLClient.make(
    GraphQLGroup.make(LenientPullRequestsByHead, PullRequestByNumber).middleware(
      GitHubGraphQlClient.GitHubGraphQlAuth,
    ),
  ).pipe(Effect.provide(GitHubGraphQlClient.layer));

  /**
   * Runs a generated read against `target`. GitHub's refusals and `errors` fail the way REST
   * ones do; an answer that does not decode is a `decodeDetail` failure.
   */
  const graphqlRead = <A, E, R>(
    target: GitHubGraphQlClient.GitHubGraphQlTarget["Service"],
    decodeDetail: string,
    effect: Effect.Effect<A, E, R>,
    notFoundDetail?: string,
  ) =>
    effect.pipe(
      GitHubGraphQlClient.call(target),
      Effect.mapError((error) =>
        GraphQLClientError.isGraphQLClientError(error)
          ? failure(decodeDetail, error)
          : fromGitHubApiError(error as GitHubRequestPolicy.GitHubApiError, notFoundDetail),
      ),
    );

  const rest = (input: GitHubRest.GitHubRestInput, notFoundDetail?: string) =>
    api.rest(input).pipe(Effect.mapError((error) => fromGitHubApiError(error, notFoundDetail)));

  /** Runs `effect` as the account Settings choose for the repository. */
  const asAccountOf = <A, E, R>(
    locator: Pick<GitHubRepositoryLocator, "host" | "owner" | "name">,
    effect: Effect.Effect<A, E, R>,
  ) =>
    api.withRepositoryAccount(
      { host: locator.host, repository: `${locator.owner}/${locator.name}` },
      effect,
    );

  /**
   * Lookups to one host under one credential share aliased documents, each with its own
   * `repository` root, so a repository GitHub cannot find fails only its own lookup. Interactive
   * and background lookups use separate resolvers, so a document has one reserve setting.
   */
  const headResolver = GraphQLResolver.aliased(client.PullRequestsByHead, {
    batchKey: GitHubGraphQlClient.batchKey,
  }).pipe(RequestResolver.batchN(HEAD_LOOKUPS_PER_DOCUMENT));
  const interactiveHeadResolver = headResolver.pipe(
    RequestResolver.setDelay(HEAD_LOOKUP_BATCH_WINDOW),
  );
  const backgroundHeadResolver = headResolver.pipe(
    RequestResolver.batchN(BACKGROUND_HEAD_LOOKUPS_PER_DOCUMENT),
    RequestResolver.setDelay(BACKGROUND_HEAD_LOOKUP_BATCH_WINDOW),
  );

  const listByHead = Effect.fn("GitHubSourceControlProvider.listByHead")(function* (input: {
    readonly cwd: string;
    readonly headSelector: string;
    readonly state: PullRequestListState;
    readonly limit: number;
    readonly context?: SourceControlProvider.SourceControlProviderContext | undefined;
    readonly host?: string | undefined;
    readonly repository?: string | undefined;
    readonly remotes?: Remotes | undefined;
    readonly allowReserve: boolean;
  }) {
    const base = yield* resolveRepository(input);
    const locator =
      input.repository === undefined
        ? base
        : parseGitHubRepositorySelector(input.repository, base.host);
    if (locator === null) return yield* failure(`${input.repository} is not a GitHub repository.`);
    const limit = Math.min(Math.max(Math.trunc(input.limit), 1), 100);
    const selector = trimAsciiWhitespace(input.headSelector);
    const ownerMatch = /^([^:/\s]+):([^\r\n]+)$/u.exec(selector);
    const headRefName = ownerMatch?.[2] ?? selector;
    if (ownerMatch) {
      // GraphQL cannot filter heads by owner, and names like a fork's `main` match thousands.
      const query = new URLSearchParams({
        head: `${ownerMatch[1]}:${headRefName}`,
        state: input.state === "all" || input.state === "open" ? input.state : "closed",
        sort: "created",
        direction: "desc",
        per_page: String(OWNER_HEAD_SCAN_LIMIT),
      });
      const response = yield* asAccountOf(
        locator,
        rest(
          {
            host: locator.host,
            operation: "listPullRequestsByHead",
            allowReserve: input.allowReserve,
            path: `repos/${encodeURIComponent(locator.owner)}/${encodeURIComponent(locator.name)}/pulls?${query}`,
          },
          repositoryUnreadable(locator),
        ),
      );
      const decoded = decodeRestPullRequests(response.body);
      if (Result.isFailure(decoded)) {
        return yield* failure("GitHub returned an invalid change request list.", decoded.failure);
      }
      return decoded.success
        .flatMap((entry) => restPullRequestRecord(entry) ?? [])
        .filter((row) => input.state === "all" || row.state === input.state)
        .slice(0, limit);
    }
    const result = yield* asAccountOf(
      locator,
      graphqlRead(
        {
          host: locator.host,
          operation: "listPullRequestsByHead",
          allowReserve: input.allowReserve,
          // 50 default-branch lookups can each match 100 fork PRs and exceed the usual cap.
          maxResponseBytes: HEAD_LOOKUP_MAX_RESPONSE_BYTES,
        },
        "GitHub returned an invalid change request list.",
        GraphQLResolver.request(
          {
            owner: locator.owner,
            name: locator.name,
            head: headRefName,
            states: GRAPHQL_STATES[input.state],
            first: limit,
          },
          input.allowReserve ? interactiveHeadResolver : backgroundHeadResolver,
        ),
        repositoryUnreadable(locator),
      ),
    );
    if (result.repository === null) {
      return yield* fromGitHubApiError(
        new GitHubRequestPolicy.GitHubApiNotFoundError({
          host: locator.host,
          operation: "listPullRequestsByHead",
        }),
        repositoryUnreadable(locator),
      );
    }
    return (result.repository.pullRequests.nodes ?? []).flatMap((entry) => {
      const node = Option.getOrNull(decodePullRequestNode(entry));
      const record = node === null ? null : toPullRequestRecord(node);
      return record === null ? [] : [record];
    });
  });

  const readPullRequest = Effect.fn("GitHubSourceControlProvider.readPullRequest")(
    function* (input: {
      readonly cwd: string;
      readonly reference: string;
      readonly context?: SourceControlProvider.SourceControlProviderContext | undefined;
      readonly host?: string | undefined;
    }) {
      const parsed = parsePullRequestReference(input.reference);
      if (parsed.kind === "branch") {
        const lookup = (state: PullRequestListState) =>
          listByHead({
            cwd: input.cwd,
            headSelector: parsed.headSelector,
            state,
            limit: 1,
            host: input.host,
            context: input.context,
            allowReserve: true,
          });
        const [open] = yield* lookup("open");
        const found = open ?? (yield* lookup("all"))[0];
        if (found === undefined) return yield* notFound("No pull request has this head branch.");
        return found;
      }
      const locator = parsed.kind === "url" ? parsed.locator : yield* resolveRepository(input);
      const decodeDetail = "GitHub returned an invalid pull request.";
      const result = yield* asAccountOf(
        locator,
        graphqlRead(
          { host: locator.host, operation: "getPullRequest", allowReserve: true },
          decodeDetail,
          client.PullRequestByNumber({
            owner: locator.owner,
            name: locator.name,
            number: parsed.number,
          }),
        ),
      );
      const node = result.repository?.pullRequest;
      if (node == null) return yield* notFound("The pull request does not exist.");
      const record = toPullRequestRecord(node);
      if (record === null)
        return yield* failure(decodeDetail, new Error("Malformed pull request."));
      return record;
    },
  );

  const readRepository = Effect.fn("GitHubSourceControlProvider.readRepository")(function* (
    locator: GitHubRepositoryLocator,
  ) {
    const response = yield* asAccountOf(
      locator,
      rest(
        {
          host: locator.host,
          operation: "getRepository",
          path: `repos/${encodeURIComponent(locator.owner)}/${encodeURIComponent(locator.name)}`,
          allowReserve: true,
        },
        REPOSITORY_NOT_FOUND,
      ),
    );
    const decoded = decodeRawRepository(response.body);
    if (Result.isFailure(decoded)) {
      return yield* failure("GitHub returned an invalid repository.", decoded.failure);
    }
    return decoded.success;
  });

  // GitHub serves a renamed repository under its old name too, with the same id.
  const repositoryIds = yield* Cache.makeWith(
    (key: string) => {
      const [host = "", owner = "", name = ""] = key.split("/");
      return asAccountOf(
        { host, owner, name },
        rest({
          host,
          operation: "getRepository",
          path: `repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
          allowReserve: true,
        }),
      ).pipe(
        Effect.flatMap((response) => {
          const decoded = decodeRepositoryIds(response.body);
          return Result.isSuccess(decoded)
            ? Effect.succeed({
                id: decoded.success.id,
                networkId: decoded.success.source?.id ?? decoded.success.id,
              })
            : Effect.fail(failure("GitHub returned an invalid repository.", decoded.failure));
        }),
      );
    },
    {
      capacity: 64,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? REPOSITORY_ID_TTL : REPOSITORY_ID_FAILURE_TTL),
    },
  );
  const sameRepository = (host: string, left: string, right: string) =>
    Effect.all([
      Cache.get(repositoryIds, `${host}/${left}`),
      Cache.get(repositoryIds, `${host}/${right}`),
    ]).pipe(
      Effect.map(([a, b]) => a.id === b.id),
      Effect.orElseSucceed(() => false),
    );
  const repositoryNetworkId = (host: string, repository: string) =>
    Cache.get(repositoryIds, `${host}/${repository}`).pipe(
      Effect.map(({ networkId }) => networkId),
      Effect.catchIf(
        (error) => isGitHubApiNotFoundError(error.cause),
        () => Effect.succeed(null),
      ),
    );

  const readViewerLogin = Effect.fn("GitHubSourceControlProvider.readViewerLogin")(function* (
    host: string,
  ) {
    const response = yield* rest({
      host,
      operation: "getViewer",
      path: "user",
      allowReserve: true,
    });
    const decoded = decodeViewerLogin(response.body);
    if (Result.isFailure(decoded)) {
      return yield* failure("GitHub request failed.", decoded.failure);
    }
    return decoded.success.login;
  });

  const gitFailure = (cause: unknown) =>
    failure("The pull request could not be checked out with git.", cause);

  const runGit = (cwd: string, operation: string, args: ReadonlyArray<string>) =>
    git.execute({
      operation: `GitHubSourceControlProvider.checkoutPullRequest.${operation}`,
      cwd,
      args,
    });

  const checkoutPullRequest = Effect.fn("GitHubSourceControlProvider.checkoutPullRequest")(
    function* (input: {
      readonly cwd: string;
      readonly reference: string;
      readonly force?: boolean;
      readonly context?: SourceControlProvider.SourceControlProviderContext;
    }) {
      const reference = parsePullRequestReference(input.reference);
      const pullRequest = yield* readPullRequest(input);
      const base = reference.kind === "url" ? reference.locator : yield* resolveRepository(input);
      const baseNameWithOwner = `${base.owner}/${base.name}`.toLowerCase();
      const headNameWithOwner = pullRequest.headRepositoryNameWithOwner ?? null;
      const isCrossRepository =
        pullRequest.isCrossRepository ??
        (headNameWithOwner !== null && headNameWithOwner.toLowerCase() !== baseNameWithOwner);
      const headOwner =
        pullRequest.headRepositoryOwnerLogin ?? headNameWithOwner?.split("/")[0] ?? null;

      const remotes = yield* gitRead(input.cwd, ["remote", "-v"]).pipe(
        Effect.map((result) => (result.exitCode === 0 ? result.stdout : "")),
        Effect.mapError(gitFailure),
      );
      const remoteFor = (nameWithOwner: string) =>
        parseFetchRemotes(remotes).find(
          (remote) =>
            (gitHubApiHostForRemote(remote.url) ??
              normalizeGitRemoteUrl(remote.url).split("/")[0]) === base.host &&
            normalizeGitRemoteUrl(remote.url).split("/").slice(1).join("/") ===
              nameWithOwner.toLowerCase(),
        )?.name ?? null;
      const baseRemote = Effect.suspend(() => {
        const known = remoteFor(baseNameWithOwner);
        return known === null ? git.resolvePrimaryRemoteName(input.cwd) : Effect.succeed(known);
      });

      const defaultBranch = isCrossRepository
        ? yield* readRepository(base).pipe(
            Effect.map((repository) => repository.default_branch ?? null),
          )
        : null;
      const localBranch = pullRequestCheckoutBranchName({
        headRefName: pullRequest.headRefName,
        headOwner,
        isCrossRepository,
        defaultBranch,
      });

      const headRemote = Effect.gen(function* () {
        if (!isCrossRepository) return yield* baseRemote;
        if (headNameWithOwner === null) return yield* failure("The fork is gone.");
        const known = remoteFor(headNameWithOwner);
        if (known !== null) return known;
        const [owner, name] = headNameWithOwner.split("/");
        // A private fork is visible to whoever can see the repository it was opened against.
        const fork = yield* asAccountOf(
          base,
          readRepository({ host: base.host, owner: owner!, name: name! }),
        );
        // Git fetches from a remote's first URL; `config --get` returns the last of several, and
        // `git remote -v` applies `insteadOf` rewrites.
        const originUrl = yield* runGit(input.cwd, "readOriginUrl", [
          "config",
          "--get-all",
          "remote.origin.url",
        ]).pipe(
          Effect.map((result) => result.stdout.split("\n", 1)[0]?.trim() || null),
          Effect.orElseSucceed(() => null),
        );
        return yield* git.ensureRemote({
          cwd: input.cwd,
          preferredName: headOwner ?? "fork",
          url: originUrl !== null && isSshRemoteUrl(originUrl) ? fork.ssh_url : fork.html_url,
        });
      });

      const exists = (yield* git
        .listLocalBranchNames(input.cwd)
        .pipe(Effect.mapError(gitFailure))).includes(localBranch);

      const target = yield* Effect.gen(function* () {
        const remoteName = yield* headRemote;
        yield* git.fetchRemoteTrackingBranch({
          cwd: input.cwd,
          remoteName,
          remoteBranch: pullRequest.headRefName,
        });
        return {
          ref: `refs/remotes/${remoteName}/${pullRequest.headRefName}`,
          upstream: { remoteName, remoteBranch: pullRequest.headRefName },
        };
      }).pipe(
        Effect.catch(() =>
          Effect.gen(function* () {
            yield* runGit(input.cwd, "fetchPullRef", [
              "fetch",
              "--quiet",
              "--no-tags",
              "--",
              yield* baseRemote,
              `refs/pull/${pullRequest.number}/head`,
            ]);
            const { commitSha } = yield* git.resolveCommit({
              cwd: input.cwd,
              revision: "FETCH_HEAD",
            });
            return { ref: commitSha, upstream: null };
          }),
        ),
        Effect.mapError(gitFailure),
      );

      yield* Effect.gen(function* () {
        if (!exists) {
          yield* git.createBranch({ cwd: input.cwd, branch: localBranch, startPoint: target.ref });
        }
        yield* Effect.scoped(git.switchRef({ cwd: input.cwd, refName: localBranch }));
        if (exists) {
          yield* runGit(
            input.cwd,
            "sync",
            input.force === true
              ? ["reset", "--hard", "--quiet", target.ref]
              : ["merge", "--ff-only", "--quiet", target.ref],
          );
        }

        if (target.upstream !== null) {
          yield* git.setBranchUpstream({ cwd: input.cwd, branch: localBranch, ...target.upstream });
        }
      }).pipe(Effect.mapError(gitFailure));
    },
  );

  const providerError =
    (
      operation: string,
      cwd: string,
      context?: { readonly reference?: string; readonly repository?: string },
    ) =>
    (error: GitHubFailure) =>
      new SourceControlProviderError({
        provider: SourceControlProviderKind.make("github"),
        operation,
        cwd,
        ...(context?.reference === undefined
          ? {}
          : {
              reference: SourceControlProvider.transportSafeSourceControlErrorValue(
                context.reference,
              ),
            }),
        ...(context?.repository === undefined
          ? {}
          : {
              repository: SourceControlProvider.transportSafeSourceControlErrorValue(
                context.repository,
              ),
            }),
        detail: error.detail,
        cause: error.cause,
      });

  const readLinkSubject = Effect.fn("GitHubSourceControlProvider.readLinkSubject")(function* (
    input: { readonly cwd: string; readonly url: URL },
    repository: string,
    endpoint: string,
  ) {
    // The deadline covers choosing the account too, which can ask `gh` for a token.
    const result = yield* api
      .withRepositoryAccount(
        { host: input.url.host, repository },
        api.rest({
          host: input.url.host,
          operation: "resolveLink",
          path: endpoint,
          maxResponseBytes: 1_000_000,
        }),
      )
      .pipe(
        Effect.timeout("3 seconds"),
        Effect.mapError(
          (cause) =>
            new SourceControlProviderError({
              provider: SourceControlProviderKind.make("github"),
              operation: "resolveLink",
              cwd: input.cwd,
              detail: "The linked subject could not be read.",
              cause,
            }),
        ),
      );
    const subject = yield* decodeLinkSubject(result.body).pipe(
      Effect.mapError(
        (cause) =>
          new SourceControlProviderError({
            provider: SourceControlProviderKind.make("github"),
            operation: "resolveLink.decode",
            cwd: input.cwd,
            detail: "The linked subject could not be read.",
            cause,
          }),
      ),
    );
    return { title: subject.title, body: subject.body ?? null };
  });

  return SourceControlProvider.SourceControlProvider.of({
    kind: SourceControlProviderKind.make("github"),
    refineRepositoryIdentity,
    resolveRemoteWebHost: Effect.fn("GitHubSourceControlProvider.resolveRemoteWebHost")(
      ({ context }) => Effect.succeed(gitHubApiHostForRemote(context.remoteUrl)),
    ),
    // `gh pr list --head` matches the ref name alone, so an `owner:branch` selector silently
    // lists nothing while spending a GraphQL call. A bare branch also lists same-named branches
    // on other forks, so read a full page and let the owner check pick the right head. A default
    // branch collides with most forks, so its owner-qualified lookup has GitHub filter by owner.
    headBranchProbe: ({ headSelectors, ownerHeadSelector }) => ({
      headSelectors: ownerHeadSelector
        ? [ownerHeadSelector]
        : headSelectors.filter((selector) => !selector.includes(":")),
      limit: 100,
      batches: !ownerHeadSelector,
    }),
    readChangeRequestTemplate: Effect.fn("GitHubSourceControlProvider.readChangeRequestTemplate")(
      function ({ cwd, treeish }) {
        return GitHubChangeRequestTemplate.detect(cwd, treeish, git.execute);
      },
    ),
    // `createChangeRequest` targets what `resolveRepository` picks: GH_REPO when it parses, else
    // gh's pick among the checkout's remotes, led by the one `gh repo set-default` marked
    // (`gh-resolved`). An HTTPS remote keeps a non-default port in the context's host, and the
    // mark is then ignored.
    createsChangeRequestsIn: Effect.fn("GitHubSourceControlProvider.createsChangeRequestsIn")(
      function* ({ cwd, context, repository }) {
        const host = URL.canParse(context.provider.baseUrl)
          ? new URL(context.provider.baseUrl).host
          : null;
        const target = repository?.toLowerCase();
        const fromEnvironment = parseGitHubRepositorySelector(
          environment.GH_REPO ?? "",
          host ?? "",
        );
        if (fromEnvironment !== null) {
          const { host: targetHost, owner, name } = fromEnvironment;
          if (
            host === null ||
            target === undefined ||
            !URL.canParse(`https://${targetHost}`) ||
            new URL(`https://${targetHost}`).host !== host
          ) {
            return false;
          }
          const selected = `${owner}/${name}`.toLowerCase();
          return selected === target || (yield* sameRepository(host, selected, target));
        }
        const remotes = yield* readRemotes(cwd);
        const lookup = yield* SourceControlProvider.BranchLookup;
        if (lookup !== null) {
          if (remotes.complete) remotesByLookup.set(lookup, remotes);
          else remotesByLookup.delete(lookup);
        }
        const { locator } = resolveGitHubRepository({
          ...remotes,
          hostHint: host ?? undefined,
          defaultHost: host ?? "github.com",
        });
        return locator === null || `${locator.owner}/${locator.name}`.toLowerCase() === target;
      },
    ),
    sharesRepositoryNetwork: Effect.fn("GitHubSourceControlProvider.sharesRepositoryNetwork")(
      function* ({ host, repository, others }) {
        const network = yield* repositoryNetworkId(host, repository);
        if (network === null) return false;
        const otherNetworks = yield* Effect.forEach(
          others,
          // One unreadable remote says nothing about the others.
          (other) => repositoryNetworkId(host, other).pipe(Effect.orElseSucceed(() => null)),
          { concurrency: 4 },
        );
        return otherNetworks.includes(network);
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            providerError("sharesRepositoryNetwork", input.cwd, { repository: input.repository }),
          ),
        ),
    ),
    // `gh pr create` run in the checkout, as an agent in a Supaterm worktree often does, takes its base
    // from this key.
    recordBranchBase: Effect.fn("GitHubSourceControlProvider.recordBranchBase")(function ({
      cwd,
      branch,
      baseBranch,
    }) {
      return git
        .writeConfigValue({ cwd, key: `branch.${branch}.gh-merge-base`, value: baseBranch })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not record the branch base for gh", { cause }),
          ),
        );
    }),
    resolveLink: (input) => {
      // Automatic enrichment must not send ambient CLI credentials to a host from message text.
      if (input.url.host !== "github.com") return undefined;
      const match = /^\/([\w.-]+)\/([\w.-]+)\/(?:pull|issues)\/([1-9]\d*)(?:\/.*)?$/.exec(
        input.url.pathname,
      );
      if (!match) return undefined;
      return readLinkSubject(
        input,
        `${match[1]}/${match[2]}`,
        `repos/${match[1]}/${match[2]}/issues/${match[3]}`,
      );
    },
    listChangeRequests: Effect.fn("GitHubSourceControlProvider.listChangeRequests")(
      function (input) {
        // Background branch refreshes also look up open PRs. Only user actions may use the reserve.
        return Effect.all([SourceControlRateLimit.Interactive, takeLookupRemotes]).pipe(
          Effect.flatMap(([allowReserve, remotes]) =>
            listByHead({
              cwd: input.cwd,
              headSelector: input.headSelector,
              state: input.state,
              limit: input.limit ?? (input.state === "open" ? 1 : 20),
              host: contextHost(input.context),
              context: input.context,
              repository: input.repository,
              remotes,
              allowReserve,
            }),
          ),
          Effect.map((records) => records.map(toChangeRequest)),
          Effect.mapError(
            providerError("listChangeRequests", input.cwd, { reference: input.headSelector }),
          ),
        );
      },
    ),
    getChangeRequest: Effect.fn("GitHubSourceControlProvider.getChangeRequest")(function (input) {
      return readPullRequest({ ...input, host: contextHost(input.context) }).pipe(
        Effect.map(toChangeRequest),
        Effect.mapError(
          providerError("getChangeRequest", input.cwd, { reference: input.reference }),
        ),
      );
    }),
    createsDraftChangeRequests: true,
    refusesDuplicateChangeRequests: true,
    createChangeRequest: Effect.fn("GitHubSourceControlProvider.createChangeRequest")(
      function* (input) {
        const locator = yield* resolveRepository(input);
        const body = yield* fileSystem
          .readFileString(input.bodyFile)
          .pipe(
            Effect.mapError((cause) =>
              failure("The pull request description could not be read.", cause),
            ),
          );
        const response = yield* asAccountOf(
          locator,
          rest(
            {
              host: locator.host,
              operation: "createPullRequest",
              method: "POST",
              allowReserve: true,
              path: `repos/${encodeURIComponent(locator.owner)}/${encodeURIComponent(locator.name)}/pulls`,
              // Explicitly allow maintainer edits to match gh; the API default is undocumented.
              body: {
                base: input.baseRefName,
                head: input.headSelector,
                title: input.title,
                body,
                maintainer_can_modify: true,
                ...(input.draft === true ? { draft: true } : {}),
              },
            },
            repositoryUnreadable(locator),
          ),
        );
        // The pull request is open now, so a reply that cannot be read must not fail this.
        const decoded = decodeJsonBody(response.body);
        const record = Result.isSuccess(decoded) ? restPullRequestRecord(decoded.success) : null;
        if (record === null) return undefined;
        const base = Result.isSuccess(decoded)
          ? Option.getOrUndefined(decodeCreatedBase(decoded.success))?.base
          : undefined;
        return {
          ...toChangeRequest(record),
          ...(base === undefined
            ? {}
            : { intoDefaultBranch: base.ref === base.repo.default_branch }),
        };
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            providerError("createChangeRequest", input.cwd, { reference: input.headSelector }),
          ),
        ),
    ),
    getRepositoryCloneUrls: Effect.fn("GitHubSourceControlProvider.getRepositoryCloneUrls")(
      function* (input) {
        const fallbackHost = (
          input.host ??
          (yield* resolveRepository(input).pipe(
            Effect.map((locator) => locator.host),
            Effect.orElseSucceed(() => environment.GH_HOST ?? "github.com"),
          ))
        ).toLowerCase();
        const bareName = input.repository.trim().replace(/\.git$/i, "");
        const locator =
          parseGitHubRepositorySelector(input.repository, fallbackHost) ??
          (/^[^/\s]+$/.test(bareName)
            ? { host: fallbackHost, owner: yield* readViewerLogin(fallbackHost), name: bareName }
            : null);
        if (locator === null) {
          const detail = "Repositories are named owner/name.";
          return yield* failure(
            detail,
            new GitHubRepositoryLookupError({ userFacingDetail: detail }),
          );
        }
        return repositoryCloneUrls(
          yield* readRepository(locator).pipe(
            Effect.mapError((error) => {
              if (!isGitHubApiNotFoundError(error.cause)) return error;
              const detail = SourceControlProvider.repositoryNotFoundDetail(
                `${locator.owner}/${locator.name}`,
              );
              return failure(
                detail,
                new GitHubRepositoryLookupError({ userFacingDetail: detail, cause: error.cause }),
              );
            }),
          ),
        );
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            providerError("getRepositoryCloneUrls", input.cwd, { repository: input.repository }),
          ),
        ),
    ),
    createRepository: Effect.fn("GitHubSourceControlProvider.createRepository")(
      function* (input) {
        const locator = parseGitHubRepositorySelector(
          input.repository,
          (environment.GH_HOST ?? "github.com").toLowerCase(),
        );
        if (locator === null && input.repository.includes("/")) {
          const detail = "Repositories are named owner/name.";
          return yield* failure(
            detail,
            new GitHubRepositoryLookupError({ userFacingDetail: detail }),
          );
        }
        // An organization's repository is created by the account Settings choose for its owner.
        const asOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          locator === null
            ? effect
            : api.withRepositoryAccount({ host: locator.host, repository: locator.owner }, effect);
        const viewer = locator === null ? null : yield* asOwner(readViewerLogin(locator.host));
        const owner = locator?.owner ?? viewer;
        const name = locator?.name ?? input.repository.trim();
        const host = locator?.host ?? (environment.GH_HOST?.trim().toLowerCase() || "github.com");
        const isViewer = viewer !== null && owner?.toLowerCase() === viewer.toLowerCase();
        const response = yield* asOwner(
          rest(
            {
              host,
              operation: "createRepository",
              method: "POST",
              allowReserve: true,
              path:
                isViewer || owner === null
                  ? "user/repos"
                  : `orgs/${encodeURIComponent(owner)}/repos`,
              body: { name, private: input.visibility === "private" },
            },
            `No organization named ${owner ?? "that"} that this account can create repositories in.`,
          ),
        );
        const decoded = decodeRawRepository(response.body);
        if (Result.isFailure(decoded)) {
          return yield* failure("GitHub returned an invalid repository.", decoded.failure);
        }
        return repositoryCloneUrls(decoded.success);
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            providerError("createRepository", input.cwd, { repository: input.repository }),
          ),
        ),
    ),
    getDefaultBranch: Effect.fn("GitHubSourceControlProvider.getDefaultBranch")(
      function* (input) {
        const locator = yield* resolveRepository({
          cwd: input.cwd,
          host: contextHost(input.context),
          context: input.context,
        });
        const repository = yield* readRepository(locator);
        const branch = trimAsciiWhitespace(repository.default_branch ?? "");
        return branch.length > 0 ? branch : null;
      },
      (effect, input) => effect.pipe(Effect.mapError(providerError("getDefaultBranch", input.cwd))),
    ),
    checkoutChangeRequest: Effect.fn("GitHubSourceControlProvider.checkoutChangeRequest")(
      function (input) {
        return checkoutPullRequest(input).pipe(
          Effect.mapError(
            providerError("checkoutChangeRequest", input.cwd, { reference: input.reference }),
          ),
        );
      },
    ),
  });
});
