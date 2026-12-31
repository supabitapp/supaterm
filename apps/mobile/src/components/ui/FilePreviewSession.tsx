import {
  AssetSourceControlMediaUrlValidationError,
  AssetWorkspaceAssetNotFoundError,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "@supaterm/contracts/assets";
import * as Schema from "effect/Schema";
import * as Dialog from "./Dialog";
import { useContext, useEffect, useEffectEvent, useState, type ComponentType } from "react";

import { loadLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import {
  downloadAndShareAttachment,
  isFileResponseMismatch,
  nativeViewerErrorMessage,
  shareLocalAttachment,
} from "../../lib/attachmentDownload";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { usePreviewPresentation } from "../../lib/previewPresentation";
import { refreshAssetUrl } from "../../state/assets";
import {
  filePreviewGallery,
  filePreviewKey,
  filePreviewName,
  filePreviewSourceIdentifier,
} from "../../lib/filePreviewGallery";
import { FilePreviewGallery } from "./FilePreviewGallery";
import type { MediaActionsSource } from "../../lib/mediaActionsSource";
import type {
  FilePreviewItem,
  FilePreviewModalProps,
  FilePreviewSource,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";
import { msg, useGT, type M, getMessages, useMessages } from "gt-react-native";
import { translatableError } from "@supaterm/client-runtime/errors";

interface FilePreviewSessionOptions {
  /** Opens before every image resolves; the viewer takes later URLs as they arrive. */
  readonly progressiveGallery: boolean;
  readonly Viewer: ComponentType<FilePreviewViewerProps>;
}

class PreviewResolutionError extends Schema.TaggedError<PreviewResolutionError>()(
  "PreviewResolutionError",
  { cause: Schema.Defect(), fallbackMessage: Schema.String },
) {
  override get message(): string {
    return this.fallbackMessage;
  }
}

const isPreviewResolutionError = Schema.is(PreviewResolutionError);

const isAssetNotFoundError = Schema.is(AssetWorkspaceAssetNotFoundError);
const isUnproxiedMediaError = Schema.is(AssetSourceControlMediaUrlValidationError);

function remotePreviewFailureMessage(error: unknown, m: M): string {
  if (!isAssetNotFoundError(error)) {
    return m(
      msg("Reconnect to this environment and try again. The file may have been moved or deleted."),
    );
  }
  const path = error.checkedPath ?? ("path" in error.resource ? error.resource.path : undefined);
  return path ? m(msg`The file was not found at ${{ path }}.`) : error.message;
}

interface ResolvedPreviewUri {
  readonly uri: string;
  readonly dispose?: () => void;
}

async function resolvePreviewUri(
  item: FilePreviewItem,
  signal: AbortSignal,
): Promise<ResolvedPreviewUri | null> {
  const m = await getMessages();
  if ("uri" in item) return { uri: item.uri };
  if ("attachment" in item) {
    return loadLocalAttachmentPreview(item.attachment, signal).catch((error: unknown) => {
      throw new PreviewResolutionError({
        cause: error,
        fallbackMessage: m(msg("Attach the file again and retry.")),
      });
    });
  }
  // Refresh expired URLs before handing them to Quick Look or ACTION_VIEW, which retain them.
  const url = await refreshAssetUrl(item.environmentId, item.resource, signal)
    .then((value) => {
      if (!value) throw translatableError(msg("Reconnect to this environment and try again."));
      return value;
    })
    .catch((error: unknown) => {
      // The server cannot fetch this host (an older release, or the host turned off), so the
      // inline image loaded it directly; the preview does the same.
      if (item.resource._tag === SOURCE_CONTROL_MEDIA_ASSET && isUnproxiedMediaError(error)) {
        return item.resource.url;
      }
      throw new PreviewResolutionError({
        cause: error,
        fallbackMessage: remotePreviewFailureMessage(error, m),
      });
    });
  return { uri: url + (item.srcFragment ?? "") };
}

// Shares from the unresolved item so remote URLs refresh and draft files take their own lease.
function pdfActionsSource(item: FilePreviewItem, m: M): MediaActionsSource {
  const metadata = {
    name: filePreviewName(item, m),
    mimeType: item.mimeType ?? "application/pdf",
    ...(item.sourceIdentifier ? { sourceIdentifier: item.sourceIdentifier } : {}),
  };
  if ("uri" in item) return { ...metadata, uri: item.uri };
  if ("attachment" in item) return { ...metadata, attachment: item.attachment };
  return { ...metadata, environmentId: item.environmentId, resource: item.resource };
}

function ResolvedFilePreview(
  props: FilePreviewSessionOptions & {
    readonly source: FilePreviewSource;
    readonly onRequestClose: () => void;
    readonly onOpenError?: (error: unknown) => void;
    readonly onPresent: (isFinished: () => boolean) => void;
    readonly onAttachFile?: FilePreviewModalProps["onAttachFile"];
  },
) {
  const m = useMessages();
  const gt = useGT();
  const { progressiveGallery, Viewer } = props;
  // Freeze the group at opening; streaming messages and URL refreshes must not reopen the viewer.
  const [items] = useState(() => filePreviewGallery(props.source, []));
  const selectedIndex = items.findIndex(
    (item) => filePreviewKey(item) === filePreviewKey(props.source),
  );
  // Undefined while resolving, null once it cannot be.
  const [uris, setUris] = useState<readonly (string | null | undefined)[]>(() =>
    items.map((item) => ("uri" in item ? item.uri : undefined)),
  );
  const onResolutionError = useEffectEvent((error: unknown) => {
    const failure = isPreviewResolutionError(error)
      ? error
      : new PreviewResolutionError({ cause: error, fallbackMessage: m(msg("Try again.")) });
    if (props.onOpenError) props.onOpenError(failure.cause);
    else Dialog.alert(gt`Could not open preview`, failure.fallbackMessage);
    props.onRequestClose();
  });
  // A sibling that cannot resolve only loses its own page; the selected item closes the preview.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- resolves the frozen gallery once per presentation and holds its local file leases until it closes
  useEffect(() => {
    const controller = new AbortController();
    const leases: (() => void)[] = [];
    const resolveAt = (index: number, uri: string | null) =>
      setUris((current) => current.map((value, at) => (at === index ? uri : value)));
    const pending = items.flatMap((item, index) => ("uri" in item ? [] : [{ item, index }]));
    pending.sort((a, b) => Math.abs(a.index - selectedIndex) - Math.abs(b.index - selectedIndex));
    const queue = pending.values();
    const resolveNext = async () => {
      for (const { item, index } of queue) {
        if (controller.signal.aborted) return;
        await resolvePreviewUri(item, controller.signal).then(
          (resolved) => {
            if (controller.signal.aborted) return resolved?.dispose?.();
            if (resolved?.dispose) leases.push(resolved.dispose);
            resolveAt(index, resolved?.uri ?? null);
          },
          (error: unknown) => {
            if (controller.signal.aborted) return;
            if (index !== selectedIndex) return resolveAt(index, null);
            controller.abort();
            onResolutionError(error);
          },
        );
      }
    };
    for (let worker = 0; worker < Math.min(pending.length, 3); worker++) void resolveNext();
    return () => {
      controller.abort();
      for (const dispose of leases) dispose();
    };
  }, [items, selectedIndex]);
  const selectedItem = items[selectedIndex];
  if (!selectedItem) return null;
  const selected = { ...selectedItem, name: filePreviewName(selectedItem, m) };
  if (selected.kind === "image") {
    const images = items.map((item, index) => {
      const uri = uris[index];
      return {
        ...item,
        name: filePreviewName(item, m),
        sourceIdentifier: filePreviewSourceIdentifier(item),
        ...(uri ? { uri } : uri === null ? { failed: true } : {}),
      };
    });
    if (
      progressiveGallery ||
      items.some((item) => "resource" in item && item.resource._tag === "tool-output-image")
    ) {
      return (
        <Viewer
          source={{ kind: "image", images, selectedIndex }}
          onRequestClose={props.onRequestClose}
          onAttachFile={props.onAttachFile}
          onPresent={props.onPresent}
          {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
        />
      );
    }
    // A viewer that resets image gestures when its sources change waits for every image.
    if (uris.some((uri) => uri === undefined) || uris[selectedIndex] === null) return null;
    const shown = images.filter((_, index) => uris[index] !== null);
    return (
      <Viewer
        source={{
          kind: "image",
          images: shown,
          selectedIndex: shown.indexOf(images[selectedIndex]!),
        }}
        onRequestClose={props.onRequestClose}
        onAttachFile={props.onAttachFile}
        onPresent={props.onPresent}
        {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
      />
    );
  }
  const uri = uris[selectedIndex];
  if (!uri) return null;
  const onOpenError = async (error: unknown) => {
    if (
      selected.webLink &&
      isFileResponseMismatch(error) &&
      (await tryOpenExternalUrl(uri, "markdown-link"))
    )
      return;
    if (props.onOpenError) return props.onOpenError(error);
    Dialog.alert(gt`Could not open preview`, nativeViewerErrorMessage(error, m), [
      { text: gt`Cancel`, style: "cancel" },
      ...(selected.kind === "document"
        ? [
            {
              text: gt`Save or share`,
              onPress: () => {
                const input = {
                  attachment: {
                    name: selected.name,
                    mimeType: selected.mimeType ?? "application/octet-stream",
                  },
                  signal: new AbortController().signal,
                };
                const sharing = /^(file|content):/.test(uri)
                  ? shareLocalAttachment({ ...input, uri })
                  : downloadAndShareAttachment({ ...input, url: uri });
                void sharing.catch(() =>
                  Dialog.alert(gt`Could not share file`, gt`Please try again.`),
                );
              },
            },
          ]
        : []),
    ]);
  };
  const actionsSource =
    selected.kind === "pdf" ? (selected.actionsSource ?? pdfActionsSource(selected, m)) : undefined;
  return (
    <Viewer
      source={{
        ...selected,
        kind: selected.kind,
        uri,
        ...(actionsSource ? { actionsSource } : {}),
      }}
      onRequestClose={props.onRequestClose}
      onOpenError={onOpenError}
      onAttachFile={props.onAttachFile}
      onPresent={props.onPresent}
    />
  );
}

/**
 * The part of FilePreviewModal both platforms share: it resolves sources, freezes the gallery
 * at opening and closes with its screen. Each platform's FilePreviewModal passes its viewer.
 */
export function FilePreviewSession(props: FilePreviewModalProps & FilePreviewSessionOptions) {
  const group = useContext(FilePreviewGallery);
  const source =
    props.source === null
      ? null
      : { ...props.source, gallery: filePreviewGallery(props.source, group) };
  usePreviewPresentation(source && filePreviewKey(source), props.onRequestClose);
  // A tap can land after the native viewer closed but before its close reached the caller, which
  // still holds the same item; that tap only opens a new viewer under a new key.
  // Only a viewer that presented and has since closed reopens; one still resolving never does.
  const [opening, setOpening] = useState<{
    readonly source: FilePreviewModalProps["source"];
    readonly count: number;
    readonly presented: { readonly isFinished: () => boolean } | null;
  }>({ source: props.source, count: 0, presented: null });
  if (opening.source !== props.source) {
    const sameItem =
      opening.source !== null &&
      props.source !== null &&
      filePreviewKey(opening.source) === filePreviewKey(props.source);
    const reopened = sameItem && opening.presented?.isFinished() === true;
    setOpening({
      source: props.source,
      count: opening.count + (reopened ? 1 : 0),
      presented: sameItem && !reopened ? opening.presented : null,
    });
  }
  const { count } = opening;
  const onPresent = (isFinished: () => boolean) =>
    setOpening((current) =>
      current.count === count && current.presented === null
        ? { ...current, presented: { isFinished } }
        : current,
    );

  if (!source) return null;
  return (
    <ResolvedFilePreview
      key={`${opening.count}:${filePreviewKey(source)}`}
      source={source}
      onRequestClose={props.onRequestClose}
      progressiveGallery={props.progressiveGallery}
      Viewer={props.Viewer}
      onAttachFile={props.onAttachFile}
      onPresent={onPresent}
      {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
    />
  );
}
