import type { PendingThreadTurn } from "../../state/threadOutbox";

export type ThreadOutboxStatus =
  | "unconfirmed"
  | "interrupted"
  | "slow"
  | "failed"
  | "editing"
  | "offline"
  | "sending"
  | "retrying"
  | "waiting";

export function resolveThreadOutboxStatus(input: {
  readonly head: Pick<PendingThreadTurn, "id" | "status" | "error" | "issue"> | undefined;
  readonly editingMessageId: string | null;
  readonly deliverable: boolean;
  readonly isSending: (id: string) => boolean;
}): ThreadOutboxStatus {
  const { head } = input;
  if (!head) return "waiting";
  if (head.status === "failed") return head.issue === "unconfirmed" ? "unconfirmed" : "failed";
  if (head.id === input.editingMessageId) return "editing";
  if (input.isSending(head.id) && input.deliverable) return "sending";
  if (head.issue === "interrupted") return "interrupted";
  if (!input.deliverable) return "offline";
  if (head.error !== null) return "retrying";
  return "waiting";
}
