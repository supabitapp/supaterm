import { loadExpoFileSystem } from "./expoFileSystem";
import { requireNativeModule } from "expo";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@supaterm/contracts/chatAttachment";
import {
  type ComposerContextRecord,
  COMPOSER_CONTEXT_MAX_RECORDS,
} from "@supaterm/contracts/composerContext";
import type { ComposerContextClipboardFragment } from "@supaterm/contracts/composerContextClipboard";
import {
  decodeComposerContextClipboardHtml,
  decodeComposerContextFragment,
  encodeComposerContextFragment,
} from "@supaterm/shared/composerContextClipboard";
import { threadContextsOutsideEnvironment } from "@supaterm/shared/composerContextReferences";
import { executeAtomQuery, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { resolveAssetUrl } from "@supaterm/client-runtime/state/assets";
import * as Option from "effect/Option";
import { appAtomRegistry } from "../state/atom-registry";
import { assetEnvironment } from "../state/assets";
import { environmentSession } from "../state/session";
import { workspaceConnections } from "../state/workspace";
import { downloadAttachmentForPreview } from "./attachmentDownload";
import { notifyClipboardWriteStart } from "./clipboardWriteObserver";
import {
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "./composerImages";
import { referencedComposerContext, reidentifyComposerContext } from "./composerContext";
import { uuidv4 } from "./uuid";
import {
  findLocalComposerClipboardAttachment,
  waitForComposerDraftsLoaded,
} from "../state/use-composer-drafts";
import { loadLocalAttachmentPreview } from "./localAttachmentPreview";
import { msg, getMessages } from "gt-react-native";
import { translatableError } from "@supaterm/client-runtime/errors";

export interface NativeContextClipboard {
  readonly text: string;
  readonly fragment: string;
  readonly html: string;
}

function checkAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("Context import cancelled");
}

const nativeClipboard = () =>
  requireNativeModule<{
    writeContextClipboard: (text: string, fragment: string) => Promise<void>;
    attachContextClipboard?: (
      text: string,
      fragment: string,
      expectedText?: string,
    ) => Promise<void>;
  }>("SupatermComposerEditor");

export function writeComposerContextClipboard(
  text: string,
  fragment: ComposerContextClipboardFragment,
): Promise<void> {
  notifyClipboardWriteStart();
  const encoded = encodeComposerContextFragment(fragment);
  if (!encoded)
    return Promise.reject(
      translatableError(msg("This context selection is too large to copy. Select fewer items.")),
    );
  return nativeClipboard().writeContextClipboard(text, encoded);
}

/** Attaches context metadata to the current clipboard entry while preserving rich representations. */
export function attachComposerContextClipboard(
  text: string,
  fragment: ComposerContextClipboardFragment,
  expectedText?: string,
): Promise<void> {
  notifyClipboardWriteStart();
  const encoded = encodeComposerContextFragment(fragment);
  if (!encoded)
    return Promise.reject(
      translatableError(msg("This context selection is too large to copy. Select fewer items.")),
    );
  const clipboard = nativeClipboard();
  if (clipboard.attachContextClipboard) {
    return clipboard.attachContextClipboard(text, encoded, expectedText ?? text);
  }
  return clipboard.writeContextClipboard(text, encoded);
}

export async function importComposerContextClipboard(
  input: NativeContextClipboard,
  existingCount: number,
  signal: AbortSignal,
  existingContextCount = 0,
  destinationEnvironmentId?: EnvironmentId,
  /** The machines the destination links to, whose threads its agent can read too. */
  linkedEnvironments: ReadonlyMap<EnvironmentId, string> = new Map(),
  /** Server attachments the destination already sends, such as a queued edit's own files. */
  sentAttachmentIds: ReadonlySet<string> = new Set(),
) {
  const m = await getMessages();
  const fragment =
    decodeComposerContextFragment(input.fragment) ?? decodeComposerContextClipboardHtml(input.html);
  if (!fragment) return null;
  const selected = referencedComposerContext(input.text, { version: 1, records: fragment.records });
  const imported = reidentifyComposerContext(input.text, selected?.records ?? [], uuidv4);
  const skippedThreads =
    destinationEnvironmentId === undefined
      ? []
      : threadContextsOutsideEnvironment({
          text: imported.text,
          records: imported.context.records,
          environmentId: destinationEnvironmentId,
          linkedEnvironments,
        });
  const skippedIds = new Set(skippedThreads.map((record) => record.contextId));
  const retained = imported.context.records.filter((record) => !skippedIds.has(record.contextId));
  if (existingContextCount + retained.length > COMPOSER_CONTEXT_MAX_RECORDS)
    throw new Error(m(msg("Remove some context items from the draft before pasting more.")));
  const attachments: DraftComposerAttachment[] = [];
  const records: ComposerContextRecord[] = [];
  const failures: string[] = [];
  try {
    for (const record of retained) {
      checkAborted(signal);
      if (
        !("attachmentId" in record) ||
        (fragment.source.environmentId === destinationEnvironmentId &&
          sentAttachmentIds.has(record.attachmentId))
      ) {
        records.push(record);
        continue;
      }
      try {
        if (existingCount + attachments.length >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
          throw new Error(m(msg("Attachment limit reached")));
        const file = await importAttachment(record, fragment.source.environmentId, signal);
        attachments.push(file);
        records.push({ ...record, attachmentId: file.id });
      } catch (error) {
        if (signal.aborted) throw error;
        failures.push(record.name);
      }
    }
    // The last copy can be cancelled after its own check; a cancelled import must not return files nobody will release.
    checkAborted(signal);
    return {
      text: imported.text,
      context: { version: 1 as const, records },
      attachments,
      failures,
      skippedThreads: skippedThreads.map((record) => record.title),
    };
  } catch (error) {
    await Promise.all(
      attachments.map((attachment) =>
        attachment.fileUri
          ? removePersistedComposerAttachmentFile(attachment.fileUri)
          : Promise.resolve(),
      ),
    );
    throw error;
  }
}

async function importAttachment(
  record: Extract<ComposerContextRecord, { attachmentId: string }>,
  environmentId: EnvironmentId,
  signal: AbortSignal,
): Promise<DraftComposerAttachment> {
  const m = await getMessages();
  await waitForComposerDraftsLoaded();
  checkAborted(signal);
  const local = findLocalComposerClipboardAttachment(
    appAtomRegistry
      .get(workspaceConnections.environmentsAtom)
      .map((environment) => environment.environmentId),
    environmentId,
    record.attachmentId,
  );
  if (local) {
    if (!local.fileUri && local.type === "image" && local.dataUrl)
      return {
        ...local,
        id: uuidv4(),
        uploadedAttachmentId: undefined,
        uploadEnvironmentId: undefined,
      };
    if (local.fileUri) {
      const preview = await loadLocalAttachmentPreview(
        { ...local, fileUri: local.fileUri },
        signal,
      );
      if (!preview) throw new Error("Context import cancelled");
      try {
        return await persistImportedAttachment(record, preview.uri, signal);
      } finally {
        preview.dispose();
      }
    }
  }
  const connection = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (Option.isNone(connection)) throw new Error(m(msg("Reconnect to the source environment")));
  const result = await executeAtomQuery(
    appAtomRegistry,
    assetEnvironment.createUrl({
      environmentId,
      input: {
        resource: { _tag: "attachment", attachmentId: record.attachmentId, fileName: record.name },
      },
    }),
    { refresh: true, reportFailure: false },
  );
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  checkAborted(signal);
  const url = resolveAssetUrl(connection.value.httpBaseUrl, result.value.relativeUrl);
  if (!url) throw new Error(m(msg("Attachment URL unavailable")));
  const temporary = await downloadAttachmentForPreview({
    attachment: { name: record.name, mimeType: record.mimeType },
    url,
    signal,
  });
  if (!temporary) throw new Error("Attachment import cancelled");
  try {
    return await persistImportedAttachment(record, temporary.uri, signal);
  } finally {
    temporary.dispose();
  }
}

async function persistImportedAttachment(
  record: Extract<ComposerContextRecord, { attachmentId: string }>,
  uri: string,
  signal: AbortSignal,
): Promise<DraftComposerAttachment> {
  const fileUri = await persistComposerAttachmentFile(
    uri,
    record.name,
    record.kind === "image"
      ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
      : PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  );
  if (signal.aborted) {
    await removePersistedComposerAttachmentFile(fileUri);
    checkAborted(signal);
  }
  const { File } = await loadExpoFileSystem();
  const common = {
    id: uuidv4(),
    fileUri,
    name: record.name,
    mimeType: record.mimeType,
    sizeBytes: new File(fileUri).size,
  };
  return record.kind === "image"
    ? { ...common, type: "image", previewUri: fileUri }
    : { ...common, type: "file" };
}
