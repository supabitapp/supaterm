import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { AttachmentUploadStatus } from "./state/attachmentUploads.ts";

export function wholeUploadPercent(progress: number): number {
  const bounded = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const nearestPercent = Math.round(bounded * 100);
  // `bounded * 100` undercounts exact ratios (0.57 * 100 = 56.99…), so compare in ratio space.
  return bounded < nearestPercent / 100 ? nearestPercent - 1 : nearestPercent;
}

export function attachmentUploadActivity(input: {
  readonly attachments: ReadonlyArray<{
    readonly id: string;
    readonly sizeBytes: number;
    readonly uploadEnvironmentId?: EnvironmentId;
    readonly uploadedAttachmentId?: string;
  }>;
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly statusFor: (attachmentId: string) => AttachmentUploadStatus | undefined;
}) {
  let total = 0;
  let pending = false;
  let transferring = false;
  let sent = 0;
  let allSent = true;
  for (const attachment of input.attachments) {
    const upload = input.statusFor(attachment.id);
    if (upload?.status === "failed") continue;
    const saved =
      attachment.uploadEnvironmentId === input.environmentId &&
      attachment.uploadedAttachmentId !== undefined;
    total += attachment.sizeBytes;
    if (upload?.status === "ready" || (!upload && saved)) {
      sent += attachment.sizeBytes;
      continue;
    }
    if (upload?.status === "uploading") transferring = true;
    pending = true;
    const progress = upload?.progress ?? 0;
    sent += attachment.sizeBytes * progress;
    if (progress < 1) allSent = false;
  }
  if (!pending) return null;
  if (!input.connected && !transferring) return "offline";
  if (allSent) return "confirming";
  return total > 0 ? wholeUploadPercent(sent / total) : 0;
}
