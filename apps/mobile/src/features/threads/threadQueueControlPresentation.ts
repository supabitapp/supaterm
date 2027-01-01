import type { EnvironmentId, RunId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { assistantCitationsToPlainText } from "@supaterm/shared/assistantCitations";
import { queuedMessagePreview } from "@supaterm/client-runtime/user-message";
import { msg } from "gt-react-native";

export const REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL = msg("Remove queued message");

export interface ThreadQueueRowControls {
  readonly canDismiss: boolean;
  readonly canEdit: boolean;
  readonly canMove: boolean;
  readonly canOpen: boolean;
  readonly canSend: boolean;
  readonly dismissAccessibilityLabel: string;
  readonly displayText: string;
  readonly isEditing: boolean;
}

export function resolveThreadQueueRowControls(input: {
  readonly busy: boolean;
  readonly canOperate: boolean;
  readonly canPromoteToSteer: boolean;
  readonly canSendNow: boolean;
  /** Something else holds the composer, such as an open question or another message's edit. */
  readonly editBlocked?: boolean;
  readonly isEditing?: boolean;
  /** An edit save is in flight and still owns the composer. */
  readonly isSavingEdit?: boolean;
  /** A guest's message keeps the guest's words; the owner can cancel it, not rewrite it. */
  readonly isGuestMessage?: boolean;
  readonly text: string;
}): ThreadQueueRowControls {
  const mutationEnabled = input.canOperate && !input.busy;
  const isEditing = input.isEditing === true;

  return {
    canDismiss: mutationEnabled,
    canEdit:
      mutationEnabled &&
      !isEditing &&
      input.isSavingEdit !== true &&
      input.isGuestMessage !== true &&
      input.editBlocked !== true,
    canMove: mutationEnabled && input.isGuestMessage !== true,
    canOpen:
      mutationEnabled &&
      input.isGuestMessage !== true &&
      (isEditing || input.isSavingEdit !== true),
    canSend: mutationEnabled && (input.canPromoteToSteer || input.canSendNow) && !isEditing,
    dismissAccessibilityLabel: REMOVE_QUEUED_MESSAGE_ACCESSIBILITY_LABEL,
    displayText: assistantCitationsToPlainText(queuedMessagePreview(input.text)).trim(),
    isEditing,
  };
}

export function buildCancelQueuedRunCommand(input: {
  readonly environmentId: EnvironmentId;
  readonly runId: RunId;
  readonly threadId: ThreadId;
}): {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly runId: RunId;
    readonly threadId: ThreadId;
  };
} {
  return {
    environmentId: input.environmentId,
    input: {
      runId: input.runId,
      threadId: input.threadId,
    },
  };
}
