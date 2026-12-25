// The app.supaterm.com Worker bundles this file without a workspace install, so its imports
// must stay free of package dependencies.
import { trimMessageText } from "./messageText.ts";
import { parseUrl } from "./url.ts";

/**
 * A prompt link only fills a draft, since it may come from a stranger, and cannot pick a
 * runtime mode, branch, or worktree. Shared links are https because that is what Twitter and
 * GitHub make clickable; that origin only forwards them to `supaterm://`, which carries the same
 * paths, such as `/new?prompt=…&repo=owner/name`, into desktop and mobile.
 */
export const PROMPT_LINK_ORIGIN = "https://app.supaterm.com";

export const PROMPT_LINK_MAX_PROMPT_LENGTH = 8_000;

export interface PromptLinkRepository {
  /** Lower case, as repository keys spell it. */
  readonly host: string;
  /** The repository's path below the host, as written in the link: `owner/name`. */
  readonly path: string;
  /** The repository's browser URL, which also clones it. */
  readonly url: string;
}

export interface PromptLinkPullRequest {
  readonly repository: PromptLinkRepository;
  readonly number: number;
  readonly url: string;
}

/**
 * Reads the full URLs a link names. Only the client knows every source control host, so it
 * supplies this; null when no host it knows serves the URL.
 */
export interface PromptLinkSourceControl {
  readonly repository: (url: string) => PromptLinkRepository | null;
  readonly pullRequest: (url: string) => PromptLinkPullRequest | null;
}

export interface LinkedPrompt {
  readonly text: string;
  readonly hiddenCharacters: number;
}

export type NewThreadLink =
  | {
      readonly kind: "new";
      readonly prompt: LinkedPrompt;
      readonly repository: PromptLinkRepository | null;
      readonly provider: string | null;
      readonly model: string | null;
    }
  | {
      readonly kind: "pull-request";
      readonly pullRequest: PromptLinkPullRequest;
      readonly prompt: LinkedPrompt | null;
    };

export type PromptLinkResult<T, E extends string = string> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

// Hidden characters let models read instructions invisible to the person reviewing the prompt.
const HIDDEN_CHARACTERS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0D\uFEFF\uFFA0\uFFF0-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu;
// Numeric emoji ranges because Hermes lacks Unicode property escapes.
const isEmojiPart = (codePoint: number | undefined) =>
  codePoint !== undefined &&
  ((codePoint >= 0x1f000 && codePoint <= 0x1faff) ||
    (codePoint >= 0x2190 && codePoint <= 0x2bff) ||
    codePoint === 0xfe0f);

export function sanitizeLinkedPrompt(raw: string): LinkedPrompt {
  let hiddenCharacters = 0;
  const visible = Array.from(
    raw.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(HIDDEN_CHARACTERS, () => {
      hiddenCharacters++;
      return "";
    }),
  );
  const text = visible
    .filter((character, index) => {
      if (character !== "\u200D") return true;
      const kept =
        isEmojiPart(visible[index - 1]?.codePointAt(0)) &&
        isEmojiPart(visible[index + 1]?.codePointAt(0));
      if (!kept) hiddenCharacters++;
      return kept;
    })
    .join("");
  return { text: trimMessageText(text), hiddenCharacters };
}

// `owner/name` and `owner/name/123` (or `#123`) are short for GitHub.
const SHORT_FORM_HOST = "github.com";
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,37}[A-Za-z0-9-])?$/;
const NAME = /^[A-Za-z0-9._-]{1,100}$/;

function shortFormRepositoryUrl(owner: string, name: string): string | null {
  const trimmedName = name.replace(/\.git$/i, "");
  return OWNER.test(owner) && NAME.test(trimmedName) && !/^\.+$/.test(trimmedName)
    ? `https://${SHORT_FORM_HOST}/${owner}/${trimmedName}`
    : null;
}

/** How a link names its repository to the person opening it: the host too, unless GitHub. */
export function promptLinkRepositoryName(repository: PromptLinkRepository): string {
  return repository.host === SHORT_FORM_HOST
    ? repository.path
    : `${repository.host}/${repository.path}`;
}

function readRepository(
  value: string,
  sourceControl: PromptLinkSourceControl,
): PromptLinkRepository | null {
  const trimmed = value.trim();
  const short = /^([^/\s:]+)\/([^/\s]+)$/.exec(trimmed);
  const url = short?.[1] && short[2] ? shortFormRepositoryUrl(short[1], short[2]) : trimmed;
  return url === null ? null : sourceControl.repository(url);
}

