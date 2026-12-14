import { LocalStorage, OAuth, getPreferenceValues } from "@raycast/api";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

type RunStatus =
  | "idle"
  | "preparing"
  | "queued"
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  | "interrupted"
  | "failed"
  | "cancelled"
  | "rolled_back";

type ThreadListItem = {
  threadId: string;
  projectId: string;
  title: string;
  link?: string;
  status: RunStatus;
  latestRunId: string | null;
  waitingForInput: boolean;
  blockedOnThreadWait: boolean;
  pendingBackgroundTasks: ReadonlyArray<unknown>;
  updatedAt: string;
};

type Project = { id: string; title: string };

export type Attention = "needs-input" | "failed" | "working" | "ready";

export type Thread = {
  id: string;
  title: string;
  project: string;
  attention: Attention;
  updatedAt: number;
  webUrl: string | undefined;
  appUrl: string | undefined;
};

export type Snapshot =
  | { kind: "signed-out"; origin: string }
  | { kind: "unreachable"; origin: string | undefined; reason: string }
  | { kind: "ready"; origin: string; threads: ReadonlyArray<Thread> };

type StoredToken = { accessToken: string; expiresAt: number };

const ATTENTION_ORDER: ReadonlyArray<Attention> = ["needs-input", "failed", "working", "ready"];
const WORKING: ReadonlySet<RunStatus> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

const tokenKey = (origin: string) => `token:${origin}`;

class Unauthorized extends Error {}

export async function resolveOrigin(): Promise<string | undefined> {
  const { serverUrl } = getPreferenceValues<Preferences>();
  if (serverUrl?.trim()) return new URL(serverUrl.trim()).origin;
  try {
    const runtime = JSON.parse(
      await readFile(join(homedir(), ".supaterm", "userdata", "server-runtime.json"), "utf8"),
    ) as { origin?: string };
    return runtime.origin;
  } catch {
    return undefined;
  }
}

async function readToken(origin: string): Promise<string | undefined> {
  const raw = await LocalStorage.getItem<string>(tokenKey(origin));
  if (raw === undefined) return undefined;
  const token = JSON.parse(raw) as StoredToken;
  return token.expiresAt > Date.now() ? token.accessToken : undefined;
}

export const signOut = (origin: string) => LocalStorage.removeItem(tokenKey(origin));

const oauth = new OAuth.PKCEClient({
  redirectMethod: OAuth.RedirectMethod.Web,
  providerName: "Supaterm",
  providerIcon: "icon.png",
  description: "Connect Raycast to see your Supaterm threads. Raycast only gets read access.",
});

async function postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url} answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

export async function signIn(origin: string): Promise<void> {
  const endpoint = `${origin}/oauth/mcp/authorize`;
  const resource = `${origin}/mcp`;
  // Supaterm signs the redirect URI into the client id, so registration needs the URI Raycast will use.
  const { redirectURI } = await oauth.authorizationRequest({
    endpoint,
    clientId: "pending",
    scope: "",
  });
  const { client_id: clientId } = await postJson<{ client_id: string }>(
    `${origin}/oauth/mcp/register`,
    {
      client_name: "Raycast",
      redirect_uris: [redirectURI],
    },
  );
  const request = await oauth.authorizationRequest({
    endpoint,
    clientId,
    scope: "orchestration:read",
    extraParameters: { resource },
  });
  const { authorizationCode } = await oauth.authorize(request);
  const response = await fetch(`${origin}/oauth/mcp/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: authorizationCode,
      redirect_uri: request.redirectURI,
      client_id: clientId,
      code_verifier: request.codeVerifier,
      resource,
    }),
  });
  if (!response.ok) throw new Error(`Sign-in failed: ${await response.text()}`);
  const token = (await response.json()) as { access_token: string; expires_in: number };
  const stored: StoredToken = {
    accessToken: token.access_token,
    expiresAt: Date.now() + token.expires_in * 1000,
  };
  await LocalStorage.setItem(tokenKey(origin), JSON.stringify(stored));
}

async function withMcpSession<T>(
  origin: string,
  token: string,
  run: (call: (tool: string, args: Record<string, unknown>) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  const endpoint = `${origin}/mcp`;
  let sessionId: string | undefined;
  let nextId = 0;
  const post = async (message: Record<string, unknown>) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(sessionId === undefined ? {} : { "mcp-session-id": sessionId }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    });
    if (response.status === 401) throw new Unauthorized();
    if (!response.ok) throw new Error(`Supaterm answered ${response.status}.`);
    sessionId ??= response.headers.get("mcp-session-id") ?? undefined;
    return response.status === 202
      ? undefined
      : ((await response.json()) as { result?: unknown; error?: { message: string } });
  };
  await post({
    id: nextId++,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "supaterm-raycast", version: "1.0.0" },
    },
  });
  await post({ method: "notifications/initialized" });
  try {
    return await run(async (tool, args) => {
      const reply = await post({
        id: nextId++,
        method: "tools/call",
        params: { name: tool, arguments: args },
      });
      const result = reply?.result as
        | { isError?: boolean; structuredContent?: unknown }
        | undefined;
      if (reply?.error || result?.isError || result?.structuredContent === undefined) {
        throw new Error(reply?.error?.message ?? `${tool} failed.`);
      }
      return result.structuredContent;
    });
  } finally {
    await fetch(endpoint, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}`, "mcp-session-id": sessionId ?? "" },
    }).catch(() => undefined);
  }
}

