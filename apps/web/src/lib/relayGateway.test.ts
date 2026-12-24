import { expect, it } from "@effect/vitest";
import { RelayGateway } from "@supaterm/client-runtime/relay";
import type { DesktopRelayViaChange } from "@supaterm/contracts/ipc";
import type { IrohRoute } from "@supaterm/contracts/relay";
import * as Effect from "effect/Effect";
import { afterEach, vi } from "vite-plus/test";
import { layer } from "./relayGateway.ts";

const address = `https://${"11".repeat(16)}.${"22".repeat(16)}.relay.supaterm.alt`;
const otherAddress = `https://${"33".repeat(16)}.${"44".repeat(16)}.relay.supaterm.alt`;
const iroh: IrohRoute = { relayUrls: ["https://iroh.example/"] };

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubDesktopBridge() {
  const listeners = new Set<(change: DesktopRelayViaChange) => void>();
  const bridge = {
    startRelay: vi.fn(async (_address: string, _iroh?: IrohRoute) => "http://127.0.0.1:4321"),
    stopRelay: vi.fn(async (_address: string) => {}),
    onRelayViaChanged: vi.fn((listener: (change: DesktopRelayViaChange) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
  };
  vi.stubGlobal("window", { desktopBridge: bridge });
  return {
    bridge,
    listeners,
    push: (change: DesktopRelayViaChange) => {
      for (const listener of listeners) listener(change);
    },
  };
}

it.effect("asks the desktop again only for a new route or a connection about to open", () => {
  const { bridge } = stubDesktopBridge();
  const moved: IrohRoute = { ...iroh, homeRelayUrl: "https://iroh.example/" };
  return Effect.gen(function* () {
    const gateway = yield* RelayGateway;
    bridge.startRelay.mockResolvedValueOnce("http://127.0.0.1:5001");
    const lease = gateway.lease(address, iroh);
    const prepare = Effect.promise(() => lease.prepare());
    expect(yield* prepare).toBe("http://127.0.0.1:5001");
    expect(yield* prepare).toBe("http://127.0.0.1:5001");
    expect(yield* Effect.promise(() => gateway.resolve(address, iroh))).toBe(
      "http://127.0.0.1:4321",
    );
    expect(yield* prepare).toBe("http://127.0.0.1:4321");
    yield* Effect.promise(() => gateway.resolve(address, moved));
    expect(bridge.startRelay.mock.calls).toEqual([
      [address, iroh],
      [address, iroh],
      [address, moved],
    ]);
    yield* Effect.promise(() => gateway.release(address));
    expect(bridge.stopRelay).toHaveBeenCalledOnce();
  }).pipe(Effect.provide(layer));
});

it.effect("reports the desktop tunnel's pushed transport for its own address until closed", () => {
  const { bridge, listeners, push } = stubDesktopBridge();
  return Effect.gen(function* () {
    const gateway = yield* RelayGateway;
    let notified = 0;
    const unsubscribe = gateway.subscribe(() => {
      notified++;
    });
    yield* Effect.promise(() => gateway.resolve(address, iroh));
    expect(gateway.path(address)).toBeUndefined();

    push({ address: `${address}/`, via: "direct", peerIp: "192.168.1.50" });
    expect(gateway.path(address)).toEqual({ via: "direct", peerIp: "192.168.1.50" });
    push({ address: otherAddress, via: "relay" });
    push({ address, endpointKey: "another doorway", via: "direct", peerIp: "100.88.14.7" });
    expect(gateway.path(address)).toEqual({ via: "direct", peerIp: "192.168.1.50" });
    expect(gateway.path(otherAddress)).toBeUndefined();
    push({ address, via: "relay" });
    expect(gateway.path(address)).toEqual({ via: "relay" });
    push({ address, via: null });
    expect(gateway.path(address)).toBeUndefined();
    push({ address, via: "direct" });
    expect(notified).toBe(4);
    expect(bridge.onRelayViaChanged).toHaveBeenCalledOnce();
    expect(bridge.startRelay).toHaveBeenCalledOnce();

    yield* Effect.promise(() => gateway.release(address));
    expect(listeners.size).toBe(0);
    expect(gateway.path(address)).toBeUndefined();
    expect(notified).toBe(5);
    unsubscribe();
  }).pipe(Effect.provide(layer));
});
