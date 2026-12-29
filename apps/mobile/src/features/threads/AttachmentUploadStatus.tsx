import { useAtomValue } from "@effect/atom-react";
import { attachmentUploadActivity } from "@supaterm/client-runtime/upload-progress";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { composerAttachmentUploadsAtom } from "../../state/composer-attachment-uploads";

interface AttachmentUploadProps {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
}

export function useAttachmentUploadLabel({
  environmentId,
  attachments,
  connected,
}: AttachmentUploadProps) {
  const gt = useGT();
  const activity = useAtomValue(composerAttachmentUploadsAtom, (states) =>
    attachmentUploadActivity({
      environmentId,
      attachments,
      connected,
      statusFor: (id) => states[composerAttachmentUploadKey(environmentId, id)],
    }),
  );
  if (activity === null) return null;
  if (activity === "offline") return gt`Waiting for connection to upload…`;
  if (activity === "confirming") return gt`Waiting for server confirmation…`;
  if (activity === 0) return gt`Waiting to upload…`;
  return gt`Uploading · ${{ percent: activity }}%`;
}

export function AttachmentUploadStatus(
  props: AttachmentUploadProps & {
    readonly draftKey: string;
    readonly preparing?: boolean;
  },
) {
  const gt = useGT();
  const upload = useAttachmentUploadLabel(props);
  const label = props.preparing ? gt`Preparing attachment…` : upload;
  const visible = useDelayedStatus(props.draftKey, label ? true : null);
  if (!visible || !label) return null;
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      className="flex-row items-center gap-1.5 px-4 py-1.5"
    >
      <SymbolView
        name={props.preparing ? "doc" : !props.connected ? "icloud.slash" : "arrow.up.circle"}
        size={14}
        tintColorClassName="accent-icon-muted"
      />
      <Text className="min-w-0 flex-1 text-xs text-foreground-secondary tabular-nums">{label}</Text>
    </View>
  );
}
