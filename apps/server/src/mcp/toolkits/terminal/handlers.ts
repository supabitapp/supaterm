import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as AgentTerminals from "../../../terminal/AgentTerminals.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertFullAccess, assertLiveCaller, loadCaller } from "../../threadAccess.ts";
import { TerminalToolkit } from "./tools.ts";

const fullAccessRequired =
  "Terminal tools need a full-access thread. Ask the user to switch this thread to full access, or to run the command in their own terminal.";

/** Rechecked before every write: the user can lower the thread's access while a call waits. */
const fullAccess = loadCaller().pipe(
  Effect.tap(assertLiveCaller),
  Effect.tap((caller) => assertFullAccess(caller, fullAccessRequired)),
  Effect.asVoid,
);

/** `fullAccess`, runnable inside a service that does not carry the MCP call's services. */
const recheck = Effect.map(
  Effect.context<
    McpInvocationContext.McpInvocationContext | ThreadManagementService.ThreadManagementService
  >(),
  (context) => fullAccess.pipe(Effect.provideContext(context)),
);

const callingThread = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = yield* McpInvocationContext.requireThreadScope(scope, "Terminal tools");
  yield* fullAccess;
  return thread.thread.threadId;
});

const handlers = {
  terminal_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callingThread;
      const agentTerminals = yield* AgentTerminals.AgentTerminals;
      return { terminals: yield* agentTerminals.list(threadId, input) };
    }),
  ),
  terminal_open: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callingThread;
      const authorize = yield* recheck;
      return yield* (yield* AgentTerminals.AgentTerminals).open(threadId, input, authorize);
    }),
  ),
  terminal_send: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callingThread;
      const authorize = yield* recheck;
      return yield* (yield* AgentTerminals.AgentTerminals).send(threadId, input, authorize);
    }),
  ),
  terminal_capture: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callingThread;
      return yield* (yield* AgentTerminals.AgentTerminals).capture(threadId, input);
    }),
  ),
  terminal_wait: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callingThread;
      const result = yield* (yield* AgentTerminals.AgentTerminals).wait(threadId, input);
      yield* fullAccess;
      return result;
    }),
  ),
  terminal_close: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threadId = yield* callingThread;
      yield* (yield* AgentTerminals.AgentTerminals).close(threadId, input.terminalId);
      return {};
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof TerminalToolkit.tools>;

export const layer = McpToolAccess.toLayer(TerminalToolkit, handlers);
