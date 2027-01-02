#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-fetch -- Standalone replay subprocess uses native stdio, fetch and timers.
/**
 * A free ACP agent for dev servers. It plays recorded ACP transcripts with simulated
 * streaming, so the real adapter, orchestration, and UI run without a paid model.
 * Each scenario is a "model"; each prompt plays the next recorded turn.
 * Unlike acp-replay-agent.ts, it does not assert the client's frames.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";

interface LogicalFrame {
  readonly kind: "notification" | "request" | "response";
  readonly method: string;
  readonly params?: unknown;
  readonly result?: unknown;
}

interface ReplayEntry {
  readonly type: "emit_inbound" | "expect_outbound" | "runtime_exit" | "transcript_start";
  readonly frame?: LogicalFrame;
  readonly afterMs?: number;
}

interface JsonRpcMessage {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: unknown;
  readonly error?: unknown;
}

type ReplayFrame = { readonly frame: LogicalFrame; readonly afterMs?: number };

export interface ReplayTurn {
  /** Frames the agent sends: session updates and agent-to-client requests. */
  readonly frames: ReadonlyArray<ReplayFrame>;
  readonly stopReason: string;
  /** Frames recorded after the prompt's response: work that outlived the turn. Played on v2. */
  readonly after: ReadonlyArray<ReplayFrame>;
}

const FIXTURES = "../testkit/fixtures";

// Recorded fixtures the replay tests already pin, plus a hand-written UI showcase.
// Use acpRegistry transcripts: vendor transcripts carry state in frames this agent drops.
export const SCENARIOS = [
  { id: "showcase", name: "Showcase", file: "./dev-replay/showcase_transcript.ndjson" },
  { id: "worst-case", name: "Worst case", file: "./dev-replay/worst_case_transcript.ndjson" },
  { id: "typography", name: "Typography", file: "./dev-replay/typography_transcript.ndjson" },
  {
    id: "todo-list",
    name: "Plan and reads",
    file: `${FIXTURES}/todo_list/registry_transcript.ndjson`,
  },
  {
    id: "approval",
    name: "Write approval",
    file: `${FIXTURES}/tool_call_read_only_on_request/registry_transcript.ndjson`,
  },
  {
    id: "question",
    name: "Question",
    file: `${FIXTURES}/acp_elicitation/registry_transcript.ndjson`,
  },
  {
    id: "multi-turn",
    name: "Multi turn",
    file: `${FIXTURES}/multi_turn/registry_transcript.ndjson`,
  },
  {
    id: "command-output",
    name: "Command output",
    file: "./dev-replay/command_output_transcript.ndjson",
  },
  {
    id: "delegate-remote",
    name: "Delegate to a linked environment",
    file: "./dev-replay/delegate_remote_transcript.ndjson",
  },
  {
    id: "captain",
    name: "Captain",
    file: "./dev-replay/captain_transcript.ndjson",
    // Each report from a thread is a prompt; starting over would delegate the work again.
    holdsLastTurn: true,
  },
  {
    id: "remote-child",
    name: "E2E suite run",
    file: "./dev-replay/remote_child_transcript.ndjson",
  },
  // scripts/metrics/web/client-metrics.ts: a heavy timeline that seeds fast, and a turn that streams for minutes.
  { id: "bench-heavy", name: "Heavy turn", file: "./dev-replay/bench_heavy_transcript.ndjson" },
  { id: "bench-stream", name: "Long stream", file: "./dev-replay/bench_stream_transcript.ndjson" },
] as const;

// `--acp-v2` offers these instead: subagents and background terminals exist only on v2 state
// updates. `<child:name>` names a subagent session; frames after the response outlive the turn.
export const V2_SCENARIOS = [
  { id: "subagents", name: "Subagents", file: "./dev-replay/v2_subagents_transcript.ndjson" },
  {
    id: "background-shell",
    name: "Background shell",
    file: "./dev-replay/v2_background_shell_transcript.ndjson",
  },
] as const;

const PROTOCOL_V2 = process.argv.includes("--acp-v2");

// Session setup and vendor state stay out: they would replace the replay agent's own models.
const REPLAYED_UPDATES = new Set([
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
  "plan_update",
  "plan_removed",
  "session_info_update",
  "usage_update",
]);