function readPullRequest(
  value: string,
  sourceControl: PromptLinkSourceControl,
): PromptLinkPullRequest | null {
  const trimmed = value.trim();
  const short = /^([^/\s#:]+)\/([^/\s#]+)(?:\/|#)(\d+)$/.exec(trimmed);
  if (!short?.[1] || !short[2] || !short[3]) return sourceControl.pullRequest(trimmed);
  const repositoryUrl = shortFormRepositoryUrl(short[1], short[2]);
  return repositoryUrl === null
    ? null
    : sourceControl.pullRequest(`${repositoryUrl}/pull/${short[3]}`);
}

export type PromptLinkError =
  | "prompt-too-long"
  | "prompt-only-hidden"
  | "unreadable-pull-request"
  | "missing-prompt"
  | "unreadable-repository";

function englishPromptLinkError(error: PromptLinkError): string {
  switch (error) {
    case "prompt-too-long":
      return `This prompt is longer than ${PROMPT_LINK_MAX_PROMPT_LENGTH.toLocaleString("en-US")} characters, so Supaterm did not open it.`;
    case "prompt-only-hidden":
      return "This prompt had only hidden characters, so it may be malicious. Supaterm did not open it.";
    case "unreadable-pull-request":
      return "This link names a pull request Supaterm cannot read.";
    case "missing-prompt":
      return "This link has no prompt.";
    case "unreadable-repository":
      return "This link names a repository Supaterm cannot read.";
  }
}

export function readPrompt(
  params: URLSearchParams,
): PromptLinkResult<LinkedPrompt | null, PromptLinkError> {
  const raw = params.get("prompt");
  if (raw === null) return { ok: true, value: null };
  if (raw.length > PROMPT_LINK_MAX_PROMPT_LENGTH) {
    return { ok: false, error: "prompt-too-long" };
  }
  const prompt = sanitizeLinkedPrompt(raw);
  if (prompt.text.length === 0 && prompt.hiddenCharacters > 0) {
    return { ok: false, error: "prompt-only-hidden" };
  }
  return { ok: true, value: prompt.text.length > 0 ? prompt : null };
}

const optionalParam = (params: URLSearchParams, key: string) => params.get(key)?.trim() || null;

export function parseNewThreadLink(
  search: string,
  sourceControl: PromptLinkSourceControl,
  describe: (error: PromptLinkError) => string = englishPromptLinkError,
): PromptLinkResult<NewThreadLink> {
  const params = new URLSearchParams(search);
  const prompt = readPrompt(params);
  if (!prompt.ok) return { ok: false, error: describe(prompt.error) };
  const pr = params.get("pr");
  if (pr !== null) {
    const pullRequest = readPullRequest(pr, sourceControl);
    if (pullRequest === null) {
      return { ok: false, error: describe("unreadable-pull-request") };
    }
    return { ok: true, value: { kind: "pull-request", pullRequest, prompt: prompt.value } };
  }
  if (prompt.value === null) return { ok: false, error: describe("missing-prompt") };
  const repo = params.get("repo");
  const repository = repo === null ? null : readRepository(repo, sourceControl);
  if (repo !== null && repository === null) {
    return { ok: false, error: describe("unreadable-repository") };
  }
  return {
    ok: true,
    value: {
      kind: "new",
      prompt: prompt.value,
      repository,
      provider: optionalParam(params, "provider")?.toLowerCase() ?? null,
      model: optionalParam(params, "model"),
    },
  };
}

export function parseThreadLinkPrompt(
  search: string,
  describe: (error: PromptLinkError) => string = englishPromptLinkError,
): PromptLinkResult<LinkedPrompt | null> {
  const prompt = readPrompt(new URLSearchParams(search));
  return prompt.ok ? prompt : { ok: false, error: describe(prompt.error) };
}

export function withoutPromptLinkParams(search: string): string {
  const params = new URLSearchParams(search);
  for (const key of ["prompt", "repo", "pr", "provider", "model"]) params.delete(key);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

export function buildNewThreadLink(input: {
  readonly prompt: string;
  readonly repository?: PromptLinkRepository | null;
  readonly provider?: string | null;
  readonly model?: string | null;
}): string {
  const url = new URL("/new", PROMPT_LINK_ORIGIN);
  url.searchParams.set("prompt", input.prompt);
  if (input.repository) {
    const { host, path, url: repositoryUrl } = input.repository;
    url.searchParams.set("repo", host === SHORT_FORM_HOST ? path : repositoryUrl);
  }
  if (input.provider) url.searchParams.set("provider", input.provider);
  if (input.provider && input.model) url.searchParams.set("model", input.model);
  return url.toString();
}

const APP_SCHEME = /^supaterm(?:-[a-z]+)?:$/;
const THREAD_PATH = /^\/([^/]+)\/([^/]+)\/?$/;

/** First path segments of the web app's own pages, which no environment is named after. */
export const NON_THREAD_SEGMENTS: ReadonlySet<string> = new Set([
  ".well-known",
  "api",
  "assets",
  "attachments",
  "draft",
  "linked",
  "mcp",
  "new",
  "oauth",
  "pair",
  "projects",
  "settings",
]);

/** Names the web address a thread link falls back to: after `#` in a shared link, a query inside the app. */
export const THREAD_LINK_WEB_ORIGIN_PARAM = "at";

/**
 * A web origin read from a link, which anyone may have written: http or https only, and never the
 * link page itself, which would hand the link back to the app.
 */
export function readThreadLinkWebOrigin(value: string | null | undefined): string | null {
  const url = value ? parseUrl(value) : null;
  return url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.origin !== PROMPT_LINK_ORIGIN
    ? url.origin
    : null;
}

export function threadWebUrl(webOrigin: string, environmentId: string, threadId: string): string {
  return `${webOrigin}/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}

/**
 * The thread link handed to people outside Supaterm. Phones and Macs with the app open it there;
 * elsewhere `app.supaterm.com` offers the app and the web UI at `webOrigin`. That origin rides in
 * the fragment, which browsers never send, so the hosted page's server does not learn it.
 */
export function buildHostedThreadLink(input: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly webOrigin: string;
}): string {
  return `${threadWebUrl(PROMPT_LINK_ORIGIN, input.environmentId, input.threadId)}#${THREAD_LINK_WEB_ORIGIN_PARAM}=${input.webOrigin}`;
}

/** The environment and thread a web path names: `/<environment>/<thread>`. */
export function readThreadPath(pathname: string) {
  const thread = THREAD_PATH.exec(pathname);
  if (!thread) return null;
  try {
    const environmentId = decodeURIComponent(thread[1]!);
    return NON_THREAD_SEGMENTS.has(environmentId)
      ? null
      : { environmentId, threadId: decodeURIComponent(thread[2]!) };
  } catch {
    return null;
  }
}

export function readHostedThreadLink(value: string) {
  const url = parseUrl(value);
  const thread = url?.origin === PROMPT_LINK_ORIGIN ? readThreadPath(url.pathname) : null;
  return url && thread
    ? {
        ...thread,
        webOrigin: readThreadLinkWebOrigin(
          new URLSearchParams(url.hash.slice(1)).get(THREAD_LINK_WEB_ORIGIN_PARAM),
        ),
      }
    : null;
}

/** The app's own route for a link it can open: `/new?…` or `/<environment>/<thread>?…`. */
export function promptLinkAppPath(value: string): string | null {
  const url = parseUrl(value);
  if (!url) return null;
  if (APP_SCHEME.test(url.protocol)) {
    if (url.host === "new" && (url.pathname === "" || url.pathname === "/")) {
      return `/new${url.search}`;
    }
    const thread = url.host === "threads" ? THREAD_PATH.exec(url.pathname) : null;
    return thread ? `/${thread[1]}/${thread[2]}${url.search}` : null;
  }
  if (url.origin !== PROMPT_LINK_ORIGIN) return null;
  if (url.pathname === "/new" || url.pathname === "/new/") return `/new${url.search}`;
  const hosted = readHostedThreadLink(value);
  if (hosted === null) return null;
  const params = new URLSearchParams(url.search);
  if (hosted.webOrigin === null) params.delete(THREAD_LINK_WEB_ORIGIN_PARAM);
  else params.set(THREAD_LINK_WEB_ORIGIN_PARAM, hosted.webOrigin);
  const search = params.toString();
  return `${url.pathname.replace(/\/$/, "")}${search ? `?${search}` : ""}`;
}

export function promptLinkDeepLink(appPath: string, scheme = "supaterm"): string {
  const url = new URL(appPath, "https://app.invalid");
  const host = url.pathname === "/new" ? "new" : `threads${url.pathname}`;
  return `${scheme}://${host}${url.search}`;
}
