import type { ScheduledTaskWebhookEndpoint } from "@supaterm/contracts/scheduledTask";
import { isLocalLoopbackHost } from "@supaterm/shared/hostClassification";
import { isRelayAddress } from "@supaterm/shared/relay/protocol";
import type { PreparedConnection } from "./connection/model.ts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export interface WebhookAddress {
  readonly address: string;
  readonly copyable: boolean;
  readonly note: string | null;
}

export function webhookAddress(
  endpoint: ScheduledTaskWebhookEndpoint,
  connection: Pick<PreparedConnection, "httpBaseUrl" | "connectionMethod"> | null,
  resolve: M = mSource,
): WebhookAddress {
  if (endpoint.url !== null) {
    return { address: endpoint.url, copyable: true, note: null };
  }
  if (
    connection === null ||
    connection.connectionMethod === "relay" ||
    connection.connectionMethod === "ssh" ||
    connection.connectionMethod === "direct-tunnel" ||
    isRelayAddress(connection.httpBaseUrl)
  ) {
    return {
      address: endpoint.path,
      copyable: false,
      note: resolve(msg("Use a reachable environment address for this path.")),
    };
  }
  const url = new URL(endpoint.path, connection.httpBaseUrl);
  return {
    address: url.href,
    copyable: true,
    note: isLocalLoopbackHost(url.hostname)
      ? resolve(msg("Only this computer can call this address."))
      : resolve(
          msg(
            "Works wherever this environment's address is reachable, for example over Tailscale or your own proxy.",
          ),
        ),
  };
}