const MCP_CALL = "supaterm/mcp_call";

// Only requests that ask the user. A replayed terminal/create would run a real command.
// `supaterm/mcp_call` is this agent's own: it calls a Supaterm tool over the session's MCP server.
const REPLAYED_REQUESTS = new Set(["session/request_permission", "elicitation/create", MCP_CALL]);

const CHUNK_DELAY_MS = 30;
const FRAME_DELAY_MS = 250;
// Tests shorten every wait with SUPATERM_DEV_REPLAY_MAX_DELAY_MS.
const delayCapSetting = Number(process.env.SUPATERM_DEV_REPLAY_MAX_DELAY_MS);
const DELAY_CAP_MS = delayCapSetting >= 0 ? delayCapSetting : Infinity;
const MAX_RECORDED_DELAY_MS = Math.min(2_000, DELAY_CAP_MS);
const MAX_BACKGROUND_DELAY_MS = Math.min(60_000, DELAY_CAP_MS);
const WORDS_PER_CHUNK = 3;

function isReplayedFrame(frame: LogicalFrame, protocolV2: boolean): boolean {
  if (frame.kind === "request") return REPLAYED_REQUESTS.has(frame.method);
  if (frame.kind !== "notification" || frame.method !== "session/update") return false;
  // v2 transcripts are hand-written for this agent, so every update in them is meant to play.
  if (protocolV2) return true;
  const update = (frame.params as { update?: { sessionUpdate?: unknown } } | undefined)?.update;
  return typeof update?.sessionUpdate === "string" && REPLAYED_UPDATES.has(update.sessionUpdate);
}

/** Splits a recorded transcript into the turns that follow each `session/prompt`. */
export function parseReplayTurns(ndjson: string, protocolV2 = false): ReadonlyArray<ReplayTurn> {
  const turns: Array<{
    frames: Array<ReplayFrame>;
    stopReason: string;
    after: Array<ReplayFrame>;
  }> = [];
  // Frames after a prompt's response belong to background work, not to that turn.
  let turn: (typeof turns)[number] | undefined;
  let ended: (typeof turns)[number] | undefined;
  for (const line of ndjson.split("\n")) {
    if (line.trim().length === 0) continue;
    const entry = JSON.parse(line) as ReplayEntry;
    const frame = entry.frame;
    if (frame === undefined) continue;
    if (
      entry.type === "expect_outbound" &&
      frame.kind === "request" &&
      frame.method === "session/prompt"
    ) {
      turn = { frames: [], stopReason: "end_turn", after: [] };
      turns.push(turn);
      ended = undefined;
      continue;
    }
    if (entry.type !== "emit_inbound") continue;
    if (turn !== undefined && frame.kind === "response" && frame.method === "session/prompt") {
      const stopReason = (frame.result as { stopReason?: unknown } | undefined)?.stopReason;
      if (typeof stopReason === "string") turn.stopReason = stopReason;
      ended = turn;
      turn = undefined;
      continue;
    }
    const target = turn?.frames ?? ended?.after;
    if (target !== undefined && isReplayedFrame(frame, protocolV2)) {
      target.push(entry.afterMs === undefined ? { frame } : { frame, afterMs: entry.afterMs });
    }
  }
  return turns;
}

/** Splits streamed text into small chunks so the client sees real deltas. */
export function streamChunks(text: string): ReadonlyArray<string> {
  const words = text.match(/\S+\s*|\s+/g) ?? [];
  const chunks: Array<string> = [];
  for (let index = 0; index < words.length; index += WORDS_PER_CHUNK) {
    chunks.push(words.slice(index, index + WORDS_PER_CHUNK).join(""));
  }
  return chunks.length === 0 ? [text] : chunks;
}

/**
 * Values a recording can name as `<var:name>`, read per turn from the JSON file at
 * SUPATERM_DEV_REPLAY_VARS, for ids that change every run such as another environment's.
 */
