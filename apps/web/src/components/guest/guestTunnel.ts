interface GuestTunnelModule {
  readonly default: (init: { readonly module_or_path: Response }) => Promise<unknown>;
  readonly connect: (
    endpointId: string,
    relayUrls: ReadonlyArray<string>,
    lookupUrl: string | undefined,
  ) => Promise<GuestTunnel>;
}
export interface GuestTunnel {
  readonly request: (
    method: string,
    path: string,
    headers: ReadonlyArray<string>,
    body: Uint8Array,
  ) => Promise<GuestTunnelResponse>;
  readonly closed: () => Promise<void>;
  readonly close: () => Promise<void>;
}
export interface GuestTunnelResponse {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly contentEncoding: string | undefined;
  readonly read: () => Promise<Uint8Array<ArrayBuffer> | undefined>;
  readonly cancel: () => void;
}

const TUNNEL_MODULE = "/tunnel/supaterm_iroh_guest.js";
const TUNNEL_WASM = "/tunnel/supaterm_iroh_guest_bg.wasm";

let tunnelModule: Promise<GuestTunnelModule> | null = null;
export function loadTunnelModule(): Promise<GuestTunnelModule> {
  if (tunnelModule !== null) return tunnelModule;
  const abort = new AbortController();
  tunnelModule = Promise.all([
    import(
      /* @vite-ignore */ new URL(TUNNEL_MODULE, location.origin).href
    ) as Promise<GuestTunnelModule>,
    fetch(TUNNEL_WASM, { signal: abort.signal }),
  ]).then(async ([module, wasm]) => {
    await module.default({ module_or_path: wasm });
    return module;
  });
  tunnelModule.catch(() => {
    abort.abort();
    tunnelModule = null;
  });
  return tunnelModule;
}
