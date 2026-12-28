/**
 * The LAN and tailnet addresses this server listens on now, which clients save as faster routes.
 * Only bound addresses are listed: a loopback-only server lists none, because its loopback
 * address means a different machine to every client.
 */
import type { ServerDirectEndpoint } from "@supaterm/contracts/server";
import {
  buildTailscaleHttpsBaseUrl,
  probeTailscaleHttpsEndpoint,
  readTailscaleStatus,
} from "@supaterm/tailscale";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

import * as HostProcess from "@supaterm/shared/HostProcess";
import {
  formatHostForUrl,
  isBenchmarkingAddressHost,
  isTailnetHost,
  isWildcardHost,
} from "@supaterm/shared/hostClassification";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "./ServerEnvironment.ts";
import { isLoopbackHost, isPrivateNetworkAddress } from "../startupAccess.ts";

type NetworkInterfacesMap = ReturnType<typeof NodeOS.networkInterfaces>;

/**
 * Stays under the config read's own discovery timeout, so a slow `tailscale`
 * CLI drops only the tailnet name and never the LAN addresses.
 */
const TAILSCALE_ENDPOINT_TIMEOUT = Duration.seconds(3);

export class DirectEndpoints extends Context.Service<
  DirectEndpoints,
  {
    readonly resolveAvailable: () => Effect.Effect<ReadonlyArray<ServerDirectEndpoint>>;
    readonly resolve: () => Effect.Effect<ReadonlyArray<ServerDirectEndpoint>>;
  }
>()("supaterm/environment/DirectEndpoints") {}

const isAdvertisableAddress = (address: string): boolean =>
  !isLoopbackHost(address) && isPrivateNetworkAddress(address);

/**
 * Container, VM, Kubernetes and hotspot networks reach only this machine's guests. Docker bridges are
 * `br-` plus 12 hex digits; host bridges such as `br0`, `br-lan` or Proxmox's `vmbr0` carry the LAN.
 * Windows hotspot adapters are named `Local Area Connection* 2`, with the asterisk in every language.
 */
const VIRTUAL_INTERFACE =
  /^(docker|br-[0-9a-f]{12}$|veth|virbr|vmnet|vboxnet|vEthernet|podman|cni|flannel|cali|tunl|kube-ipvs|lxcbr|lxdbr|bridge[1-9]\d\d)|\* \d+$/;

/**
 * systemd-nspawn's `ve-*`/`vz-*` and NixOS containers' `vb-*` name host-side
 * veths after the machine. Windows aliases are user-renameable, so these
 * prefixes only apply to Linux interface discovery.
 */
const LINUX_CONTAINER_INTERFACE = /^(ve-|vb-|vz-)/;

const isVirtualInterface = (name: string, platform: NodeJS.Platform): boolean =>
  VIRTUAL_INTERFACE.test(name) || (platform === "linux" && LINUX_CONTAINER_INTERFACE.test(name));

const isTailscaleInterface = (
  name: string,
  entries: ReadonlyArray<NodeOS.NetworkInterfaceInfo>,
): boolean =>
  /^tailscale/i.test(name) ||
  entries.some((entry) => entry.family === "IPv6" && isTailnetHost(entry.address));

const tailscaleAddressesOf = (interfaces: NetworkInterfacesMap) =>
  new Set(
    Object.entries(interfaces).flatMap(([name, entries = []]) =>
      isTailscaleInterface(name, entries) ? entries.map((entry) => entry.address) : [],
    ),
  );

export function advertisedTailscaleIps(
  addrs: ReadonlyArray<string>,
  interfaces: NetworkInterfacesMap,
) {
  const ips = tailscaleAddressesOf(interfaces);
  return [...ips].filter((ip) => addrs.some((addr) => addr.startsWith(formatHostForUrl(ip) + ":")));
}

// Windows adapter names are mutable; Linux bridges can inherit these MACs.
const WINDOWS_HOST_ADAPTER_MAC = /^(0a:00:27|00:50:56:c0:00):/i;

interface BoundNetwork {
  readonly platform: NodeJS.Platform;
  readonly host: string | undefined;
  readonly port: number;
  readonly interfaces: NetworkInterfacesMap;
  readonly privateNetworkOnly?: boolean | undefined;
}

