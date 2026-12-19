import * as NodeVM from "node:vm";

import {
  TERMINAL_TOOL_WAIT_MAX_MS,
  type TerminalAttachStreamEvent,
  type TerminalSummary,
  type ThreadId,
  type TerminalToolAccess,
  type TerminalToolCaptureInput,
  type TerminalToolCaptureResult,
  TerminalToolError,
  type TerminalToolListInput,
  type TerminalToolOpenInput,
  type TerminalToolOpenResult,
  type TerminalToolSendInput,
  type TerminalToolSendResult,
  type TerminalToolSummary,
  type TerminalToolWaitInput,
  type TerminalToolWaitResult,
} from "@supaterm/contracts";
import { projectScriptRuntimeEnv } from "@supaterm/shared/projectScripts";
import { nextTerminalId } from "@supaterm/shared/terminalLabels";
import {
  appendTerminalOutput,
  EMPTY_TERMINAL_OUTPUT,
  terminalOutputPlainText,
} from "@supaterm/shared/terminalOutput";
import { HeadlessTerminal } from "@supaterm/terminal-vt/headless";
import { GhosttyRuntime } from "@supaterm/terminal-vt/runtime";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { TerminalManager } from "./Manager.ts";

const MAX_RUNNING_AGENT_TERMINALS = 4;
// An idle emulator is rebuilt from retained history the next time the agent reads.
const SCREEN_IDLE_TTL = "10 minutes";
const SCROLLBACK_BYTES = 4 * 1024 * 1024;
// Bounds the history a shared terminal replays into its emulator.
const REPLAY_HISTORY_BYTES = 1024 * 1024;
const MAX_PENDING_OUTPUT = 256 * 1024;
const WAIT_OUTPUT_CHARS = 4 * 1024;
const DEFAULT_CAPTURE_LINES = 60;
const DEFAULT_WAIT_MS = 15_000;
const DEFAULT_QUIET_MS = 1_000;
const READY_QUIET_MS = 1_000;
const READY_TIMEOUT_MS = 10_000;
// After `terminal_open` types its command, the screen it returns should show that the command ran.
const OPEN_SETTLE_QUIET_MS = 300;
const OPEN_SETTLE_MAX_MS = 3_000;
// A shell that redraws its prompt goes quiet within this; checking sooner spawns `ps` for nothing.
const PROMPT_SETTLE_MS = 150;
const REGEX_BUDGET_MS = 25;
const MIN_POLL_MS = 50;

const BRACKETED_PASTE_ON = "\u001b[?2004h";
const BRACKETED_PASTE_OFF = "\u001b[?2004l";
const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";
const OSC_133 = /\u001b\]133;([A-D])(?:;(\d+))?/g;
const FORBIDDEN_TEXT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

interface Screen {
  readonly threadId: string;
  readonly terminalId: string;
  readonly terminal: HeadlessTerminal;
  stop: () => void;
  replaying: boolean;
  /** Raw output since the agent's last send or wait. */
  pending: string;
  pendingTruncated: boolean;
  /** Lines the agent typed since that mark, so a match skips their echo. */
  typed: Array<string>;
  lastOutputAt: number;
  exitCode: number | null;
  exited: boolean;
  closed: boolean;
  changed: Deferred.Deferred<void>;
}

const screenKey = (threadId: string, terminalId: string) => `${threadId}\u0000${terminalId}`;

const accessOf = (summary: TerminalSummary): TerminalToolAccess => summary.agentAccess ?? "private";

const toolSummary = (summary: TerminalSummary): TerminalToolSummary => ({
  terminalId: summary.terminalId,
  label: summary.label,
  openedBy: summary.openedByAgent ? "agent" : "user",
  access: accessOf(summary),
  status: summary.status,
  busy: summary.hasRunningSubprocess,
  exitCode: summary.exitCode,
});

const fail = (reason: TerminalToolError["reason"], cause?: unknown) =>
  Effect.fail(new TerminalToolError({ reason, ...(cause === undefined ? {} : { cause }) }));

