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

type Environment = { id: string; label: string | undefined };

export type ActivityStatus = "user_input" | "failed" | "starting" | "working" | "completed";

export type Thread = {
  id: string;
  title: string;
  project: string;
  machine: string | undefined;
  status: ActivityStatus;
  updatedAt: number;
  webUrl: string | undefined;
  appUrl: string | undefined;
};

export type Snapshot =
  | { kind: "signed-out"; origin: string }
  | { kind: "unreachable"; origin: string | undefined; reason: string }
  | { kind: "ready"; origin: string; threads: ReadonlyArray<Thread> };

type StoredToken = { accessToken: string; expiresAt: number };

const PRIORITY: Record<ActivityStatus, number> = {
  user_input: 0,
  failed: 1,
  starting: 2,
  working: 2,
  completed: 3,
};
const STARTING: ReadonlySet<RunStatus> = new Set(["preparing", "queued", "starting"]);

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

function activityOf(thread: ThreadListItem): ActivityStatus | undefined {
  if (thread.waitingForInput) return "user_input";
  if (thread.status === "failed" || thread.status === "interrupted") return "failed";
  if (STARTING.has(thread.status)) return "starting";
  if (
    thread.status === "running" ||
    thread.status === "waiting" ||
    thread.blockedOnThreadWait ||
    thread.pendingBackgroundTasks.length > 0
  ) {
    return "working";
  }
  return thread.latestRunId === null ? undefined : "completed";
}

function threadsIn(
  environment: Environment,
  items: ReadonlyArray<ThreadListItem>,
  projects: ReadonlyArray<Project>,
): ReadonlyArray<Thread> {
  const projectTitles = new Map(projects.map((project) => [project.id, project.title]));
  return items.flatMap((thread): ReadonlyArray<Thread> => {
    const status = activityOf(thread);
    if (status === undefined) return [];
    return [
      {
        id: `${environment.id}/${thread.threadId}`,
        title: thread.title,
        project: projectTitles.get(thread.projectId) ?? "",
        machine: environment.label,
        status,
        updatedAt: Date.parse(thread.updatedAt),
        webUrl: thread.link?.startsWith("http") ? thread.link : undefined,
        appUrl: `supaterm://threads/${environment.id}/${encodeURIComponent(thread.threadId)}`,
      },
    ];
  });
}

const byPriority = (a: Thread, b: Thread) =>
  PRIORITY[a.status] - PRIORITY[b.status] || b.updatedAt - a.updatedAt;

export async function loadSnapshot(): Promise<Snapshot> {
  const origin = await resolveOrigin();
  if (origin === undefined) {
    return { kind: "unreachable", origin, reason: "Supaterm isn't running on this Mac." };
  }
  const token = await readToken(origin);
  if (token === undefined) return { kind: "signed-out", origin };
  try {
    const threads = await withMcpSession(origin, token, async (call) => {
      const load = async (environment: Environment) => {
        const scope = environment.label === undefined ? {} : { environmentId: environment.id };
        const [threadList, projectList] = await Promise.all([
          call("supaterm_thread_list", {
            ...scope,
            allProjects: true,
            done: false,
            snoozed: false,
            includeSubagents: false,
            limit: 100,
          }),
          call("supaterm_project_list", scope),
        ]);
        const { threads } = threadList as { threads: ReadonlyArray<ThreadListItem> };
        const { projects } = projectList as { projects: ReadonlyArray<Project> };
        return threadsIn(environment, threads, projects);
      };
      const { environmentId, links } = (await call("supaterm_environment_links", {})) as {
        environmentId: string;
        links: ReadonlyArray<{ environmentId: string; label: string; status: string }>;
      };
      const linked = links
        .filter((link) => link.status === "reachable")
        .map((link) => load({ id: link.environmentId, label: link.label }).catch(() => []));
      const lists = await Promise.all([load({ id: environmentId, label: undefined }), ...linked]);
      return lists.flat().sort(byPriority);
    });
    return { kind: "ready", origin, threads };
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
