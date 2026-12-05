import type { ConnectionRouteKind } from "@supaterm/client-runtime/connection";
import type { useGT } from "gt-react";

export function routeKindLabel(kind: ConnectionRouteKind, gt: ReturnType<typeof useGT>): string {
  switch (kind) {
    case "relay":
      return gt`Encrypted Relay`;
    case "loopback":
      return gt`This device`;
    case "lan":
      return "LAN";
    case "tailnet":
      return "Tailscale";
    case "vpn":
      return "VPN";
    case "ssh":
      return "SSH";
    case "public":
      return gt({ context: "kind of network route: a public internet address" })`Public`;
  }
}