function readReplayVars(): Record<string, string> {
  const file = process.env.SUPATERM_DEV_REPLAY_VARS;
  if (file === undefined || file === "") return {};
  try {
    return JSON.parse(NodeFS.readFileSync(file, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

// v2 transcripts also key messages and terminals per prompt: the client keys rows by them.
const PER_TURN_KEYS = new Set(
  PROTOCOL_V2 ? ["toolCallId", "messageId", "terminalId"] : ["toolCallId"],
);

/** Fills the live session, workspace, and per-prompt ids, so repeated turns add rows. */
function materialize(
  value: unknown,
  live: {
    readonly sessionId: string;
    readonly workspace: string;
    readonly turnKey: string;
    readonly vars: Record<string, string>;
  },
): unknown {
  if (typeof value === "string") {
    return value
      .replaceAll("<workspace>", () => live.workspace)
      .replace(/<var:([\w-]+)>/g, (match, name: string) => live.vars[name] ?? match)
      .replaceAll("<session-id>", () => live.sessionId)
      .replaceAll(/<child:([^>]+)>/g, (_, name: string) => `${live.turnKey}-${name}`);
  }
  if (Array.isArray(value)) return value.map((entry) => materialize(entry, live));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === "sessionId" && !String(entry).startsWith("<child:")
        ? live.sessionId
        : PER_TURN_KEYS.has(key)
          ? `${live.turnKey}-${String(entry)}`
          : materialize(entry, live),
    ]),
  );
}

/** The tool call a permission answer rejected, if the user declined or cancelled. */
function permissionRejectedToolCallId(request: LogicalFrame, answer: unknown): string | undefined {
  if (request.method !== "session/request_permission") return undefined;
  const params = request.params as {
    toolCall?: { toolCallId?: string };
    options?: ReadonlyArray<{ optionId: string; kind: string }>;
  };
  const outcome = (answer as { outcome?: { outcome?: string; optionId?: string } } | undefined)
    ?.outcome;
  const chosen = params.options?.find((option) => option.optionId === outcome?.optionId);
  const rejected = outcome?.outcome !== "selected" || chosen?.kind.startsWith("reject") === true;
  return rejected ? params.toolCall?.toolCallId : undefined;
}

interface McpServer {
  readonly endpoint: string;
  readonly authorization: string;
}

/** The Supaterm MCP server Supaterm hands the agent in session/new, through the stdio bridge's env. */
function supatermMcpServer(servers: unknown): McpServer | undefined {
  if (!Array.isArray(servers)) return undefined;
  for (const server of servers as ReadonlyArray<{
    env?: ReadonlyArray<{ name: string; value: string }>;
  }>) {
    const env = new Map((server.env ?? []).map((entry) => [entry.name, entry.value]));
    const endpoint = env.get("SUPATERM_ACP_MCP_ENDPOINT");
    const authorization = env.get("SUPATERM_ACP_MCP_AUTHORIZATION");
    if (endpoint !== undefined && authorization !== undefined) return { endpoint, authorization };
  }
  return undefined;
}

/** One MCP tools/call over streamable HTTP: initialize, initialized, then the call. */
async function callSupatermTool(server: McpServer, name: string, args: unknown): Promise<unknown> {
  let sessionHeader: string | undefined;
  const post = async (body: object) => {
    const response = await fetch(server.endpoint, {
      method: "POST",
      headers: {
        authorization: server.authorization,
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...(sessionHeader === undefined ? {} : { "mcp-session-id": sessionHeader }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    });
    sessionHeader = response.headers.get("mcp-session-id") ?? sessionHeader;
    const text = await response.text();
    // A streamed answer carries the JSON-RPC message on a `data:` line.
    const data = text.split("\n").find((line) => line.startsWith("data:"));
    return text.length === 0 ? undefined : JSON.parse(data === undefined ? text : data.slice(5));
  };
  await post({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "supaterm-dev-replay", version: "1" },
    },
  });
  await post({ method: "notifications/initialized" });
  return post({ id: 2, method: "tools/call", params: { name, arguments: args } });
}

function runAgent(): void {
  const scenarios: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly file: string;
    readonly holdsLastTurn?: boolean;
  }> = PROTOCOL_V2 ? V2_SCENARIOS : SCENARIOS;
  const defaultScenario = scenarios[0]!;
  const turnsByScenario = new Map<string, ReadonlyArray<ReplayTurn>>();
  const loadTurns = (scenarioId: string) => {
    const cached = turnsByScenario.get(scenarioId);
    if (cached !== undefined) return cached;
    const scenario = scenarios.find((candidate) => candidate.id === scenarioId) ?? defaultScenario;
    const turns = parseReplayTurns(
      NodeFS.readFileSync(new URL(scenario.file, import.meta.url), "utf8"),
      PROTOCOL_V2,
    );
    turnsByScenario.set(scenarioId, turns);
    return turns;
  };

  const sessions = new Map<
    string,
    {
      cwd: string;
      model: string;
      promptCount: number;
      cancel: (() => void) | undefined;
      /** Stops work a v2 turn left running. */
      mcp: McpServer | undefined;
      readonly background: AbortController;
    }
  >();
  const pendingAgentRequests = new Map<string, (result: unknown) => void>();
  let nextAgentRequestId = 1;

  const send = (message: JsonRpcMessage) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const sendUpdate = (sessionId: string, update: Record<string, unknown>) =>
    send({ method: "session/update", params: { sessionId, update } });
  // Resolves when `promise` settles or the turn is cancelled, whichever comes first.
  const untilAbort = (promise: Promise<unknown>, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal.aborted) return resolve();
      const onAbort = () => resolve();
      signal.addEventListener("abort", onAbort, { once: true });
      void promise.then(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      });
    });
  const sleep = (ms: number, signal: AbortSignal, maxMs = MAX_RECORDED_DELAY_MS) =>
    untilAbort(new Promise((resolve) => setTimeout(resolve, Math.min(ms, maxMs))), signal);

  const playTurn = async (
    sessionId: string,
    frames: ReadonlyArray<ReplayFrame>,
    signal: AbortSignal,
    live: {
      readonly sessionId: string;
      readonly workspace: string;
      readonly turnKey: string;
      readonly vars: Record<string, string>;
    },
    maxDelayMs = MAX_RECORDED_DELAY_MS,
  ): Promise<"cancelled" | undefined> => {
    const session = sessions.get(sessionId)!;
    for (const recorded of frames) {
      const frame = materialize(recorded.frame, live) as LogicalFrame;
      if (frame.kind === "request" && frame.method === MCP_CALL) {
        await sleep(recorded.afterMs ?? FRAME_DELAY_MS, signal);
        if (signal.aborted) return;
        const call = frame.params as { name: string; arguments?: unknown };
        if (session.mcp === undefined) {
          process.stderr.write(`dev replay agent has no Supaterm MCP server for ${call.name}\n`);
          continue;
        }
        // Real agents report the tools they call, and a captain's chat is built from those reports.
        const toolCallId = NodeCrypto.randomUUID();
        sendUpdate(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId,
          title: `mcp__supaterm__${call.name}`,
          kind: "other",
          status: "in_progress",
          rawInput: call.arguments ?? {},
        });
        const result = await callSupatermTool(session.mcp, call.name, call.arguments ?? {}).catch(
          (error: unknown) => ({ error: String(error) }),
        );
        const answer = result as
          | { error?: unknown; result?: { isError?: boolean; structuredContent?: unknown } }
          | undefined;
        const failed = answer?.error !== undefined || answer?.result?.isError === true;
        sendUpdate(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: failed ? "failed" : "completed",
          rawOutput: answer?.result?.structuredContent ?? answer?.result ?? answer,
        });
        if (failed) {
          process.stderr.write(
            `dev replay agent: ${call.name} failed: ${JSON.stringify(result)}\n`,
          );
        }
        continue;
      }
      if (frame.kind === "request") {
        await sleep(recorded.afterMs ?? FRAME_DELAY_MS, signal, maxDelayMs);
        if (signal.aborted) return;
        const id = nextAgentRequestId++;
        let answer: unknown;
        const response = new Promise((resolve) =>
          pendingAgentRequests.set(String(id), (result) => resolve((answer = result))),
        );
        send({ id, method: frame.method, params: frame.params as Record<string, unknown> });
        await untilAbort(response, signal);
        pendingAgentRequests.delete(String(id));
        // The client answers "cancelled" when the user stops the turn mid-request.
        const outcome = (answer as { outcome?: { outcome?: string } } | undefined)?.outcome;
        if (signal.aborted || outcome?.outcome === "cancelled") return "cancelled";
        const toolCallId = permissionRejectedToolCallId(frame, answer);
        if (toolCallId === undefined) continue;
        // The recording only has the approved path, so a rejection ends the turn here.
        send({
          method: "session/update",
          params: {
            sessionId,
            update: { sessionUpdate: "tool_call_update", toolCallId, status: "failed" },
          },
        });
        return;
      }
      const params = frame.params as { update: { sessionUpdate: string; content?: unknown } };
      const content = params.update.content as { type?: string; text?: string } | undefined;
      const text =
        (params.update.sessionUpdate === "agent_message_chunk" ||
          params.update.sessionUpdate === "agent_thought_chunk") &&
        content?.type === "text"
          ? content.text
          : undefined;
      // Live recordings hold one frame per token, so text defaults to the chunk pace.
      const firstDelay = recorded.afterMs ?? (text === undefined ? FRAME_DELAY_MS : CHUNK_DELAY_MS);
      const chunks = text === undefined ? [undefined] : streamChunks(text);
      for (const [index, chunk] of chunks.entries()) {
        await sleep(index === 0 ? firstDelay : CHUNK_DELAY_MS, signal, maxDelayMs);
        if (signal.aborted) return;
        send({
          method: frame.method,
          params:
            chunk === undefined
              ? params
              : { ...params, update: { ...params.update, content: { ...content, text: chunk } } },
        });
      }
    }
  };

  const modelConfigOptions = (currentValue: string) => [
    {
      configId: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue,
      options: scenarios.map((scenario) => ({ value: scenario.id, name: scenario.name })),
    },
  ];
  const openSession = (sessionId: string, cwd: unknown, mcpServers?: unknown) =>
    sessions.set(sessionId, {
      cwd: typeof cwd === "string" ? cwd : process.cwd(),
      model: defaultScenario.id,
      promptCount: 0,
      cancel: undefined,
      mcp: supatermMcpServer(mcpServers),
      background: new AbortController(),
    });
  const selectScenario = (sessionId: unknown, scenarioId: unknown) => {
    if (!scenarios.some((scenario) => scenario.id === scenarioId)) {
      throw Object.assign(new Error(`Unknown replay scenario ${String(scenarioId)}`), {
        code: -32602,
      });
    }
    const session = sessions.get(String(sessionId));
    if (session !== undefined && session.model !== scenarioId) {
      session.model = String(scenarioId);
      session.promptCount = 0;
    }
  };

  const handleRequest = async (message: JsonRpcMessage): Promise<unknown> => {
    const params = message.params ?? {};
    switch (message.method) {
      case "initialize":
        return PROTOCOL_V2
          ? {
              protocolVersion: 2,
              info: { name: "supaterm-dev-replay", version: "1" },
              capabilities: { session: { prompt: { audio: {}, embeddedContext: {} } } },
            }
          : {
              protocolVersion: 1,
              agentCapabilities: {
                loadSession: true,
                // Lets voice notes send raw audio in dev; replayed turns ignore the prompt.
                promptCapabilities: { image: false, audio: true, embeddedContext: true },
              },
              authMethods: [],
              agentInfo: { name: "supaterm-dev-replay", version: "1" },
            };
      case "session/new":
      case "session/load":
      case "session/resume": {
        // Supaterm starts one agent process per thread, so ids must be unique across processes.
        // Loading after a restart keeps the thread usable; Supaterm already holds its history.
        const sessionId =
          message.method === "session/new" ? NodeCrypto.randomUUID() : String(params.sessionId);
        openSession(sessionId, params.cwd, params.mcpServers);
        const setup = PROTOCOL_V2
          ? { configOptions: modelConfigOptions(defaultScenario.id) }
          : {
              models: {
                currentModelId: defaultScenario.id,
                availableModels: scenarios.map((scenario) => ({
                  modelId: scenario.id,
                  name: scenario.name,
                })),
              },
            };
        return { ...(message.method === "session/new" ? { sessionId } : {}), ...setup };
      }
      case "session/set_model":
        selectScenario(params.sessionId, params.modelId);
        return {};
      case "session/set_config_option": {
        if (params.configId === "model") selectScenario(params.sessionId, params.value);
        const session = sessions.get(String(params.sessionId));
        return { configOptions: modelConfigOptions(session?.model ?? defaultScenario.id) };
      }
      case "session/prompt": {
        const sessionId = String(params.sessionId);
        const session = sessions.get(sessionId);
        if (session === undefined) throw new Error(`Unknown session ${sessionId}`);
        const turns = loadTurns(session.model);
        const holdsLastTurn = scenarios.find(({ id }) => id === session.model)?.holdsLastTurn;
        const turn =
          turns[
            holdsLastTurn
              ? Math.min(session.promptCount, turns.length - 1)
              : session.promptCount % Math.max(turns.length, 1)
          ];
        session.promptCount += 1;
        const controller = new AbortController();
        session.cancel = () => controller.abort();
        // Random, so a session loaded after a restart cannot reuse earlier rows.
        const live = {
          sessionId,
          workspace: session.cwd,
          turnKey: NodeCrypto.randomUUID(),
          vars: readReplayVars(),
        };
        if (PROTOCOL_V2) {
          // v2 clients settle a turn on the agent's state: accept the prompt, then run.
          sendUpdate(sessionId, {
            sessionUpdate: "user_message",
            messageId: `${live.turnKey}-user`,
            content: params.prompt,
          });
          sendUpdate(sessionId, { sessionUpdate: "state_update", state: "running" });
        }
        let ended: "cancelled" | undefined;
        try {
          if (turn !== undefined) {
            ended = await playTurn(sessionId, turn.frames, controller.signal, live);
          }
        } finally {
          session.cancel = undefined;
        }
        const stopReason =
          controller.signal.aborted || ended === "cancelled"
            ? "cancelled"
            : (turn?.stopReason ?? "end_turn");
        if (!PROTOCOL_V2) return { stopReason };
        const last = turn?.frames.at(-1)?.frame.params as
          | { update?: { sessionUpdate?: unknown; state?: unknown } }
          | undefined;
        if (
          stopReason === "cancelled" ||
          last?.update?.sessionUpdate !== "state_update" ||
          last.update.state !== "idle"
        ) {
          sendUpdate(sessionId, { sessionUpdate: "state_update", state: "idle", stopReason });
        }
        if (stopReason !== "cancelled" && turn !== undefined && turn.after.length > 0) {
          // Work that outlives the turn reports on its own clock, so it may take a while. Its
          // recorded idle state would end whichever prompt is running by then, so it is dropped.
          void playTurn(
            sessionId,
            turn.after.filter(
              (recorded) =>
                (recorded.frame.params as { update?: { sessionUpdate?: unknown } } | undefined)
                  ?.update?.sessionUpdate !== "state_update",
            ),
            session.background.signal,
            live,
            MAX_BACKGROUND_DELAY_MS,
          );
        }
        return {};
      }
      case "session/close": {
        const session = sessions.get(String(params.sessionId));
        session?.cancel?.();
        session?.background.abort();
        sessions.delete(String(params.sessionId));
        return {};
      }
      case "authenticate":
      case "session/set_mode":
        return {};
      default:
        throw Object.assign(new Error(`Method not found: ${message.method}`), { code: -32601 });
    }
  };

  const input = NodeReadline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => {
    if (line.trim().length === 0) return;
    let message: JsonRpcMessage;
    try {
      message = JSON.parse(line) as JsonRpcMessage;
    } catch {
      process.stderr.write(`dev replay agent ignored a line that is not JSON\n`);
      return;
    }
    if (message.method === undefined) {
      const resolve = pendingAgentRequests.get(String(message.id));
      pendingAgentRequests.delete(String(message.id));
      resolve?.(message.result);
      return;
    }
    if (message.id === undefined || message.id === null) {
      if (message.method === "session/cancel") {
        sessions.get(String(message.params?.sessionId))?.cancel?.();
      }
      return;
    }
    const id = message.id;
    handleRequest(message).then(
      (result) => send({ id, result }),
      (error: Error & { code?: number }) =>
        send({ id, error: { code: error.code ?? -32603, message: error.message } }),
    );
  });
}

if (import.meta.main) runAgent();