export function resolveBoundEndpoints(
  input: BoundNetwork & {
    readonly isolatedBridges?: ReadonlySet<string>;
  },
): ReadonlyArray<ServerDirectEndpoint> {
  if (isLoopbackHost(input.host)) return [];
  const tailscaleAddresses = tailscaleAddressesOf(input.interfaces);
  const interfaces = Object.entries(input.interfaces);
  if (input.privateNetworkOnly)
    interfaces.sort(([a], [b]) => Number(a.startsWith("br-")) - Number(b.startsWith("br-")));
  const addresses = isWildcardHost(input.host)
    ? interfaces
        .flatMap(([name, entries]) =>
          isVirtualInterface(name, input.platform) || input.isolatedBridges?.has(name)
            ? []
            : (entries ?? []),
        )
        .filter(
          (entry) =>
            !entry.internal &&
            entry.family === "IPv4" &&
            isAdvertisableAddress(entry.address) &&
            // VPN and proxy clients number their tunnels here, so it is never a LAN.
            !isBenchmarkingAddressHost(entry.address) &&
            !(input.platform === "win32" && WINDOWS_HOST_ADAPTER_MAC.test(entry.mac)),
        )
        .map((entry) => entry.address)
    : [input.host!].filter(
        (address) =>
          isAdvertisableAddress(address) || (NodeNet.isIPv6(address) && isTailnetHost(address)),
      );
  return [...new Set(addresses)].map((address) => ({
    kind: tailscaleAddresses.has(address) ? "tailnet" : "lan",
    httpBaseUrl: `http://${formatHostForUrl(address)}:${input.port}/`,
  }));
}

const SYSFS_NET = "/sys/class/net";

/**
 * Linux bridges with no port leading to a NIC, such as a container network
 * under any name. A host bridge like `br0` enslaves the NIC, directly or
 * through a bond or VLAN, and stays listed.
 */
const readIsolatedLinuxBridges = Effect.fn("DirectEndpoints.readIsolatedLinuxBridges")(function* (
  names: ReadonlyArray<string>,
  root = SYSFS_NET,
) {
  const fs = yield* FileSystem.FileSystem;
  const exists = (path: string) => fs.exists(path).pipe(Effect.orElseSucceed(() => false));
  const list = (path: string) =>
    fs.readDirectory(path).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const reachesHardware: (name: string, depth: number) => Effect.Effect<boolean> =
    Effect.fnUntraced(function* (name: string, depth: number) {
      if (yield* exists(`${root}/${name}/device`)) return true;
      if (depth === 0) return false;
      const lowers = (yield* list(`${root}/${name}`)).flatMap((entry) =>
        entry.startsWith("lower_") ? [entry.slice("lower_".length)] : [],
      );
      for (const lower of lowers) {
        if (yield* reachesHardware(lower, depth - 1)) return true;
      }
      return false;
    });
  const isolated = new Set<string>();
  for (const name of names) {
    if (!(yield* exists(`${root}/${name}/bridge`))) continue;
    let uplinked = false;
    for (const port of yield* list(`${root}/${name}/brif`)) {
      if (yield* reachesHardware(port, 3)) {
        uplinked = true;
        break;
      }
    }
    if (!uplinked) isolated.add(name);
  }
  return isolated;
});

export const discoverBoundEndpoints = Effect.fn("DirectEndpoints.discoverBoundEndpoints")(
  function* (input: BoundNetwork) {
    if (input.platform !== "linux" || !isWildcardHost(input.host))
      return resolveBoundEndpoints(input);
    const isolatedBridges = yield* readIsolatedLinuxBridges(Object.keys(input.interfaces));
    return resolveBoundEndpoints({ ...input, isolatedBridges });
  },
);

