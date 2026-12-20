import type { ScheduledTaskWebhookEndpoint } from "@supaterm/contracts";
import { isLocalLoopbackHost } from "@supaterm/shared/hostClassification";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

export interface WebhookAddress {
  readonly address: string;
  readonly copyable: boolean;
  readonly note: string | null;
}

export function webhookAddress(
  endpoint: ScheduledTaskWebhookEndpoint,
  httpBaseUrl: string | null,
  resolve: M = mSource,
): WebhookAddress {
  if (endpoint.url !== null) {
    return { address: endpoint.url, copyable: true, note: null };
  }
  if (httpBaseUrl === null || new URL(httpBaseUrl).hostname.endsWith(".relay.supaterm.alt")) {
    return {
      address: endpoint.path,
      copyable: false,
      note: resolve(msg("Use a reachable environment address for this path.")),
    };
  }
  const url = new URL(endpoint.path, httpBaseUrl);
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
