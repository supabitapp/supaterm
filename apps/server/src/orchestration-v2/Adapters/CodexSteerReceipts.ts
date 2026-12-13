import { ProviderDriverKind } from "@supaterm/contracts";
import type * as ProviderAdapter from "@supaterm/provider-core/server/ProviderAdapter";

export type CodexSteerUpdate = Extract<
  ProviderAdapter.ProviderAdapterV2Event,
  { readonly type: "steer.updated" }
>;

export interface CodexSteerState {
  pendingSteers?: Map<string, CodexSteerUpdate>;
  carriedSteersRecorded?: true;
}

type Turn = Pick<ProviderAdapter.ProviderAdapterV2TurnInput, "threadId" | "runId" | "message">;

export function recordCodexSteers(
  context: CodexSteerState & { readonly input: Turn; readonly subagent: unknown },
  clientId: string | null | undefined,
): ReadonlyArray<CodexSteerUpdate> {
  if (clientId == null) return [];
  const steer = context.pendingSteers?.get(clientId);
  if (steer !== undefined) {
    context.pendingSteers?.delete(clientId);
    return [{ ...steer, status: "completed", atPromptStart: true }];
  }

  const { message, threadId, runId } = context.input;
  if (
    context.subagent !== null ||
    context.carriedSteersRecorded ||
    message.carriedSteerMessageIds === undefined ||
    clientId !== message.messageId
  )
    return [];
  context.carriedSteersRecorded = true;
  return message.carriedSteerMessageIds.map((messageId) => ({
    type: "steer.updated",
    driver: ProviderDriverKind.make("codex"),
    threadId,
    runId,
    messageId,
    status: "completed",
  }));
}
