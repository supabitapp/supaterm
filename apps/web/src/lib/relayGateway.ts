import { createRelayCompanionControl, isRelayCompanion } from "./relayCompanion";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RelayGateway from "@supaterm/client-runtime/relay";
import {
  relayEndpointKey,
  relayPath,
  type TransportChoice,
} from "@supaterm/shared/relay/loopbackPool";
import { canonicalRelayAddress } from "@supaterm/shared/relay/protocol";
import { directTunnelUrls } from "@supaterm/shared/relay/tunnel";

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const companion = createRelayCompanionControl();
    yield* Effect.addFinalizer(() => Effect.sync(() => companion.close()));
    const desktop = typeof window === "undefined" ? undefined : window.desktopBridge;
    return RelayGateway.layer({
      available: desktop !== undefined || isRelayCompanion(),
      usesIroh: true,
      fetch: (input, init) => globalThis.fetch(input, init),
      open: async (address, relayUrl, directUrls, report, iroh) => {
        if (desktop) {
          const { startRelay, stopRelay } = desktop;
          const identity = canonicalRelayAddress(address) ?? address;
          const endpointKey = relayEndpointKey(identity, relayUrl, iroh());
          const unsubscribe = desktop.onRelayViaChanged((change) => {
            if (canonicalRelayAddress(change.address) !== identity) return;
            if (change.endpointKey !== undefined && change.endpointKey !== endpointKey) return;
            report(relayPath(change.via ?? undefined, change.peerIp));
          });
          let closed = false;
          let started:
            | { readonly candidates: string; readonly origin: Promise<string> }
            | undefined;
          return {
            // Every remote HTTP request prepares its origin, so the desktop
            // tunnel is only restarted when its direct candidates change. A host on
            // the new transport is also asked again when its doorway may choose another
            // transport: before each connection, and once the host says it answers there.
            prepare: (choice) => {
              if (closed) return Promise.reject(new Error("Relay endpoint closed"));
              const urls = directTunnelUrls(directUrls(), relayUrl);
              const route = iroh();
              const candidates = JSON.stringify([urls, route?.directAddrs ?? []]);
              const choosing = route === undefined ? undefined : choice;
              const start = () =>
                route === undefined
                  ? startRelay(address, relayUrl, urls)
                  : startRelay(address, relayUrl, urls, {
                      iroh: route,
                      ...(choosing ? { [choosing]: true } : {}),
                    });
              const inUse = started;
              if (choosing === "upgrading" && inUse?.candidates === candidates) {
                // Requests keep the origin in use while the doorway tries the new transport.
                const origin = start();
                return origin.then((upgraded) => {
                  if (started === inUse) started = { candidates, origin };
                  return upgraded;
                });
              }
              if (inUse !== undefined && inUse.candidates === candidates && !choosing)
                return inUse.origin;
              const current = { candidates, origin: start() };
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
        const prepare = async (choosing?: TransportChoice) => {
          const route = iroh();
          const resolved = await companion.request(
            "open",
            address,
            relayUrl,
            directTunnelUrls(directUrls(), relayUrl),
            {
              report,
              ...(route === undefined ? {} : { iroh: route }),
              ...(choosing ? { choosing } : {}),
            },
          );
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
        };
        return {
          prepare,
          close: async () => {
            await companion.request("close", address);
          },
        };
      },
    });
  }),
);
