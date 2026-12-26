import { useAtomValue } from "@effect/atom-react";
import { deliveryNotice } from "@supaterm/client-runtime/thread-outbox";
import { msg, useMessages } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentConnection } from "../../state/presentation";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { retryingQueuedMessageIdsAtom } from "../../state/use-thread-outbox";

export function PendingMessageNotice({ message }: { readonly message: QueuedThreadMessage }) {
  const m = useMessages();
  const { connection } = useEnvironmentConnection(message.environmentId);
  const retry = useAtomValue(retryingQueuedMessageIdsAtom, (ids) => ids[message.messageId]);
  const label =
    connection?.phase !== "connected"
      ? deliveryNotice.offline.label
      : retry === "interrupted" || retry === "timeout"
        ? deliveryNotice[retry].label
        : msg("Waiting to send");
  return <Text className="shrink text-right text-xs text-foreground-secondary">{m(label)}</Text>;
}