const KEY_SEQUENCES: Readonly<Record<string, string>> = {
  enter: "\r",
  tab: "\t",
  escape: "\u001b",
  backspace: "\u007f",
  delete: "\u001b[3~",
  pageup: "\u001b[5~",
  pagedown: "\u001b[6~",
  space: " ",
};

const CURSOR_KEYS: Readonly<Record<string, string>> = {
  up: "A",
  down: "B",
  right: "C",
  left: "D",
  home: "H",
  end: "F",
};

const encodeKey = (name: string, applicationCursor: boolean): string | undefined => {
  const key = name.trim().toLowerCase();
  const sequence = KEY_SEQUENCES[key];
  if (sequence !== undefined) return sequence;
  const cursor = CURSOR_KEYS[key];
  if (cursor !== undefined) return applicationCursor ? `\u001bO${cursor}` : `\u001b[${cursor}`;
  const control = /^(?:ctrl|control)\+([a-z])$/.exec(key);
  if (control) return String.fromCharCode(control[1]!.charCodeAt(0) - 96);
  return undefined;
};

const plainOutput = (raw: string) =>
  terminalOutputPlainText(appendTerminalOutput(EMPTY_TERMINAL_OUTPUT, raw).text);

const PROMPT_END = /[\s>$%#:]$/;

/** Drops the shell's echo of each typed line: a line ending with it right after a prompt. */
const withoutEcho = (text: string, typed: ReadonlyArray<string>) => {
  const unseen = [...typed];
  return text
    .split("\n")
    .filter((line) => {
      const trimmed = line.trimEnd();
      const echoed = unseen.findIndex(
        (entry) =>
          trimmed === entry ||
          (trimmed.endsWith(entry) && PROMPT_END.test(trimmed.slice(0, -entry.length))),
      );
      if (echoed === -1) return true;
      unseen.splice(echoed, 1);
      return false;
    })
    .join("\n");
};

const tail = (text: string, max: number) =>
  text.length <= max ? { text, truncated: false } : { text: text.slice(-max), truncated: true };

/** Whether the shell came back to a prompt after the mark, and how that shows. */
const promptEvidence = (raw: string) => {
  let commandStarted = false;
  let exitCode: number | null = null;
  let prompt = false;
  for (const match of raw.matchAll(OSC_133)) {
    const kind = match[1];
    if (kind === "C") {
      commandStarted = true;
      prompt = false;
    } else if (kind === "D") {
      exitCode = match[2] === undefined ? null : Number(match[2]);
      prompt = true;
    } else if ((kind === "A" || kind === "B") && commandStarted) {
      prompt = true;
    }
  }
  if (prompt) return { kind: "shell-integration" as const, exitCode };
  const off = raw.indexOf(BRACKETED_PASTE_OFF);
  const lineEditorBack = off !== -1 && raw.indexOf(BRACKETED_PASTE_ON, off) !== -1;
  return lineEditorBack ? { kind: "line-editor" as const, exitCode: null } : null;
};

export class AgentTerminals extends Context.Service<
  AgentTerminals,
  {
    readonly list: (
      threadId: ThreadId,
      input: TerminalToolListInput,
    ) => Effect.Effect<ReadonlyArray<TerminalToolSummary>>;
    /** `authorize` runs again right before each PTY write. */
    readonly open: <E>(
      threadId: ThreadId,
      input: TerminalToolOpenInput,
      authorize: Effect.Effect<void, E>,
    ) => Effect.Effect<TerminalToolOpenResult, TerminalToolError | E>;
    readonly send: <E>(
      threadId: ThreadId,
      input: TerminalToolSendInput,
      authorize: Effect.Effect<void, E>,
    ) => Effect.Effect<TerminalToolSendResult, TerminalToolError | E>;
    readonly capture: (
      threadId: ThreadId,
      input: TerminalToolCaptureInput,
    ) => Effect.Effect<TerminalToolCaptureResult, TerminalToolError>;
    readonly wait: (
      threadId: ThreadId,
      input: TerminalToolWaitInput,
    ) => Effect.Effect<TerminalToolWaitResult, TerminalToolError>;
    readonly close: (
      threadId: ThreadId,
      terminalId: string,
    ) => Effect.Effect<void, TerminalToolError>;
  }
>()("supaterm/terminal/AgentTerminals") {}

const make = Effect.gen(function* () {
  const terminals = yield* TerminalManager;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const clock = yield* Clock.Clock;
  const random = yield* SecureRandom.SecureRandom;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let wasm: Promise<{
    readonly vt: Uint8Array<ArrayBuffer>;
    readonly writePty: Uint8Array<ArrayBuffer>;
  }> | null = null;

  // A runtime per terminal: WebAssembly memory only grows, so a shared one would keep its peak.
  const newRuntime = Effect.tryPromise({
    try: () => {
      wasm ??= import("@supaterm/terminal-vt/nodeWasm").then((module) => module.loadGhosttyWasm());
      return wasm.then(({ vt, writePty }) => GhosttyRuntime.instantiate(vt, writePty));
    },
    catch: (cause) => new TerminalToolError({ reason: "start_failed", cause }),
  });

  const summaryOf = Effect.fn("AgentTerminals.summaryOf")(function* (
    threadId: string,
    terminalId: string,
  ) {
    const summaries = (yield* terminals.listMetadata).filter(
      (candidate) => candidate.threadId === threadId,
    );
    // Agents often pass the tab title they read from terminal_list; accept it when it is unique.
    const byLabel = summaries.filter((candidate) => candidate.label === terminalId);
    const summary =
      summaries.find((candidate) => candidate.terminalId === terminalId) ??
      (byLabel.length === 1 ? byLabel[0] : undefined);
    return summary === undefined ? yield* fail("not_found") : summary;
  });

  const signal = (screen: Screen) => {
    const changed = screen.changed;
    screen.changed = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(changed, Effect.void);
  };

  const releaseScreen = (screen: Screen) => {
    screen.closed = true;
    screen.stop();
    screen.terminal.dispose();
    signal(screen);
  };

  // Listeners run under the terminal's thread lock, so they only feed the emulator and record.
  const onEvent = (screen: Screen, event: TerminalAttachStreamEvent) => {
    switch (event.type) {
      case "snapshot":
      case "restarted":
        screen.replaying = true;
        screen.terminal.write("\u001bc");
        if (event.snapshot.cols !== undefined && event.snapshot.rows !== undefined) {
          screen.terminal.resize(event.snapshot.cols, event.snapshot.rows);
        }
        screen.terminal.write(event.snapshot.history);
        screen.replaying = false;
        screen.exited = event.snapshot.status === "exited" || event.snapshot.status === "error";
        screen.exitCode = event.snapshot.exitCode;
        break;
      case "output": {
        screen.terminal.write(event.data);
        const pending = screen.pending + event.data;
        screen.pendingTruncated ||= pending.length > MAX_PENDING_OUTPUT;
        screen.pending = pending.slice(-MAX_PENDING_OUTPUT);
        screen.lastOutputAt = clock.currentTimeMillisUnsafe();
        break;
      }
      case "activity":
        if (event.cols !== undefined && event.rows !== undefined) {
          screen.terminal.resize(event.cols, event.rows);
        }
        break;
      case "cleared":
        screen.terminal.write("\u001b[H\u001b[2J\u001b[3J");
        break;
      case "exited":
        screen.exited = true;
        screen.exitCode = event.exitCode;
        break;
      case "error":
        screen.exited = true;
        break;
      case "closed":
        screen.closed = true;
        runFork(RcMap.invalidate(screens, screenKey(screen.threadId, screen.terminalId)));
        break;
    }
    signal(screen);
    return Effect.void;
  };

  const acquireScreen = Effect.fn("AgentTerminals.acquireScreen")(function* (key: string) {
    const [threadId = "", terminalId = ""] = key.split("\u0000");
    const runtime = yield* newRuntime;
    const screen: Screen = {
      threadId,
      terminalId,
      terminal: HeadlessTerminal.create(runtime, {
        cols: 120,
        rows: 30,
        scrollbackBytes: SCROLLBACK_BYTES,
      }),
      stop: () => {},
      replaying: false,
      pending: "",
      pendingTruncated: false,
      typed: [],
      lastOutputAt: clock.currentTimeMillisUnsafe(),
      exitCode: null,
      exited: false,
      closed: false,
      changed: Deferred.makeUnsafe<void>(),
    };
    // Renderers answer terminal queries; with none attached the agent's shell would stall on them.
    screen.terminal.setReplyWriter((reply) => {
      if (screen.replaying || screen.closed) return;
      runFork(
        terminals.hasViewers({ threadId, terminalId }).pipe(
          Effect.flatMap((viewers) =>
            viewers
              ? Effect.void
              : terminals.write({ threadId, terminalId, data: reply, reply: true }),
          ),
          Effect.ignore,
        ),
      );
    });
    screen.stop = yield* terminals
      .observeStream({ threadId, terminalId, maxHistoryBytes: REPLAY_HISTORY_BYTES }, (event) =>
        onEvent(screen, event),
      )
      .pipe(
        Effect.tapError(() => Effect.sync(() => screen.terminal.dispose())),
        Effect.mapError((cause) => new TerminalToolError({ reason: "not_found", cause })),
      );
    return screen;
  });

  // One emulator per terminal while any tool call holds it, released after it sits idle.
  const screens = yield* RcMap.make({
    lookup: (key: string) =>
      Effect.acquireRelease(acquireScreen(key), (screen) =>
        Effect.sync(() => releaseScreen(screen)),
      ),
    idleTimeToLive: SCREEN_IDLE_TTL,
  });

  const screenFor = (threadId: string, terminalId: string) =>
    RcMap.get(screens, screenKey(threadId, terminalId));

  const readable = Effect.fn("AgentTerminals.readable")(function* (
    threadId: string,
    terminalId: string,
  ) {
    const summary = yield* summaryOf(threadId, terminalId);
    if (accessOf(summary) === "private") return yield* fail("private");
    return { summary, screen: yield* screenFor(threadId, summary.terminalId) };
  });

  const markSent = (screen: Screen, typed: ReadonlyArray<string>) => {
    screen.pending = "";
    screen.pendingTruncated = false;
    screen.lastOutputAt = clock.currentTimeMillisUnsafe();
    screen.typed = typed.flatMap((line) => (line.trim().length > 0 ? [line.trim()] : []));
  };

  const writeAsAgent = Effect.fn("AgentTerminals.writeAsAgent")(function* <E>(
    threadId: string,
    terminalId: string,
    data: string,
    authorize: Effect.Effect<void, E>,
  ) {
    let refusal: Option.Option<E> = Option.none();
    const result = yield* terminals
      .writeAsAgent(
        { threadId, terminalId, data },
        authorize.pipe(
          Effect.as(true),
          Effect.catch((error) =>
            Effect.sync(() => {
              refusal = Option.some(error);
              return false;
            }),
          ),
        ),
      )
      .pipe(Effect.mapError((cause) => new TerminalToolError({ reason: "not_found", cause })));
    if (Option.isSome(refusal)) return yield* Effect.fail(refusal.value);
    if (result === "user_control") return yield* fail("user_has_control");
    if (result === "not_running" || result === "denied") return yield* fail("not_running");
  });

  const workspace = Effect.fn("AgentTerminals.workspace")(function* (threadId: ThreadId) {
    const shell = yield* threads
      .getThreadShell(threadId)
      .pipe(
        Effect.mapError(
          (cause) => new TerminalToolError({ reason: "workspace_unavailable", cause }),
        ),
      );
    if (shell === null) return yield* fail("workspace_unavailable");
    const project = Option.getOrUndefined(
      yield* projects
        .getById(shell.projectId)
        .pipe(
          Effect.mapError(
            (cause) => new TerminalToolError({ reason: "workspace_unavailable", cause }),
          ),
        ),
    );
    if (project === undefined) return yield* fail("workspace_unavailable");
    const worktreePath = shell.worktreePath ?? null;
    return {
      cwd: worktreePath ?? project.workspaceRoot,
      worktreePath,
      env: projectScriptRuntimeEnv({ project: { cwd: project.workspaceRoot }, worktreePath }),
    };
  });

  const waitForChange = (screen: Screen, millis: number) =>
    Deferred.await(screen.changed).pipe(
      Effect.timeoutOption(Duration.millis(Math.max(MIN_POLL_MS, millis))),
      Effect.asVoid,
    );

  /** Waits until output arrived and went quiet, `ready` holds, or `maxMs` passes. */
  const settle = Effect.fn("AgentTerminals.settle")(function* (
    screen: Screen,
    quietMs: number,
    maxMs: number,
    ready = () => false,
  ) {
    const deadline = clock.currentTimeMillisUnsafe() + maxMs;
    while (!screen.closed && !screen.exited && !ready()) {
      const now = clock.currentTimeMillisUnsafe();
      const quietFor = now - screen.lastOutputAt;
      if ((screen.pending.length > 0 && quietFor >= quietMs) || now >= deadline) return;
      yield* waitForChange(screen, Math.min(deadline - now, quietMs - quietFor));
    }
  });

  const sendInput = Effect.fn("AgentTerminals.sendInput")(function* <E>(
    screen: Screen,
    input: TerminalToolSendInput,
    authorize: Effect.Effect<void, E>,
  ) {
    const text = input.text ?? "";
    if (FORBIDDEN_TEXT.test(text)) return yield* fail("invalid_input");
    const applicationCursor = screen.terminal.isApplicationCursorKeys();
    let keys = "";
    for (const name of input.keys ?? []) {
      const encoded = encodeKey(name, applicationCursor);
      if (encoded === undefined) return yield* fail("invalid_input");
      keys += encoded;
    }
    // A trailing newline is Enter, as in a shell script; inside a paste it would only add a line.
    const enter = input.submit === true || /\n$/.test(text);
    const lines = text.replace(/\r?\n$/, "");
    const typedText = lines.replace(/\r?\n/g, "\r");
    const body =
      /\n/.test(lines) && screen.terminal.isBracketedPaste()
        ? `${PASTE_START}${typedText}${PASTE_END}`
        : typedText;
    const data = body + keys + (enter ? "\r" : "");
    if (data.length === 0) return;
    const before = {
      pending: screen.pending,
      truncated: screen.pendingTruncated,
      typed: screen.typed,
    };
    markSent(screen, text.split("\n"));
    yield* writeAsAgent(screen.threadId, screen.terminalId, data, authorize).pipe(
      // Nothing was typed, so the output since the last mark still belongs to the next wait.
      Effect.tapError(() =>
        Effect.sync(() => {
          screen.pending = before.pending + screen.pending;
          screen.pendingTruncated ||= before.truncated;
          screen.typed = before.typed;
        }),
      ),
    );
  });

  const list: AgentTerminals["Service"]["list"] = (threadId, input) =>
    terminals.listMetadata.pipe(
      Effect.map((summaries) =>
        summaries
          .filter(
            (summary) =>
              summary.threadId === threadId &&
              (input.includeExited === true || summary.status !== "exited"),
          )
          .map(toolSummary),
      ),
    );

  const open = Effect.fn("AgentTerminals.open")(function* <E>(
    threadId: ThreadId,
    input: TerminalToolOpenInput,
    authorize: Effect.Effect<void, E>,
  ) {
    const summaries = (yield* terminals.listMetadata).filter(
      (summary) => summary.threadId === threadId,
    );
    const running = summaries.filter(
      (summary) => summary.openedByAgent === true && summary.status === "running",
    );
    if (running.length >= MAX_RUNNING_AGENT_TERMINALS) return yield* fail("too_many_terminals");
    const command = input.command?.trim() ?? "";
    if (FORBIDDEN_TEXT.test(command)) return yield* fail("invalid_input");
    const place = yield* workspace(threadId);
    const terminalId = nextTerminalId(
      summaries.map((summary) => summary.terminalId),
      yield* random.uuidV4(),
    );
    const opened = yield* terminals
      .open({
        threadId,
        terminalId,
        cwd: place.cwd,
        worktreePath: place.worktreePath,
        env: place.env,
        openedByAgent: true,
        ...(input.label === undefined ? {} : { agentLabel: input.label }),
      })
      .pipe(Effect.mapError((cause) => new TerminalToolError({ reason: "start_failed", cause })));
    if (opened.status === "error") return yield* fail("start_failed");
    const screen = yield* screenFor(threadId, terminalId);
    // Typed before the line editor starts, the command can land in an rc-file prompt instead.
    yield* settle(screen, READY_QUIET_MS, READY_TIMEOUT_MS, () =>
      screen.terminal.isBracketedPaste(),
    );
    if (command.length > 0) {
      yield* sendInput(screen, { terminalId, text: command, submit: true }, authorize);
      yield* settle(screen, OPEN_SETTLE_QUIET_MS, OPEN_SETTLE_MAX_MS);
    }
    const summary = yield* summaryOf(threadId, terminalId);
    return {
      terminalId,
      label: summary.label,
      screen: tail(screen.terminal.text(), WAIT_OUTPUT_CHARS).text,
    };
  }, Effect.scoped);

  const send = Effect.fn("AgentTerminals.send")(function* <E>(
    threadId: ThreadId,
    input: TerminalToolSendInput,
    authorize: Effect.Effect<void, E>,
  ) {
    const { summary, screen } = yield* readable(threadId, input.terminalId);
    if (summary.status !== "running") return yield* fail("not_running");
    yield* sendInput(screen, input, authorize);
    if (input.handoff === true) {
      yield* terminals
        .handOffToUser({ threadId, terminalId: summary.terminalId })
        .pipe(Effect.mapError((cause) => new TerminalToolError({ reason: "not_found", cause })));
    }
    return { access: accessOf(yield* summaryOf(threadId, summary.terminalId)) };
  }, Effect.scoped);

  const capture = Effect.fn("AgentTerminals.capture")(function* (
    threadId: ThreadId,
    input: TerminalToolCaptureInput,
  ) {
    const { summary, screen } = yield* readable(threadId, input.terminalId);
    const lines = screen.terminal.text().split("\n");
    const count = input.lines ?? DEFAULT_CAPTURE_LINES;
    return {
      text: lines.slice(-count).join("\n"),
      truncated: lines.length > count,
      alternateScreen: screen.terminal.isAlternateScreen(),
      status: summary.status,
      access: accessOf(summary),
      exitCode: summary.exitCode,
    };
  }, Effect.scoped);

  const matcherFor = (input: TerminalToolWaitInput) => {
    const needle = input.match;
    if (input.until !== "match") return Effect.undefined;
    if (needle === undefined) return fail("invalid_pattern");
    if (input.regex !== true) {
      return Effect.succeed((text: string) => Effect.succeed(text.includes(needle)));
    }
    return Effect.try({
      try: () => new RegExp(needle, "u"),
      catch: (cause) => new TerminalToolError({ reason: "invalid_pattern", cause }),
    }).pipe(
      Effect.map((pattern) => {
        const context = NodeVM.createContext({ pattern, text: "" });
        const script = new NodeVM.Script("pattern.test(text)");
        return (text: string) =>
          Effect.try({
            try: () => {
              context.text = text;
              return script.runInContext(context, { timeout: REGEX_BUDGET_MS }) === true;
            },
            catch: (cause) => new TerminalToolError({ reason: "pattern_too_slow", cause }),
          });
      }),
    );
  };

  const wait = Effect.fn("AgentTerminals.wait")(function* (
    threadId: ThreadId,
    input: TerminalToolWaitInput,
  ) {
    const matches = yield* matcherFor(input);
    const { summary: target, screen } = yield* readable(threadId, input.terminalId);
    const timeoutMs = Math.min(input.timeoutMs ?? DEFAULT_WAIT_MS, TERMINAL_TOOL_WAIT_MAX_MS);
    const quietMs = input.quietMs ?? DEFAULT_QUIET_MS;
    const deadline = clock.currentTimeMillisUnsafe() + timeoutMs;
    let evidence: TerminalToolWaitResult["evidence"];
    let exitCode: number | null = null;
    let lastForegroundCheck = 0;

    const decide = Effect.fn("AgentTerminals.decide")(function* () {
      if (screen.closed) return yield* fail("not_found");
      if (screen.exited) {
        exitCode = screen.exitCode;
        return "exit" as const;
      }
      const now = clock.currentTimeMillisUnsafe();
      const quietFor = now - screen.lastOutputAt;
      switch (input.until) {
        case "exit":
          return undefined;
        case "idle":
          return quietFor >= quietMs ? ("idle" as const) : undefined;
        case "match": {
          if (matches === undefined) return undefined;
          const output = withoutEcho(plainOutput(screen.pending), screen.typed);
          if (yield* matches(output)) return "match" as const;
          // Progress output a later frame overwrote only shows in the raw stream.
          const transient = withoutEcho(terminalOutputPlainText(screen.pending), screen.typed);
          return (yield* matches(transient)) ? ("match" as const) : undefined;
        }
        case "prompt": {
          const seen = promptEvidence(screen.pending);
          if (seen?.kind === "shell-integration") {
            evidence = "shell-integration";
            exitCode = seen.exitCode;
            return "prompt" as const;
          }
          if (quietFor < PROMPT_SETTLE_MS || now - lastForegroundCheck < PROMPT_SETTLE_MS * 2) {
            return undefined;
          }
          if (seen?.kind === "line-editor" && screen.terminal.isBracketedPaste()) {
            lastForegroundCheck = now;
            const foreground = yield* terminals.isShellForeground({
              threadId,
              terminalId: target.terminalId,
            });
            if (foreground === true) {
              evidence = "foreground";
              return "prompt" as const;
            }
          }
          return quietFor >= Math.max(quietMs, READY_QUIET_MS * 3) && seen === null
            ? ("idle" as const)
            : undefined;
        }
      }
    });

    let reason: TerminalToolWaitResult["reason"] = "timeout";
    while (true) {
      const decided = yield* decide();
      if (decided !== undefined) {
        reason = decided;
        break;
      }
      const now = clock.currentTimeMillisUnsafe();
      if (now >= deadline) break;
      const nextCheck =
        input.until === "idle"
          ? quietMs - (now - screen.lastOutputAt)
          : input.until === "prompt"
            ? PROMPT_SETTLE_MS
            : deadline - now;
      yield* waitForChange(screen, Math.min(deadline - now, nextCheck));
    }

    const output = tail(plainOutput(screen.pending), WAIT_OUTPUT_CHARS);
    const truncated = output.truncated || screen.pendingTruncated;
    const summary = yield* summaryOf(threadId, target.terminalId);
    // The user took the terminal back while this waited; what it printed since is theirs.
    if (accessOf(summary) === "private") return yield* fail("private");
    if (reason !== "timeout") markSent(screen, []);
    return {
      reason,
      ...(evidence === undefined ? {} : { evidence }),
      output: output.text,
      truncated,
      status: summary.status,
      access: accessOf(summary),
      exitCode: reason === "exit" ? summary.exitCode : exitCode,
    };
  }, Effect.scoped);

  const close = Effect.fn("AgentTerminals.close")(function* (
    threadId: ThreadId,
    terminalId: string,
  ) {
    const target = (yield* summaryOf(threadId, terminalId)).terminalId;
    const closed = yield* terminals
      .closeAsAgent({ threadId, terminalId: target })
      .pipe(Effect.mapError((cause) => new TerminalToolError({ reason: "not_found", cause })));
    if (closed === "not_opened_by_agent") return yield* fail("not_opened_by_agent");
    if (closed === "user_control") return yield* fail("user_has_control");
    yield* RcMap.invalidate(screens, screenKey(threadId, target));
  });

  return AgentTerminals.of({ list, open, send, capture, wait, close });
});

export const layer = Layer.effect(AgentTerminals, make);
