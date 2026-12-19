import {
  AuthTerminalOperateScope,
  type EnvironmentId,
  type TerminalSummary,
} from "@supaterm/contracts";
import { BotIcon, HandIcon } from "@supaterm/icons";
import { T } from "gt-react";

import { Button } from "~/components/ui/button";
import { useEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { useAtomCommand } from "../../state/use-atom-command";

export type TerminalAgentState =
  | { readonly kind: "private" }
  | { readonly kind: "agent-control" }
  | { readonly kind: "agent-read"; readonly awaitingUser: boolean };

export const PRIVATE_TERMINAL: TerminalAgentState = { kind: "private" };

export function terminalAgentState(
  summary: TerminalSummary | null | undefined,
): TerminalAgentState {
  if (summary?.agentAccess === "control") return { kind: "agent-control" };
  if (summary?.agentAccess === "read" || summary?.openedByAgent === true) {
    return { kind: "agent-read", awaitingUser: summary.awaitingUser === true };
  }
  return PRIVATE_TERMINAL;
}

const seenAgentTerminalIds = new Map<string, Set<string>>();

/**
 * Terminals the agent opens after this client first listed the thread's terminals. Ones it
 * already listed, or saw while another thread was in front, never reveal the drawer again.
 */
export function newAgentTerminalIds(threadKey: string, agentTerminalIds: ReadonlyArray<string>) {
  const seen = seenAgentTerminalIds.get(threadKey);
  if (seen === undefined) {
    seenAgentTerminalIds.set(threadKey, new Set(agentTerminalIds));
    return [];
  }
  const added = agentTerminalIds.filter((terminalId) => !seen.has(terminalId));
  for (const terminalId of added) seen.add(terminalId);
  return added;
}

export function useSetTerminalAgentControl(environmentId: EnvironmentId) {
  const setAgentControl = useAtomCommand(
    terminalEnvironment.setAgentControl,
    "terminal agent control",
  );
  return (threadId: string, terminalId: string, agentControl: boolean) =>
    void setAgentControl({ environmentId, input: { threadId, terminalId, agentControl } });
}

/** Who may type in a terminal the thread's agent uses, and the way to hand it over. */
export function TerminalAgentControlBar(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly terminalId: string;
  readonly state: TerminalAgentState;
}) {
  const canOperate = useEnvironmentScope(props.environmentId, AuthTerminalOperateScope);
  const setAgentControl = useSetTerminalAgentControl(props.environmentId);
  if (props.state.kind === "private") return null;
  const agentControls = props.state.kind === "agent-control";
  const awaitingUser = props.state.kind === "agent-read" && props.state.awaitingUser;
  return (
    <div
      data-terminal-agent-control={props.state.kind}
      className="flex h-7 shrink-0 items-center gap-2 border-b border-border/70 bg-muted/40 px-2 text-xs text-muted-foreground"
    >
      {agentControls ? (
        <BotIcon className="size-3.5 shrink-0" aria-hidden />
      ) : (
        <HandIcon className="size-3.5 shrink-0" aria-hidden />
      )}
      <span className="min-w-0 flex-1 truncate">
        {agentControls ? (
          <T>The agent is typing here. Type to take over.</T>
        ) : awaitingUser ? (
          <T>The agent handed this terminal to you. Type here, then give control back.</T>
        ) : (
          <T>You have control. The agent can still read this terminal.</T>
        )}
      </span>
      <Button
        size="xs"
        variant="ghost"
        disabled={!canOperate}
        onClick={() => setAgentControl(props.threadId, props.terminalId, !agentControls)}
      >
        {agentControls ? <T>Take control</T> : <T>Give agent control</T>}
      </Button>
    </div>
  );
}
