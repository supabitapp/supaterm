import { useMemo } from "react";

import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  resolveProviderInstanceInitials,
  shouldShowInstanceBadge,
} from "@supaterm/client-runtime/state/provider-instance-display";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProviderDriverKind } from "@supaterm/contracts/providerInstance";
import type { ServerConfig } from "@supaterm/contracts/server";

import {
  acpRegistryAgentIdFor,
  type ThreadListProvider,
} from "../../state/thread-list-environments";

function withInstanceBadges<Provider extends ThreadListProvider>(
  providers: ReadonlyArray<Provider>,
) {
  const entries = providers.map((provider) => ({
    ...provider,
    driverKind: provider.driver,
    displayName: resolveProviderInstanceDisplayName(provider),
    accentColor: normalizeProviderAccentColor(provider.accentColor),
  }));
  return entries.map((entry) => {
    const showBadge = shouldShowInstanceBadge(entry, entries);
    const initials = showBadge ? resolveProviderInstanceInitials(entry, entries) : undefined;
    return { ...entry, initials, showBadge };
  });
}

export type BadgedServerProvider = ReturnType<typeof resolveBadgedServerProviders>[number];

/** A server's providers with the name, accent and badge their account icon shows. */
export function resolveBadgedServerProviders(config: ServerConfig | null | undefined) {
  return withInstanceBadges(
    config?.providers.map((provider) => ({
      ...provider,
      acpRegistryAgentId: acpRegistryAgentIdFor(config, provider),
    })) ?? [],
  );
}

export interface ThreadRowProviderInstance {
  readonly driverKind: ProviderDriverKind;
  readonly displayName: string;
  readonly initials?: string | undefined;
  readonly accentColor?: string | undefined;
  readonly showBadge: boolean;
}

/** Scope by environment; default instance ids name different accounts on different servers. */
function resolveThreadProviderInstance(
  providers: ReadonlyArray<ThreadListProvider> | undefined,
  thread: EnvironmentThreadShell,
): ThreadRowProviderInstance | null {
  if (providers === undefined) return null;
  const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const entry = withInstanceBadges(providers).find(
    (provider) => provider.instanceId === instanceId,
  );
  if (!entry) return null;
  const { driverKind, displayName, initials, accentColor, showBadge } = entry;
  return { driverKind, displayName, initials, accentColor, showBadge };
}

/** Cache per provider-list generation so fresh resolver objects cannot invalidate every memoized row. */
function createThreadRowProviderInstanceResolver(
  providersByEnvironmentId: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>,
): (thread: EnvironmentThreadShell) => ThreadRowProviderInstance | null {
  const cache = new Map<string, ThreadRowProviderInstance | null>();
  return (thread) => {
    const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
    const cacheKey = `${thread.environmentId}|${instanceId ?? ""}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) return cached;
    const resolved = resolveThreadProviderInstance(
      providersByEnvironmentId.get(thread.environmentId),
      thread,
    );
    cache.set(cacheKey, resolved);
    return resolved;
  };
}

export function useThreadRowProviderInstanceResolver(
  providersByEnvironmentId: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>,
): (thread: EnvironmentThreadShell) => ThreadRowProviderInstance | null {
  return useMemo(
    () => createThreadRowProviderInstanceResolver(providersByEnvironmentId),
    [providersByEnvironmentId],
  );
}
