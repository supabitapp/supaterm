import type { MediaReference } from "@supaterm/client-runtime/media-reference";
import type { AssetResource } from "@supaterm/contracts/assets";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { FileBackedComposerAttachment } from "./composerImages";

export type AttachPreviewFile = (
  loadFile: (signal: AbortSignal) => Promise<{
    readonly uri: string;
    readonly name: string;
    readonly mimeType: string;
    readonly dispose: () => void;
  } | null>,
) => Promise<void>;

export type MediaActionsSource = {
  readonly reference?: MediaReference;
  readonly name: string;
  readonly mimeType: string;
  readonly sourceIdentifier?: string;
} & (
  | { readonly uri: string }
  | { readonly attachment: FileBackedComposerAttachment }
  | {
      readonly environmentId: EnvironmentId;
      readonly threadId?: ThreadId;
      readonly resource: AssetResource;
    }
);
