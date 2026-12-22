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
- **The host signs every tunnel.** A legacy tunnel starts with an ephemeral X25519 exchange whose
  transcript the host signs with its identity key
  ([`protocol.ts`](../../packages/shared/src/relay/protocol.ts)). On the iroh transport, QUIC's
  handshake authenticates the same key as the endpoint ID. Neither the relay nor anything on the
  path can stand in for the host or read the traffic. The relay sees which host a client reaches,
  when, and how much traffic flows. The legacy handshake is implemented three times, in
  TypeScript and in the Swift and Kotlin tunnels in `apps/mobile/modules/supaterm-relay-tunnel`, so
  a protocol change moves all three.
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
  ([`httpHostGuard.ts`](../../packages/shared/src/relay/httpHostGuard.ts)). The `relay-client`
  control socket accepts only its own loopback origin.
- **Relay-paired tokens stay in the tunnel.** They never take a plain HTTP route, tailnet included.
  A direct tunnel pins the host key from pairing, so its candidate addresses only need to be
  reachable. The host advertises them as `tunnelEndpoints`, apart from `directEndpoints`, because
  older clients turn every direct endpoint into a plain HTTP route.
- **Tunnels never retry on their own.** The
  [supervisor](./09_connection-runtime.md#one-transport-retry-owner) does. A tunnel cannot see a
  client abandon a loopback request, so a retry loop there would keep dialing an offline host long
  after the client gave up. A failed attempt answers waiting requests with a 5xx carrying
  `X-Supaterm-Relay-Error`. An offline host answers 503, not 404, because a declared 404 blocks the
  environment ([`doorway.rs`](../../native/iroh/src/doorway.rs)).
- **The native tunnel decides when a backgrounded app lets go.** iOS suspends it when its
  background task expires. Android has no such deadline, so it suspends after a fixed grace instead
  of holding the tunnel until the process is frozen. On foreground the tunnel probes itself,
  because replacing the RPC session cannot repair a dead native tunnel.

## Relay hosts answer on two transports

Until the legacy relay is deleted, a host with the relay on answers on the legacy WebSocket relay
and on QUIC relays built on iroh. The [`supaterm-iroh` helper](../../native/iroh) runs the new
transport: a child process of the server and of the desktop app, and a library linked into the
mobile app. [`RelayAccess`](../../apps/server/src/relay/RelayAccess.ts) starts both for the same
identity.

- **One key names the host on both.** The iroh endpoint runs on the same `relay-identity` seed, so
  every saved route, pairing link, and peer link already names the host on the new transport, and
  no saved address is rewritten. A host given a fresh key would strand each client that stayed
  offline while both transports ran.
- **A client never tries the new transport blind.** The relay drops packets for an endpoint that is
  not registered and tells the sender nothing, so an attempt at a host that does not speak it can
  only time out. A client dials it only after the host said so: in a pairing link's `iroh=` hint,
  or in the descriptor read over a connection that proved the host's key.
  [`chooser.ts`](../../packages/shared/src/iroh/chooser.ts) then tries the new transport first and
  the legacy one second, never raced, so a legacy connection from a current client means an old
  host or a failed attempt. That count decides when the legacy relay can go.
- **The advertisement follows the connection.** A host lists `irohRelayUrls` only while the helper
  holds a relay connection, and keeps listing them for a short grace period while it moves to another of
  its relays. Without that grace, every connected client drops its marker each time the host moves and
  takes the legacy relay next time. When the advertisement appears on a live session, the route's
  doorway dials the new transport while the session stays up and switches once it answers
  ([`doorway.ts`](../../packages/shared/src/iroh/doorway.ts)). That reconnect does not count as a
  loss.
- **A host has several relays and is at home on one.** iroh keeps an endpoint on its fastest relay,
  and a relay forwards only to endpoints connected to it. A dial that names several relays sends to
  each and keeps them open as backups, so the others drop its packets for the whole connection.
  A host on Supaterm's relays therefore publishes its home relay to `pkarr.supaterm.com` and a
  client dials it by ID alone
  ([`publishesIrohHomeRelay`](../../packages/contracts/src/relay.ts)). A host on custom relays does
  not publish, so its clients name every relay in its list and never ask the lookup service.
  A dial by ID fails when the lookup does, such as for an older host that publishes nothing, and
  the client takes the legacy relay. Once the legacy relay is gone, the lookup service is on every
  first dial to a host on Supaterm's relays.
- **The relay token is public.** Every endpoint sends [`RELAY_TOKEN`](../../native/iroh/src/node.rs)
  to each relay it uses. Supaterm's relays require it to keep unrelated apps off them. Anyone can
  copy it, so it authenticates nobody. A host whose home relay refuses the token stops advertising
  iroh after the grace period.
- **A copied identity is found by asking the relay.** The legacy relay closes an older
  registration's control socket. iroh routes an endpoint ID to its newest registration, only logs
  the notice it sends the older one, and never tells a copy at home on another relay. The helper
  therefore dials its own ID from a throwaway endpoint and compares a per-launch stamp
  ([`probe.rs`](../../native/iroh/src/probe.rs)). On a mismatch the host stops both transports as
  `superseded`.
- **An Android phone denied the local network permission stays on the relay.** On the host's own
  Wi-Fi it never takes the direct path (measured), and nothing reports why: the system drops the
  app's packets to LAN addresses.

A host that names its own `publicRelayUrl` is never moved onto the default iroh relays. It runs the
new transport only once `irohRelayUrls` names some
([`relay.ts`](../../packages/contracts/src/relay.ts)).

## Guests get their own endpoint

A [share link](./04_environment-auth.md#guest-links-are-not-sessions) is meant to be passed around, so
it never names the host's identity. [GuestRelay](../../apps/server/src/guest/GuestRelay.ts) runs a
second endpoint in the same helper, up while a relay link works and for a day after, so that whoever
opens an ended link hears that it ended:

- **It has its own key and no IP transport.** A link reveals no address of the host, which the main
  endpoint cannot promise, and cannot be turned into a dial at the endpoint paired devices use.
- **It takes only the guest protocol.** Its streams reach the server through a listener that marks
  them as a guest's, and `RelayIngress` opens the guest routes to those sockets and nothing else. A
  paired device's tunnel opens every relay path except the guest routes.
- **Its key outlives the process**, so links survive a server restart.

The guest's end is [`native/iroh-guest`](../../native/iroh-guest) compiled to WebAssembly. A browser
cannot send UDP, so a guest's traffic always crosses a relay, and all of a host's guests share the
bandwidth the relay gives one connection. The page looks the host up by ID from another origin, which
is why the lookup service answers `GET` with `Access-Control-Allow-Origin: *`.

`share.supaterm.com` is static and learns nothing about a thread: a link's token and endpoint sit in
the URL fragment. It is still trusted in a way the relay is not, because it serves the code that holds
the token and decrypts the thread. It always serves the newest page, so that page must keep reading
the streams of every host version that can mint links.

## Pairing words

[`PairingWords`](../../apps/server/src/relay/PairingWords.ts) issues an ordinary pairing link for the
QR code and hands that same link to the device that proves the four words. The words derive the key
of a lookup record that names the host's endpoint and relays, never an address. The first wrong
proof ends the words, which is why four suffice. Consuming or revoking the link ends the words, and
words that end without a successful proof revoke the link. Pairing words need iroh on both ends.

## Peer links over the relay

A [peer link](./05_remote.md#peer-links) to a relay address reaches the peer through a tunnel the
server opens itself. `PeerLinks` holds a
[`RelayCompanion`](../../apps/server/src/relay/RelayCompanion.ts) lease per relay address, with the
handshake a client uses, and releases it when the link is forgotten. The peer's `RelayIngress` lets
`/mcp` and the MCP OAuth endpoints through the tunnel for this and nothing else new.
