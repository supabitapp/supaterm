import { createVisibleTurnItemsProjector } from "@supaterm/client-runtime/state/thread-requests";
import {
  isProviderSendTurnSupportedImageMimeType,
  type GuestShareView,
  type OrchestrationV2ThreadProjection,
} from "@supaterm/contracts";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isImageAttachment } from "../../types";
import { guestTransport } from "./guestTransport";
import { createGuestAttachmentUrls, guestAttachmentUrl, guestMediaUrl } from "./guestStream.logic";

class GuestImageError extends Schema.TaggedError<GuestImageError>()("GuestImageError", {
  cause: Schema.Defect(),
}) {}
const previews = Semaphore.makeUnsafe(4);
export const openInNewTab = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

async function openGuestFile(
  shareId: string,
  file: { readonly id: string; readonly name: string },
) {
  if (guestTransport.directUrls) {
    openInNewTab(guestAttachmentUrl(shareId, file.id));
    return;
  }
  const response = await guestTransport.request({ op: "attachment", shareId, id: file.id });
  if (!response.ok) return;
  const url = URL.createObjectURL(
    new Blob([await response.blob()], { type: "application/octet-stream" }),
  );
  const a = document.createElement("a");
  a.download = file.name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function imageBlob(response: Response) {
  if (
    !response.ok ||
    !isProviderSendTurnSupportedImageMimeType(response.headers.get("content-type") ?? "")
  )
    throw new Error("Image unavailable");
  return response.blob();
}

function GuestMedia({
  shareId,
  path,
  children,
}: {
  readonly shareId: string;
  readonly path: string;
  readonly children: (url: string | null, failed: boolean) => ReactNode;
}) {
  const [url, setUrl] = useState<string | null>();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the mounted image owns its relay stream and object URL
  useEffect(() => {
    const abort = new AbortController();
    let objectUrl: string | undefined;
    void guestTransport
      .request({ op: "media", shareId, path }, abort.signal)
      .then(imageBlob)
      .then((blob) => {
        if (!abort.signal.aborted) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setUrl(null);
      });
    return () => {
      abort.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, shareId]);
  return children(url ?? null, url === null);
}

export function useGuestFiles(view: GuestShareView, projection: OrchestrationV2ThreadProjection) {
  const [direct] = useState(() => createGuestAttachmentUrls(view.shareId));
  const [project] = useState(createVisibleTurnItemsProjector);
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  const loads = useRef(new Map<string, { controller: AbortController; url?: string }>());
  const items = guestTransport.directUrls ? null : project(projection);
  const { shareId } = view;
  const messages = view.messages;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keep each image alive while it is in the timeline or the pending queue
  useEffect(() => {
    if (!items) return;
    const ids = new Set<string>();
    for (const { item } of items) {
      if (item.type !== "user_message" && item.type !== "assistant_message") continue;
      for (const a of item.attachments ?? []) if (isImageAttachment(a)) ids.add(a.id);
    }
    for (const message of messages)
      for (const a of message.attachments ?? []) if (isImageAttachment(a)) ids.add(a.id);
    const live = loads.current;
    for (const [id, load] of live)
      if (!ids.has(id)) {
        load.controller.abort();
        if (load.url) URL.revokeObjectURL(load.url);
        live.delete(id);
        setUrls((prev) => {
          const next = new Map(prev);
          next.delete(id);
          return next;
        });
      }
    for (const id of ids) {
      if (live.has(id)) continue;
      const controller = new AbortController();
      live.set(id, { controller });
      void Effect.runPromise(
        Effect.tryPromise({
          try: (signal) =>
            guestTransport.request({ op: "attachment", shareId, id }, signal).then(imageBlob),
          catch: (cause) => new GuestImageError({ cause }),
        }).pipe(previews.withPermits(1)),
        { signal: controller.signal },
      )
        .then((blob) => {
          if (controller.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          live.set(id, { controller, url });
          setUrls((prev) => new Map(prev).set(id, url));
        })
        .catch(() => {
          if (!controller.signal.aborted) live.delete(id);
        });
    }
  }, [items, messages, shareId]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- release the remaining object URLs when the share closes
  useEffect(() => {
    const live = loads.current;
    return () => {
      for (const load of live.values()) {
        load.controller.abort();
        if (load.url) URL.revokeObjectURL(load.url);
      }
      live.clear();
    };
  }, []);
  const openFile = useStableCallback((file: { readonly id: string; readonly name: string }) => {
    void openGuestFile(shareId, file).catch(() => {});
  });
  const hostImageUrl = useStableCallback((path: string) =>
    !guestTransport.directUrls
      ? (render: (src: string | null, failed: boolean) => ReactNode) => (
          <GuestMedia key={path} path={path} shareId={shareId}>
            {render}
          </GuestMedia>
        )
      : guestMediaUrl(shareId, path),
  );
  const url = (attachment: { readonly id: string }) => guestAttachmentUrl(shareId, attachment.id);
  const imageUrl = guestTransport.directUrls
    ? url
    : (attachment: { readonly id: string }) => urls.get(attachment.id);
  return {
    hostImageUrl,
    openFile,
    attachmentUrls: guestTransport.directUrls ? direct : () => urls,
    pendingFiles: {
      imageUrl,
      onOpenImage: (attachment: { readonly id: string }) => {
        const src = imageUrl(attachment);
        if (src) openInNewTab(src);
      },
      ...(guestTransport.directUrls ? { fileHref: url } : { onOpenFile: openFile }),
    },
  };
}
