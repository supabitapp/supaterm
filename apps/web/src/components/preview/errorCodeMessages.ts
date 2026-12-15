import { PREVIEW_ERROR_CODE_MESSAGES } from "./previewConstants";
import { msg, mSource } from "gt-react";
import { type MessageResolver } from "~/i18n/messages";

export function describePreviewError(
  description: string,
  resolve: MessageResolver = mSource,
): string {
  const friendly = PREVIEW_ERROR_CODE_MESSAGES[description];
  if (friendly) return resolve(friendly);
  if (description.length > 0) return description;
  return resolve(msg("Network error"));
}
