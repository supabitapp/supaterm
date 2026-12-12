import { cdp } from "vite-plus/test/browser";

export async function pauseMediaRequest(src: string) {
  const session = cdp();
  const started = Promise.withResolvers<void>();
  const canceled = Promise.withResolvers<boolean>();
  let requestId: string | undefined;
  let count = 0;
  const onPaused = (event: { networkId?: string }) => {
    count++;
    if (count !== 1) return;
    requestId = event.networkId;
    if (requestId === undefined) started.reject(new Error(`No network ID for ${src}`));
    else started.resolve();
  };
  const onFailed = (event: { requestId: string; canceled?: boolean }) => {
    if (event.requestId === requestId) canceled.resolve(event.canceled === true);
  };
  await session.send("Network.enable");
  try {
    await session.send("Fetch.enable", { patterns: [{ urlPattern: `*${src}` }] });
  } catch (error) {
    await session.send("Network.disable");
    throw error;
  }
  session.on("Fetch.requestPaused", onPaused);
  session.on("Network.loadingFailed", onFailed);
  return {
    started: started.promise,
    canceled: canceled.promise,
    get count() {
      return count;
    },
    async [Symbol.asyncDispose]() {
      session.off("Fetch.requestPaused", onPaused);
      session.off("Network.loadingFailed", onFailed);
      await session.send("Fetch.disable");
      await session.send("Network.disable");
    },
  };
}
