import { useAtomValue } from "@effect/atom-react";
import { deliveryNotice } from "@supaterm/client-runtime/thread-outbox";
import { useMessages } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentConnection } from "../../state/presentation";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { retryingQueuedMessageIdsAtom } from "../../state/use-thread-outbox";

export function PendingMessageNotice({
  message,
  slow,
}: {
  readonly message: QueuedThreadMessage;
  readonly slow: boolean;
}) {
  const m = useMessages();
  const { connection } = useEnvironmentConnection(message.environmentId);
  const retry = useAtomValue(retryingQueuedMessageIdsAtom, (ids) => ids[message.messageId]);
  const notice =
    slow && message.creation
      ? deliveryNotice.slow
      : retry === "interrupted"
        ? deliveryNotice.interrupted
        : retry === "timeout"
          ? deliveryNotice.timeout
          : null;
  const detail =
    slow && !message.creation
      ? m(deliveryNotice.slow.detail)
      : notice
        ? `${m(notice.label)} ${m(notice.detail)}`
        : connection?.phase === "connected"
          ? null
          : m(deliveryNotice.offline.label);
  if (!detail) return null;
  return (
    <Text className="max-w-[85%] pr-0.5 text-right text-xs text-foreground-secondary">
      {detail}
    </Text>
  );
}
