import { serializeComposerFileLink } from "@supaterm/shared/composerTrigger";

export const COMPOSER_MENTION_DRAG_TYPE = "application/x-supaterm-composer-mention";

export const FILE_ENVIRONMENT_TYPE = "application/x-supaterm-file-environment";

export function composerMentionFromTreePath(treePath: string): string | null {
  const relativePath = treePath.replace(/\/+$/, "");
  if (relativePath.length === 0) {
    return null;
  }
  return serializeComposerFileLink(relativePath);
}
