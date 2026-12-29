import { useAtomValue } from "@effect/atom-react";
import { deliveryNotice } from "@supaterm/client-runtime/thread-outbox";
import { msg, useMessages } from "gt-react-native";

import { useAttachmentUploadLabel } from "./AttachmentUploadStatus";
import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentConnection } from "../../state/presentation";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { retryingQueuedMessageIdsAtom } from "../../state/use-thread-outbox";

export function PendingMessageNotice({
  message,
  dispatchLabel,
}: {
  readonly message: QueuedThreadMessage;
  readonly dispatchLabel?: string;
}) {
  const m = useMessages();
  const { connection } = useEnvironmentConnection(message.environmentId);
  const retry = useAtomValue(retryingQueuedMessageIdsAtom, (ids) => ids[message.messageId]);
  const connected = connection?.phase === "connected";
  const upload = useAttachmentUploadLabel({
    environmentId: message.environmentId,
    attachments: message.attachments,
    connected,
  });
  const retryLabel =
    connected && (retry === "interrupted" || retry === "timeout")
      ? m(deliveryNotice[retry].label)
      : null;
  const label =
    retryLabel ??
    upload ??
    dispatchLabel ??
    m(connected ? msg("Waiting to send") : deliveryNotice.offline.label);
  return (
    <Text
      className={
        dispatchLabel === undefined
          ? "shrink text-right text-xs text-foreground-secondary"
          : "shrink text-right font-supaterm-medium text-xs tabular-nums text-foreground-secondary"
      }
    >
      {label}
    </Text>
  );
}