function attentionOf(thread: ThreadListItem): Attention | undefined {
  if (thread.waitingForInput) return "needs-input";
  if (thread.status === "failed" || thread.status === "interrupted") return "failed";
  if (
    WORKING.has(thread.status) ||
    thread.blockedOnThreadWait ||
    thread.pendingBackgroundTasks.length > 0
  ) {
    return "working";
  }
  return thread.latestRunId === null ? undefined : "ready";
}

export function rankThreads(
  threads: ReadonlyArray<ThreadListItem>,
  projects: ReadonlyArray<Project>,
): ReadonlyArray<Thread> {
  const projectTitles = new Map(projects.map((project) => [project.id, project.title]));
  return threads
    .flatMap((thread): ReadonlyArray<Thread> => {
      const attention = attentionOf(thread);
      if (attention === undefined) return [];
      const path = thread.link === undefined ? undefined : new URL(thread.link).pathname;
      return [
        {
          id: thread.threadId,
          title: thread.title,
          project: projectTitles.get(thread.projectId) ?? "",
          attention,
          updatedAt: Date.parse(thread.updatedAt),
          webUrl: thread.link,
          appUrl: path === undefined ? undefined : `supaterm://threads${path}`,
        },
      ];
    })
    .sort(
      (a, b) =>
        ATTENTION_ORDER.indexOf(a.attention) - ATTENTION_ORDER.indexOf(b.attention) ||
        b.updatedAt - a.updatedAt,
    );
}

export async function loadSnapshot(): Promise<Snapshot> {
  const origin = await resolveOrigin();
  if (origin === undefined) {
    return { kind: "unreachable", origin, reason: "Supaterm isn't running on this Mac." };
  }
  const token = await readToken(origin);
  if (token === undefined) return { kind: "signed-out", origin };
  try {
    const [threadList, projectList] = await withMcpSession(origin, token, (call) =>
      Promise.all([
        call("supaterm_thread_list", {
          allProjects: true,
          done: false,
          snoozed: false,
          limit: 100,
        }),
        call("supaterm_project_list", {}),
      ]),
    );
    const { threads } = threadList as { threads: ReadonlyArray<ThreadListItem> };
    const { projects } = projectList as { projects: ReadonlyArray<Project> };
    return { kind: "ready", origin, threads: rankThreads(threads, projects) };
  } catch (error) {
    if (error instanceof Unauthorized) {
      await signOut(origin);
      return { kind: "signed-out", origin };
    }
    const reason =
      error instanceof TypeError
        ? `Can't reach Supaterm at ${origin}.`
        : error instanceof Error
          ? error.message
          : String(error);
    return { kind: "unreachable", origin, reason };
  }
}
