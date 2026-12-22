import type { GuestConnection } from "./guestConnection";

const CONCURRENT_LOADS = 4;

export interface GuestFileUrls {
  /** Where the file at a guest route shows from, or undefined while it loads or if it cannot. */
  readonly url: (path: string) => string | undefined;
}

/**
 * The thread's images as object URLs. An `<img>` cannot send the link's token or reach a relay
 * link's host, so the page loads each file itself and keeps it for as long as it is open.
 */
export function createGuestFiles(connection: GuestConnection) {
  const urls = new Map<string, string | undefined>();
  const waiting: Array<string> = [];
  const listeners = new Set<() => void>();
  let loading = 0;

  const next = () => {
    while (loading < CONCURRENT_LOADS) {
      const path = waiting.shift();
      if (path === undefined) return;
      loading += 1;
      void load(path).then((blob) => {
        loading -= 1;
        if (blob !== null) {
          urls.set(path, URL.createObjectURL(blob));
          snapshot = { url };
          for (const listener of listeners) listener();
        }
        next();
      });
    }
  };
  const load = async (path: string): Promise<Blob | null> => {
    try {
      const response = await connection.request(path);
      return response.ok ? await response.blob() : null;
    } catch {
      // Forgotten, so the next render that shows it asks again.
      urls.delete(path);
      return null;
    }
  };
  const url = (path: string) => {
    if (!urls.has(path)) {
      urls.set(path, undefined);
      waiting.push(path);
      queueMicrotask(next);
    }
    return urls.get(path);
  };
  let snapshot: GuestFileUrls = { url };

  return {
    /** A new value whenever a file finishes loading, so whoever shows one renders again. */
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Saves the file to the guest's device. Resolves to whether it could. */
    save: async (path: string, name: string): Promise<boolean> => {
      const blob = await load(path);
      if (blob === null) return false;
      const href = URL.createObjectURL(blob);
      Object.assign(document.createElement("a"), { href, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
      return true;
    },
  };
}

export type GuestFiles = ReturnType<typeof createGuestFiles>;
