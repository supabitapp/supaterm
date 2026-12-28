import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ChatAttachment } from "@supaterm/contracts/chatAttachment";
import { inlineCodeFileLinkRegexFor } from "@supaterm/shared/markdownLinks";
import { imageMimeType } from "@supaterm/shared/image";
import type { FilePreviewItem } from "../../components/ui/FilePreviewModal.types";
import { remoteAttachmentImageSource } from "../../lib/filePreviewGallery";
import { markdownImageSources } from "../../lib/markdownImageSources";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";

export function messageImageGallery(
  message: { readonly text: string; readonly attachments?: readonly ChatAttachment[] },
  context: {
    environmentId: EnvironmentId;
    threadId: ThreadId;
    windowsDrivePaths?: boolean | undefined;
    workspaceRoot: string | null | undefined;
  },
): FilePreviewItem[] {
  const images: FilePreviewItem[] = [];
  for (const attachment of message.attachments ?? []) {
    if (attachment.type !== "image" && imageMimeType(attachment) === null) continue;
    images.push(remoteAttachmentImageSource(context.environmentId, attachment.id, attachment));
  }
  const fileLink = inlineCodeFileLinkRegexFor(context.windowsDrivePaths);
  for (const href of markdownImageSources(message.text, fileLink)) {
    const preview = resolveMarkdownMediaPreview(href, { ...context, imageEmbed: true });
    if (preview?.kind === "image") images.push(preview.source);
  }
  return images;
}