/** @public */
export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const httpClient = yield* HttpClient.HttpClient;
  const platform = yield* HostProcess.Platform;
  const fileSystem = yield* FileSystem.FileSystem;
  const networkInterfaces = yield* HostProcess.NetworkInterfaces;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;

  const serveState = yield* Ref.make<{
    readonly servedUrl: Option.Option<string>;
    readonly httpsOwnsPort: boolean;
    readonly tailnetIpv4Addresses: ReadonlyArray<string>;
  }>({ servedUrl: Option.none(), httpsOwnsPort: false, tailnetIpv4Addresses: [] });
  let boundCaptureSeq = 0;
  let latestBoundCapture: {
    readonly seq: number;
    readonly endpoints: ReadonlyArray<ServerDirectEndpoint>;
  } | null = null;
  const resolveAvailable = Effect.fn("DirectEndpoints.resolveAvailable")(function* () {
    const captureSeq = ++boundCaptureSeq;
    const bound = yield* discoverBoundEndpoints({
      platform,
      host: config.host,
      port: config.port,
      privateNetworkOnly: config.privateNetworkOnly,
      interfaces: networkInterfaces(),
    }).pipe(Effect.provideService(FileSystem.FileSystem, fileSystem));
    // Order by interface capture time so a slower bridge check cannot regress a newer sample.
    const endpoints =
      latestBoundCapture !== null && captureSeq < latestBoundCapture.seq
        ? latestBoundCapture.endpoints
        : (latestBoundCapture = { seq: captureSeq, endpoints: bound }).endpoints;
    const { servedUrl, httpsOwnsPort, tailnetIpv4Addresses } = yield* Ref.get(serveState);
    // Serve answers plain HTTP on its HTTPS port with a 400, so those addresses cannot connect.
    const usable = httpsOwnsPort
      ? endpoints.filter(
          (endpoint) =>
            endpoint.kind !== "tailnet" &&
            !tailnetIpv4Addresses.includes(new URL(endpoint.httpBaseUrl).hostname),
        )
      : endpoints;
    return Option.isSome(servedUrl)
      ? [...usable, { kind: "tailnet" as const, httpBaseUrl: servedUrl.value }]
      : usable;
  });

  const resolve = Effect.gen(function* () {
    // Tailscale Serve forwards to loopback, so it works even for a loopback-only server. The
    // name is listed only once it answers as this server, since Serve setup can fail without
    // stopping startup; a slow probe leaves it out rather than holding back the rest.
    if (config.tailscaleServeEnabled) {
      const discovered = yield* readTailscaleStatus.pipe(
        Effect.flatMap(({ magicDnsName, tailnetIpv4Addresses }) => {
          if (magicDnsName === null) {
            return Effect.succeed({
              servedUrl: Option.none<string>(),
              httpsOwnsPort: false,
              tailnetIpv4Addresses,
            });
          }
          const httpBaseUrl = buildTailscaleHttpsBaseUrl({
            magicDnsName,
            servePort: config.tailscaleServePort,
          });
          return probeTailscaleHttpsEndpoint({ baseUrl: httpBaseUrl, environmentId }).pipe(
            Effect.map((result) => ({
              servedUrl: result === "matched" ? Option.some(httpBaseUrl) : Option.none<string>(),
              httpsOwnsPort: result !== "unreachable" && config.tailscaleServePort === config.port,
              tailnetIpv4Addresses,
            })),
          );
        }),
        Effect.timeoutOption(TAILSCALE_ENDPOINT_TIMEOUT),
        Effect.orElseSucceed(() => Option.none()),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(HttpClient.HttpClient, httpClient),
      );
      // No answer does not show that Serve released the port, so only the unverified URL goes.
      yield* Ref.update(serveState, (current) =>
        Option.getOrElse(discovered, () => ({ ...current, servedUrl: Option.none<string>() })),
      );
    }
    return yield* resolveAvailable();
  });

  return DirectEndpoints.of({
    resolveAvailable,
    resolve: Effect.fn("DirectEndpoints.resolve")(function () {
      return resolve;
    }),
  });
});

export const layer = Layer.effect(DirectEndpoints, make);

/**
 * Starts one full discovery in the caller's scope for a config subscription.
 * `initial` feeds the first snapshot: the settled result, else whichever of it
 * and a fresh bound scan ends first. `settled` delivers the full result later.
 */
export const startDiscovery = Effect.fn("DirectEndpoints.startDiscovery")(function* (
  service: Pick<DirectEndpoints["Service"], "resolve" | "resolveAvailable">,
) {
  const discovery = yield* Effect.forkScoped(
    service.resolve().pipe(Effect.catchCause(() => service.resolveAvailable())),
    { startImmediately: true },
  );
  return {
    initial: Effect.suspend(() => {
      const settled = discovery.pollUnsafe();
      if (settled?._tag === "Success") return Effect.succeed(settled.value);
      return Effect.race(Fiber.join(discovery), service.resolveAvailable());
    }),
    settled: Fiber.join(discovery),
  };
});
