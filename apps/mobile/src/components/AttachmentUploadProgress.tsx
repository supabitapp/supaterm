import { useAtomValue } from "@effect/atom-react";
import { attachmentUploadActivity } from "@supaterm/client-runtime/upload-progress";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "./ui/AppSymbol";
import { composerAttachmentUploadKey } from "../lib/composerAttachmentUploadQueue";
import type { DraftComposerAttachment } from "../lib/composerImages";
import { useDelayedStatus } from "../lib/useDelayedStatus";
import { composerAttachmentUploadsAtom } from "../state/composer-attachment-uploads";

interface AttachmentUploadProps {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
}

export function useAttachmentUploadActivity({
  environmentId,
  attachments,
  connected,
}: AttachmentUploadProps) {
  return useAtomValue(composerAttachmentUploadsAtom, (states) =>
    attachmentUploadActivity({
      environmentId,
      attachments,
      connected,
      statusFor: (id) => states[composerAttachmentUploadKey(environmentId, id)],
    }),
  );
}

type Activity = NonNullable<ReturnType<typeof attachmentUploadActivity>> | "preparing";

export function AttachmentUploadProgress({
  activity,
  name,
  compact,
  video,
}: {
  readonly activity: Activity;
  readonly name?: string;
  readonly compact?: boolean;
  readonly video?: boolean;
}) {
  const gt = useGT();
  const overlay = name !== undefined;
  const transferring = typeof activity === "number" && activity > 0;
  const percent = activity === "confirming" ? 100 : transferring ? activity : 0;
  const status = () => {
    if (activity === "preparing") return gt`Preparing attachment…`;
    if (activity === "offline") return gt`Waiting for connection to upload…`;
    if (activity === "confirming") return gt`Waiting for server confirmation…`;
    if (activity === 0) return gt`Waiting to upload…`;
    return gt`Uploading · ${{ percent: activity }}%`;
  };
  const label = !overlay
    ? status()
    : transferring
      ? gt`Uploading ${{ name }}, ${{ percent: activity }}%`
      : `${name}, ${status()}`;
  const icon =
    activity === "offline"
      ? "icloud.slash"
      : activity === "confirming"
        ? "clock"
        : activity === "preparing"
          ? "doc"
          : "arrow.up.circle";
  return (
    <View
      pointerEvents="none"
      accessible
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      className={
        !overlay
          ? "w-28 flex-row items-center gap-1.5"
          : video
            ? "absolute right-3 top-3 w-24 flex-row items-center gap-1 rounded-full bg-black/70 p-1"
            : compact
              ? "absolute inset-x-1 bottom-1 flex-row items-center gap-0.5 rounded-full bg-black/70 p-0.5"
              : "absolute inset-x-2 bottom-2 flex-row items-center gap-1 rounded-full bg-black/70 p-1"
      }
    >
      {!overlay || !transferring ? (
        <SymbolView
          name={icon}
          size={compact ? 9 : overlay ? 12 : 14}
          tintColor={overlay ? "#ffffff" : undefined}
          tintColorClassName={overlay ? undefined : "accent-icon-muted"}
        />
      ) : null}
      <View
        className={
          overlay
            ? "flex-1 overflow-hidden rounded-full bg-white/35"
            : "flex-1 overflow-hidden rounded-full bg-foreground/15"
        }
      >
        <View
          className={overlay ? "rounded-full bg-white" : "rounded-full bg-foreground"}
          style={{ height: compact ? 3 : 4, width: `${percent}%` }}
        />
      </View>
    </View>
  );
}

export function ComposerFileUploadProgress(
  props: AttachmentUploadProps & {
    readonly draftKey: string;
    readonly preparing: boolean;
  },
) {
  const upload = useAttachmentUploadActivity(props);
  const activity = props.preparing ? "preparing" : upload;
  const visible = useDelayedStatus(props.draftKey, activity !== null ? true : null);
  if (!visible || activity === null) return null;
  return (
    <View className="px-4 py-1.5">
      <AttachmentUploadProgress activity={activity} />
    </View>
  );
}
