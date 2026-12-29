import { createRelayCompanionControl, isRelayCompanion } from "./relayCompanion";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RelayGateway from "@supaterm/client-runtime/relay";
import { relayEndpointKey, relayPath } from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const companion = createRelayCompanionControl();
    yield* Effect.addFinalizer(() => Effect.sync(() => companion.close()));
    const desktop = typeof window === "undefined" ? undefined : window.desktopBridge;
    return RelayGateway.layer({
      available: desktop !== undefined || isRelayCompanion(),
      fetch: (input, init) => globalThis.fetch(input, init),
      open: async (address, report, iroh) => {
        if (desktop) {
          const { startRelay, stopRelay } = desktop;
          const identity = canonicalRelayAddress(address) ?? address;
          const endpointKey = relayEndpointKey(identity, iroh());
          const unsubscribe = desktop.onRelayViaChanged((change) => {
            if (canonicalRelayAddress(change.address) !== identity) return;
            if (change.endpointKey !== undefined && change.endpointKey !== endpointKey) return;
            if (change.recordUpdated) report(undefined, true);
            else report(relayPath(change.via ?? undefined, change.peerIp));
          });
          let closed = false;
          let started: { readonly route: string; readonly origin: Promise<string> } | undefined;
          return {
            // Every remote HTTP request prepares its origin, so the desktop is only asked again
            // when the route changes or a connection is about to open.
            prepare: (connecting) => {
              if (closed) return Promise.reject(new Error("Relay endpoint closed"));
              const route = JSON.stringify(iroh() ?? null);
              if (!connecting && started?.route === route) return started.origin;
              const current = { route, origin: startRelay(address, iroh()) };
              started = current;
              current.origin.catch(() => {
                if (started === current) started = undefined;
              });
              return current.origin;
            },
            close: () => {
              closed = true;
              started = undefined;
              unsubscribe();
              return stopRelay(address);
            },
          };
        }
        if (!isRelayCompanion())
          throw new Error(
            "Run supaterm relay-client locally to connect this browser through the relay.",
          );
        return {
          prepare: async (connecting) => {
            const resolved = await companion.request("open", address, {
              report,
              iroh: iroh(),
              connecting,
            });
            if (!resolved) throw new Error("The companion did not return a relay origin.");
            const origin = new URL(resolved);
            if (
              origin.protocol !== "http:" ||
              origin.hostname !== "127.0.0.1" ||
              !origin.port ||
              origin.username ||
              origin.password
            )
              throw new Error("Invalid relay companion origin");
            return origin.origin;
          },
          close: async () => {
            await companion.request("close", address);
          },
        };
      },
    });
  }),
);
