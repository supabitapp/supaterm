import { cdp } from "vite-plus/test/browser";

export async function pauseMediaRequest(name: string) {
  const src = `/__pending-media/${name}`;
  const url = new URL(src, location.href).href;
  const session = cdp();
  const started = Promise.withResolvers<void>();
  const canceled = Promise.withResolvers<boolean>();
  let requestId: string | undefined;
  let count = 0;
  const onRequest = (event: { requestId: string; request: { url: string } }) => {
    if (event.request.url !== url) return;
    count++;
    if (count !== 1) return;
    requestId = event.requestId;
    started.resolve();
  };
  const onFailed = (event: { requestId: string; canceled?: boolean }) => {
    if (event.requestId === requestId) canceled.resolve(event.canceled === true);
  };
  const removeListeners = () => {
    session.off("Network.requestWillBeSent", onRequest);
    session.off("Network.loadingFailed", onFailed);
  };
  session.on("Network.requestWillBeSent", onRequest);
  session.on("Network.loadingFailed", onFailed);
  try {
    await session.send("Network.enable");
  } catch (error) {
    removeListeners();
    throw error;
  }
  return {
    src,
    started: started.promise,
    canceled: canceled.promise,
    get count() {
      return count;
    },
    async [Symbol.asyncDispose]() {
      removeListeners();
      await session.send("Network.disable");
    },
  };
}
