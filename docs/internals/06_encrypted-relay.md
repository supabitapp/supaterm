# Encrypted Relay

The Encrypted Relay lets a client reach an environment it has no address for. The host keeps an
outbound connection to its relays (Supaterm's unless configured otherwise), and a paired client
reaches it through them or directly, with the same end-to-end encryption either way. The relay
forwards ciphertext and issues no credential: a relay pairing link carries an ordinary pairing
credential, and every request inside the tunnel authenticates with the environment as on any other
route ([environment auth](./04_environment-auth.md)).

`publicRelayEnabled` turns the relay on. A managed policy that sets `limits.relay` to false, or
allows no remote clients, turns it off and refuses relay pairing links whatever the setting says
([`managedLimits.ts`](../../apps/server/src/policy/managedLimits.ts)). Relay deployment lives in the
[infrastructure runbook](../operations/02_infrastructure.md). User setup is in
[remote access](../user/remote-access.md#pair-through-the-encrypted-relay).

## The relay is not trusted

- **A relay address is the host's key.** The host's Ed25519 key comes from the `relay-identity`
  secret ([`RelayIdentity.ts`](../../apps/server/src/relay/RelayIdentity.ts)). Its relay address,
  `https://<key>.relay.supaterm.alt/`, spells out the public key under a suffix RFC 9476 reserves
  for names outside DNS, so it never resolves. A client pins that key at pairing.
- **The host proves its key on every tunnel.** That key is also the host's iroh endpoint ID, and
  QUIC's handshake authenticates it. Neither the relay nor anything on the path can stand in for the
  host or read the traffic. The relay sees which host a client reaches, when, and how much traffic
  flows.
- **Host addresses go out before authentication.** iroh sends an endpoint's candidate addresses
  during connection setup, before any hook the application runs, and has no switch per connection.
  Anyone holding a relay address, which every relay pairing link contains even once spent, can
  learn the host's LAN, tailnet, and public addresses. Direct connections are worth that. Nothing
  may describe a relay address as hiding where the host is. A host on Supaterm's relays also
  publishes its home relay, never an address, so anyone holding its ID can see which relay it uses
  and when it last published.
- **No third party is in the path.** Endpoints start from iroh's minimal preset with an explicit
  relay list and Supaterm's own lookup service ([`node.rs`](../../native/iroh/src/node.rs)). Its
  default preset adds another operator's relays and address lookup.

## Tunneled requests never look local

Tunneled requests reach the same HTTP server as every other request, on a socket that would
otherwise look like loopback.

- [`RelayIngress`](../../apps/server/src/relay/RelayIngress.ts) serves only the client API paths
  (`/ws`, `/ws/voice`, `/api/`, token exchange, the environment descriptor) and the `/mcp` and MCP OAuth paths
  through a tunnel. It strips cookies both ways: browsers attach cookies by host, not port, so a
  loopback cookie can belong to any other local server.
- The iroh helper hands each client stream to the server over a private loopback listener that
  accepts only connections opening with a per-launch secret.
  [`IrohIngress`](../../apps/server/src/iroh/IrohIngress.ts) marks the socket as tunneled before the
  HTTP server reads it. Left as loopback, the request would earn the forwarded-address trust in
  [`auth/utils.ts`](../../apps/server/src/auth/utils.ts) and skip the path guard. The mark, not the
  address, decides both: a client on the same machine has a loopback address of its own.

## Clients go through a loopback doorway

Desktop main, the mobile native modules, and `supaterm relay-client` for a browser open a doorway
per relay host: an `http://127.0.0.1:<port>` origin whose connections run through the tunnel. The
client runtime then talks HTTP and WebSocket to that origin as on any other route
([`gateway.ts`](../../packages/client-runtime/src/relay/gateway.ts)). A browser served from anywhere
else cannot reach a relay host as a paired client.

- **A doorway serves only its own origin.** It accepts only requests addressed to its own
  `127.0.0.1:<port>` and strips their cookies
  ([`guard.rs`](../../native/iroh/src/guard.rs)). The `relay-client`
  control socket accepts only its own loopback origin.
- **Relay-paired tokens stay in the tunnel.** They never take a plain HTTP route, tailnet included.
  A tunnel pins the host key from pairing, so its candidate addresses only need to be reachable.
  The host advertises them as `irohEndpoints`, apart from `directEndpoints`, which clients turn into
  plain HTTP routes.
- **A quiet connection is not trusted with new requests.** QUIC takes 45 seconds to notice that a
  host vanished, and requests sent meanwhile hang. After a network change, or once sent data goes unacknowledged, the doorway races a fresh dial against the
  old connection. It never closes the old one, whose open streams may still recover. iroh sends the
  new dial along the old connection's path, so if that path is what died, the dial waits for iroh
  to drop it.
- **A client endpoint that lost its relay is replaced, not waited for.** iroh's relay retry delay
  grows past 16 seconds and nothing can cut it short. All of a client's hosts share one endpoint, so
  after an outage every one of them would look offline on a working network. New and waiting dials
  move to a fresh endpoint, which has a new client ID and knows no old paths. Open connections keep
  the endpoint they were dialed on, which still hears of network changes and closes after the last of
  them ([`node.rs`](../../native/iroh/src/node.rs)).
- **Android counts all doorways as one host.** OkHttp limits running requests per host name and
  ignores the port, so the app raises that limit. Otherwise a few sleeping machines would hold up
  requests to the ones that are awake.
- **Tunnels never retry on their own.** The
  [supervisor](./09_connection-runtime.md#one-transport-retry-owner) does. A tunnel cannot see a
  client abandon a loopback request, so a retry loop there would keep dialing an offline host long
  after the client gave up. A failed attempt answers waiting requests with a 5xx carrying
  `X-Supaterm-Relay-Error`. An offline host answers 503, not 404, because a declared 404 blocks the
  environment ([`doorway.rs`](../../native/iroh/src/doorway.rs)).
- **The native tunnel decides when a backgrounded app lets go.** iOS suspends it when its
  background task expires. Android suspends after a grace period. A video save that the user
  started through a relay doorway keeps that transport alive until the last such transfer ends.
  On foreground the tunnel probes itself, because replacing the RPC session cannot repair a dead
  native tunnel.

## Hosts and their relays

The relays are QUIC relays built on iroh. The [`supaterm-iroh` helper](../../native/iroh) runs both
ends: a child process of the server and of the desktop app, and a library linked into the mobile
app. A build without it has no relay.

- **A host has several relays and is at home on one.** iroh keeps an endpoint on its fastest relay,
  and a relay forwards only to endpoints connected to it. A dial that names several relays sends to
  each and keeps them open as backups, so the others drop its packets for the whole connection.
  A host on Supaterm's relays therefore publishes its home relay to `pkarr.supaterm.com` and a
  client dials it by ID alone
  ([`publishesIrohHomeRelay`](../../packages/contracts/src/relay.ts)). A host on custom relays does
  not publish, so its clients name every relay in its list and never ask the lookup service.
- **A dial starts where the host was last.** The connected host reports its home relay and a client
  saves it with the route, so a dial need not wait for the lookup, even right after the app starts.
  The client watches the signed record while dialing and through retry delays, then closes the
  watch when connected. If discovery fails before it answers and no saved home has connected after a
  head start, it probes the other listed relays separately so only the answering relay is added to the
  connection.
- **A record is a route hint, not proof of presence.** The host publishes when its relay connects,
  even if the URL stayed the same. That fresh signature can wake a waiting client. A watch starts
  with the latest record or an explicit miss, so a phone that slept through a publish catches up.
  New clients use WebSockets for discovery and pairing. The Worker keeps HTTP GET and PUT for
  older clients against the same stored packets. Retrying a lost acknowledgement must not trigger
  a second wakeup.
- **Saved addresses are the last resort.** They are how a client on the host's own network reaches
  it when the internet is down. They wait a moment, because one that no longer answers holds the
  relay path back by about a second.
- **The advertisement does not follow the connection.** A host names its address and relays for as
  long as the relay is on, also while it reconnects or moves to another of its relays. A client that
  saw the address go would drop its route.
- **Hosts still name the retired WebSocket relay.** Clients through v26.12 save how to reach a relay
  host only when its descriptor carries `relayUrl`, so hosts send a constant that nothing else reads
  ([`RETIRED_RELAY_URL`](../../packages/contracts/src/relay.ts)). A managed policy that pinned its
  own WebSocket relay and names no `irohRelayUrls` turns the relay off: it promised those machines
  would never move onto Supaterm's.
- **The relay token is public.** Every endpoint sends [`RELAY_TOKEN`](../../native/iroh/src/node.rs)
  to each relay it uses. Supaterm's relays require it to keep unrelated apps off them. Anyone can
  copy it, so it authenticates nobody.
- **A copied identity is found by asking the relay.** iroh routes an endpoint ID to its newest
  registration, only logs the notice it sends the older one, and never tells a copy at home on
  another relay. The helper therefore dials its own ID from a throwaway endpoint and compares a
  per-launch stamp ([`probe.rs`](../../native/iroh/src/probe.rs)). On a mismatch the host stops as
  `superseded`.
- **An Android phone denied the local network permission stays on the relay.** On the host's own
  Wi-Fi it never takes the direct path (measured), and nothing reports why: the system drops the
  app's packets to LAN addresses.

## Share links get their own endpoint

A [share link](./04_environment-auth.md#share-links-are-not-sessions) is meant to be passed around, so
it never names the host's identity. [GuestRelay](../../apps/server/src/guest/GuestRelay.ts) runs a
second endpoint in the same helper. It is up whenever sharing is on, not only while a link works, so
that whoever opens an ended link hears that it ended:

- **It has its own key and no IP transport.** A link reveals no address of the host, which the main
  endpoint cannot promise, and cannot be turned into a dial at the endpoint paired devices use.
- **It takes only the guest protocol.** Its streams reach the server through a listener that marks
  them as a guest's, and `RelayIngress` opens the guest routes to those sockets and nothing else. A
  paired device's tunnel opens every relay path except the guest routes.
- **Its key outlives the process**, so links survive a server restart.

The guest's end is [`native/iroh-guest`](../../native/iroh-guest) compiled to WebAssembly. A browser
cannot send UDP, so a guest's traffic always crosses a relay, and all of a host's guests share the
bandwidth the relay gives one connection. The page looks the host up by ID over a read-only WebSocket. Older pages
still need cross-origin HTTP reads.

`share.supaterm.com` is static and learns nothing about a thread: a link's token and endpoint sit in
the URL fragment. It is still trusted in a way the relay is not, because it serves the code that holds
the token and decrypts the thread. It always serves the newest page, so that page must keep reading
the streams of every host version that can mint links. A host sends one encoding and asks nothing of
the page, so a new encoding has to be readable by the page before a host sends it. Compression is the
exception: the page asks for gzip on every request, because a browser neither asks for it nor undoes it
inside the tunnel, and an older page that does not ask gets plain bytes.

## Pairing words

[`PairingWords`](../../apps/server/src/relay/PairingWords.ts) issues an ordinary pairing link for the
QR code and hands that same link to the device that proves the four words. The words derive the key
of a lookup record that names the host's endpoint and relays, never an address. A custom
`irohLookupUrl` travels alongside the words because a joining device has no settings from that host
yet. A fresh client starts without relays and learns them from the record. This lookup is separate
from the home relay directory, which only hosts on Supaterm's relays use. The first wrong
proof ends the words, which is why four suffice. Consuming or revoking the link ends the words, and
words that end without a successful proof revoke the link.

## Peer links over the relay

A [peer link](./05_remote.md#peer-links) to a relay address reaches the peer through a tunnel the
server opens itself. `PeerLinks` holds a
[`RelayCompanion`](../../apps/server/src/relay/RelayCompanion.ts) lease per relay address, with the
handshake a client uses, and releases it when the link is forgotten. The peer's `RelayIngress` lets
`/mcp` and the MCP OAuth endpoints through the tunnel for this and nothing else new.
