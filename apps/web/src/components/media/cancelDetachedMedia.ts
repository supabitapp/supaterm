export function cancelDetachedMedia(media: HTMLMediaElement) {
  queueMicrotask(() => {
    if (media.isConnected) return;
    media.removeAttribute("src");
    media.load();
  });
}
