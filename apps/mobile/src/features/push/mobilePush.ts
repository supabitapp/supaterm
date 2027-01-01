import {
  runAtomCommand,
  createEnvironmentRpcCommand,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { WS_METHODS, type MobilePushInput } from "@supaterm/contracts/rpc";
import native from "@supaterm/mobile-push";
import {
  clearingPushRevision,
  completionPushRevision,
  pushClientRevision,
  pushGateways,
  pushKeys,
  pushPublicKey,
  pushTokenHash,
} from "@supaterm/shared/mobilePush";
import { decodeBase64, encodeBase64 } from "@supaterm/shared/relay/protocol";
import * as Schema from "effect/Schema";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { getRandomBytesAsync } from "expo-crypto";
import {
  pushPreferences,
  withExistingSubscriptions,
  withPushStorage,
  withSubscriptions,
  revoking,
  savePreferences,
  type PreferenceChanges,
  type Grant,
  type SubscriptionStore,
  type Subscription,
} from "./subscriptions";
import { liveActivityEnvironmentAtom, liveActivityShows } from "./liveActivityEnvironment";
import { getMessages, msg, part, plural, type M } from "gt-react-native";
import { Platform } from "react-native";
import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { activeAgents, agentsReady, needAttention, statusLabel } from "../../lib/agentCountCopy";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { appAtomRegistry } from "../../state/atom-registry";

// Over-the-air updates can run on older native notification handlers.
const clientRevision = native?.supportsCompletionSummaries
  ? completionPushRevision
  : native?.dismissAlerts
    ? clearingPushRevision
    : pushClientRevision;

const build = Constants.expoConfig?.extra;
const variant = build?.appVariant;
export const gateway =
  native &&
  (Platform.OS === "android" ? native.isConfigured() : build?.push?.ios) &&
  (variant === "production" || variant === "preview")
    ? (variant as keyof typeof pushGateways)
    : null;
export const pushCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:notifications",
  tag: WS_METHODS.serverMobilePush,
});

async function configure(environmentId: EnvironmentId, input: MobilePushInput) {
  const result = await runAtomCommand(
    appAtomRegistry,
    pushCommand,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag !== "Success") throw new Error("Push configuration failed");
  return result.value;
}

export class GatewayRefused extends Schema.TaggedError<GatewayRefused>()("GatewayRefused", {
  status: Schema.Number,
}) {}

async function request(
  owner: string,
  path: "register" | "confirm" | "grant" | "revoke" | "remove" | "activity" | "activity-group",
  body: object,
) {
  if (!gateway) throw new Error("Unsupported app");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(pushGateways[gateway] + "/v1/" + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + owner, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok && !(response.status === 403 && (path === "revoke" || path === "remove"))) {
      logDiagnostic("push.gateway", { code: response.status });
      throw new GatewayRefused({ status: response.status });
    }
    return response;
  } finally {
    clearTimeout(timeout);
  }
}

function deadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Push registration timed out")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

let cancelChallenge: (() => void) | undefined;
async function register(store: SubscriptionStore, token: string) {
  if (!native) throw new Error("Push unavailable");
  const { owner } = store;
  const { promise, resolve } = Promise.withResolvers<string>();
  const listener = native.addListener("onChallenge", (data) => resolve(data.challenge));
  try {
    const response = await request(owner, "register", { platform: Platform.OS, token });
    const { installation } = await response.json();
    if (typeof installation !== "string" || !/^[a-f0-9]{64}$/.test(installation))
      throw new Error("Invalid registration");
    if (response.status === 202) {
      store.ensureCurrent();
      const interruption = Promise.withResolvers<never>();
      cancelChallenge = () => interruption.reject(new Error("Enrollment cancelled"));
      const challenge = await deadline(Promise.race([promise, interruption.promise]), 65000);
      await request(owner, "confirm", { installation, challenge });
    }
    await store.rememberInstallation(installation);
    return installation;
  } finally {
    cancelChallenge = undefined;
    listener.remove();
  }
}

type Enrolled = Exclude<Subscription, { phase: "revoking" }>;
type Active = Extract<Subscription, { phase: "active" }>;

const restoredIosKeys = new Set<string>();

async function savePushKey(
  module: NonNullable<typeof native>,
  id: string,
  key: Uint8Array,
  metadata: string,
) {
  await module.saveKey(id, encodeBase64(key), metadata);
  if (Platform.OS === "ios") restoredIosKeys.add(id);
}

async function deletePushKey(id: string) {
  await native?.forgetKey(id);
  restoredIosKeys.delete(id);
}

function forgetPushKey(id: string) {
  return withPushStorage(() => deletePushKey(id));
}

async function grantAlerts(
  owner: string,
  { installation, grant }: Pick<Grant, "installation" | "grant">,
  alerts: boolean,
) {
  const response = await request(owner, "grant", { installation, grant, alerts });
  const acknowledged = await response.json().then(
    (body: unknown) =>
      typeof body === "object" && body !== null && "alerts" in body && body.alerts === alerts,
    () => false,
  );
  return acknowledged ? { alerts } : {};
}

async function retireGrant(owner: string, { installation, grant, keyId }: Grant) {
  await Promise.all([forgetPushKey(keyId), request(owner, "revoke", { installation, grant })]);
}

async function revoke(store: SubscriptionStore, id: EnvironmentId, record: Subscription) {
  const pending = revoking(record);
  if (record.phase !== "revoking") await store.save(id, pending);
  await Promise.all([pending, ...pending.retiring].map((entry) => retireGrant(store.owner, entry)));
  await store.save(id, null);
}

let deviceToken: string | undefined;
let waitingForToken = false;

export function listenForTokenRotation(refresh: () => void) {
  return Notifications.addPushTokenListener(({ data }) => {
    if (typeof data !== "string" || !data || data === deviceToken) return;
    const needsRefresh = !waitingForToken || deviceToken !== undefined;
    deviceToken = data;
    if (needsRefresh) refresh();
  });
}

async function currentToken() {
  if (deviceToken) return deviceToken;
  waitingForToken = true;
  try {
    const { data } = await deadline(Notifications.getDevicePushTokenAsync(), 20000);
    if (typeof data !== "string" || !data) throw new Error("Missing device push token");
    deviceToken ??= data;
    return deviceToken;
  } finally {
    waitingForToken = false;
  }
}

const maxTranslatedCount = 25;
const renewalInterval = 24 * 60 * 60 * 1000;

function pushMetadata(id: EnvironmentId, m: M) {
  const updates = (count: number) =>
    m(
      msg`${plural({ count }, { one: part`${{ count }} thread update`, other: part`${{ count }} thread updates` })}`,
    );
  const counts: Record<string, string> = {};
  for (let count = 1; count <= maxTranslatedCount; count++) {
    counts["active" + count] = m(activeAgents(count));
    counts["ready" + count] = m(agentsReady(count));
    counts["attention" + count] = m(needAttention(count));
    counts["batch" + count] = updates(count);
  }
  return JSON.stringify({
    scheme: build?.push.scheme,
    environmentId: id,
    channel: m(msg("Thread notifications")),
    live: m(msg("Live activity")),
    ...counts,
    short_approval: statusLabel("approval", m),
    short_user_input: statusLabel("user_input", m),
    short_completed: statusLabel("completed", m),
    short_failed: statusLabel("failed", m),
    short_starting: statusLabel("starting", m),
    short_stale: m(msg("Out of date")),
    as_of: m(msg("As of")),
    starting: m(msg("Connecting")),
    stale: m(msg("Agent status out of date")),
    batch: m(msg("Thread updates")),
    working: m(msg("Working")),
    review: m(msg("Review")),
    answer: m(msg("Reply")),
    open: m(msg("Open thread")),
    dismiss: m(msg("Dismiss")),
    waiting: m(msg("Needs attention")),
    completed: m(msg("Run completed")),
    failed: m(msg("Run failed")),
    approval: m(msg("Approval needed")),
    user_input: m(msg("Question waiting")),
    test: m(msg("Notifications are working")),
    update: m(msg("You have an update")),
  });
}

function subscriptionKey(record: Enrolled, { installation, keyId }: Grant = record) {
  try {
    const keys = pushKeys(decodeBase64(record.secret), record.publicKey, installation);
    if (encodeBase64(keys.keyId) === keyId) return keys.key;
  } catch {
    logDiagnostic("push.enrollment");
  }
}

export async function recoverPushKeys() {
  const module = native;
  if (Platform.OS !== "ios" || !module || !gateway) return;
  const m = await getMessages();
  await withExistingSubscriptions(async (entries) => {
    for (const { id, value } of entries) {
      const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
      if (!catalog.isReady) return;
      if (
        value.phase === "revoking" ||
        restoredIosKeys.has(value.keyId) ||
        !catalog.entries.get(id)?.enabled
      )
        continue;
      const key = subscriptionKey(value);
      if (!key) continue;
      try {
        await savePushKey(module, value.keyId, key, pushMetadata(id, m));
        const latest = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
        if (latest.isReady && !latest.entries.get(id)?.enabled) await deletePushKey(value.keyId);
      } catch {
        logDiagnostic("push.enrollment");
      }
    }
  });
}

export async function recoverPushTap(payload: Record<string, unknown>, keyId: string) {
  const module = native;
  if (Platform.OS !== "ios" || !module || !gateway) return null;
  if (!appAtomRegistry.get(environmentCatalog.catalogValueAtom).isReady) return;
  return withExistingSubscriptions(async (entries) => {
    const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
    if (!catalog.isReady) return;
    for (const { id, value } of entries) {
      if (value.phase === "revoking" || !catalog.entries.get(id)?.enabled) continue;
      const grant =
        value.keyId === keyId
          ? value
          : value.phase === "enrolling"
            ? value.retiring?.find((entry) => entry.keyId === keyId)
            : undefined;
      const key = grant && subscriptionKey(value, grant);
      if (!key) continue;
      const tap = await module.alertRoute(payload, { key: encodeBase64(key), environmentId: id });
      const latest = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
      if (!latest.isReady) return;
      if (!latest.entries.get(id)?.enabled) return null;
      return tap;
    }
    return null;
  });
}

async function enroll(store: SubscriptionStore, id: EnvironmentId, previous?: Enrolled) {
  const module = native;
  if (!module || !gateway) throw new Error("Push unavailable");
  const { alerts } = store.preferences;
  const allowed =
    alerts || Platform.OS === "android"
      ? await notificationsAllowed()
      : await module.activitiesAllowed();
  if (!allowed) return;
  const token = await currentToken();
  const tokenHash = pushTokenHash(token);
  const status = await configure(id, { action: "status" });
  if (status.readAlerts?.length)
    void native?.dismissAlerts?.(id, status.readAlerts).catch(() => logDiagnostic("push.clear"));
  const metadata = pushMetadata(id, await getMessages());
  store.ensureCurrent();
  const saveKey = (keyId: string, key: Uint8Array) =>
    withPushStorage(() => {
      store.ensureCurrent();
      return savePushKey(module, keyId, key, metadata);
    });
  const labels = pushTokenHash(metadata);
  if (store.preferences.onlyWhenNeeded && status.onlyWhenNeeded === undefined) {
    if (previous) await revoke(store, id, previous);
    throw new Error("Host does not support attention filtering");
  }
  if (previous && status.publicKey !== previous.publicKey) {
    await revoke(store, id, previous);
    throw new Error("Environment identity changed");
  }
  if (
    status.enabled &&
    previous?.phase === "active" &&
    previous.tokenHash === tokenHash &&
    Date.now() - previous.renewedAt < renewalInterval
  ) {
    const secret = decodeBase64(previous.secret);
    let record = previous;
    if (previous.labels !== labels) {
      const key = subscriptionKey(previous);
      if (!key) throw new Error("Invalid push key");
      await saveKey(previous.keyId, key);
      record = { ...record, labels };
    }
    if (previous.alerts !== alerts) {
      store.ensureCurrent();
      record = { ...record, ...(await grantAlerts(store.owner, previous, alerts)) };
    }
    if (
      (status.onlyWhenNeeded ?? false) !== store.preferences.onlyWhenNeeded ||
      (status.alerts !== undefined && status.alerts !== alerts) ||
      status.clientRevision !== clientRevision
    ) {
      await configure(id, {
        action: "enable",
        gateway,
        installation: previous.installation,
        publicKey: pushPublicKey(secret),
        onlyWhenNeeded: store.preferences.onlyWhenNeeded,
        alerts,
        clientRevision,
      });
    }
    if (record !== previous) await store.save(id, record);
    return;
  }
  const repair =
    previous &&
    !status.enabled &&
    (previous.phase === "enrolling" || previous.tokenHash === tokenHash);
  const active = repair
    ? undefined
    : Array.from(store.entries.values()).find(
        (entry) =>
          entry.phase === "active" &&
          entry.tokenHash === tokenHash &&
          Date.now() - entry.renewedAt < renewalInterval,
      );
  const installation = active?.installation ?? (await register(store, token));
  const renewedAt = active?.phase === "active" ? active.renewedAt : Date.now();
  const secret = previous ? decodeBase64(previous.secret) : await getRandomBytesAsync(32);
  const keys = pushKeys(secret, status.publicKey, installation);
  const keyId = encodeBase64(keys.keyId);
  const record = {
    installation,
    secret: encodeBase64(secret),
    publicKey: status.publicKey,
    keyId,
    grant: keys.grant,
  };
  const retiring = (previous?.phase === "enrolling" ? (previous.retiring ?? []) : []).filter(
    (stale) => stale.keyId !== keyId,
  );
  if (previous && previous.keyId !== keyId) {
    retiring.push({
      installation: previous.installation,
      keyId: previous.keyId,
      grant: previous.grant,
    });
  }
  const enrolling = { phase: "enrolling", ...record, retiring } as const;
  await store.save(id, enrolling);
  try {
    await saveKey(keyId, keys.key);
    store.ensureCurrent();
    const muted = await grantAlerts(store.owner, { installation, grant: keys.grant }, alerts);
    store.ensureCurrent();
    await configure(id, {
      action: "enable",
      onlyWhenNeeded: store.preferences.onlyWhenNeeded,
      alerts,
      gateway,
      installation,
      publicKey: pushPublicKey(secret),
      clientRevision,
    });
    for (const stale of retiring) await retireGrant(store.owner, stale);
    await store.save(id, {
      ...record,
      phase: "active",
      tokenHash,
      labels,
      ...muted,
      renewedAt,
      ...(previous?.phase === "active" && previous.keyId === keyId && previous.activityChannel
        ? { activityChannel: previous.activityChannel }
        : {}),
    });
  } catch (cause) {
    store.ensureCurrent();
    if (!previous) await revoke(store, id, enrolling);
    throw cause;
  }
}

export const testPush = (id: EnvironmentId) => configure(id, { action: "test" });

/** The host can carry this phone's Live Activity or ongoing notification. */
export const supportsLiveUpdates = (
  config: { mobilePushActivity?: boolean; mobilePushActivityFormat?: string } | null | undefined,
) =>
  config?.mobilePushActivity === true &&
  (Platform.OS !== "ios" || config.mobilePushActivityFormat === "grouped-v2");
export const refreshPush = (id: EnvironmentId) =>
  withSubscriptions(async (store) => {
    if (!store.preferences.enabled) return;
    const previous = store.entries.get(id);
    if (previous?.phase === "revoking") await revoke(store, id, previous);
    await enroll(store, id, previous?.phase === "revoking" ? undefined : previous);
  });

export const repairPush = (id: EnvironmentId) =>
  withSubscriptions(async (store) => {
    const lost = store.entries.get(id);
    if (lost?.phase !== "active") return;
    for (const [other, record] of store.entries)
      if (record.phase === "active" && record.installation === lost.installation)
        await store.save(other, { ...record, renewedAt: 0 });
  }).then(() => refreshPush(id));

export async function notificationsAllowed(mode: "check" | "request" = "check") {
  if (!gateway) return false;
  const { granted, ios } =
    mode === "request"
      ? await Notifications.requestPermissionsAsync()
      : await Notifications.getPermissionsAsync();
  return (
    granted ||
    ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
    ios?.status === Notifications.IosAuthorizationStatus.EPHEMERAL
  );
}

export async function setPushPreferences(changes: PreferenceChanges) {
  const { subscriptions, preferences } = await savePreferences(changes);
  if (preferences.enabled) {
    if (changes.live === false) {
      const local = subscriptions.map(({ value }) => native?.setActivity(value.keyId, null));
      void retireSubscriptions(() => null).catch(() => logDiagnostic("push.activity"));
      await Promise.all(local);
    }
    if (changes.alerts !== undefined) {
      const alerts = changes.alerts;
      if (!alerts) await Promise.all(subscriptions.map(({ id }) => native?.clearAlerts(id)));
      await withSubscriptions(async (store) => {
        for (const [id, record] of store.entries) {
          if (record.phase !== "active" || record.alerts === alerts) continue;
          const { alerts: _previous, ...rest } = record;
          await store.save(id, { ...rest, ...(await grantAlerts(store.owner, record, alerts)) });
        }
      });
    }
    return;
  }
  deviceToken = undefined;
  cancelChallenge?.();
  const forget = subscriptions.flatMap(({ id, value }) => {
    void configure(id, { action: "disable" }).catch(() => logDiagnostic("push.revocation"));
    void native?.clearAlerts(id);
    return [value, ...revoking(value).retiring].map((entry) => forgetPushKey(entry.keyId));
  });
  void retireSubscriptions(() => null).catch(() => logDiagnostic("push.revocation"));
  await Promise.all(forget);
}

const onCard = (id: EnvironmentId) =>
  liveActivityShows(appAtomRegistry.get(liveActivityEnvironmentAtom), id);

export const retireSubscriptions = (saved: () => ReadonlyMap<EnvironmentId, unknown> | null) =>
  withSubscriptions(async (store) => {
    if (!store.preferences.enabled) {
      const grants = Array.from(store.entries.values()).flatMap((record) => [
        record,
        ...revoking(record).retiring,
      ]);
      const installations = new Set([
        ...store.installations,
        ...grants.map((entry) => entry.installation),
      ]);
      const results = await Promise.allSettled([
        ...Array.from(installations, (installation) =>
          request(store.owner, "remove", { installation }),
        ),
        ...grants.map((entry) => forgetPushKey(entry.keyId)),
      ]);
      if (results.some((result) => result.status === "rejected"))
        throw new Error("Push revocation pending");
      await store.finishRemoval();
      return;
    }
    for (const [id, record] of store.entries) {
      if (record.phase === "revoking" || saved()?.has(id) === false) {
        if (saved()?.has(id) === false) void native?.clearAlerts(id);
        await revoke(store, id, record).catch(() => logDiagnostic("push.revocation"));
      } else if (
        record.phase === "active" &&
        record.activityChannel &&
        (!store.preferences.live || onCard(id) === false)
      ) {
        await clearActivity(store, id, record).catch(() => logDiagnostic("push.activity"));
      }
    }
  });

async function clearActivity(store: SubscriptionStore, id: EnvironmentId, record: Active) {
  const { activityChannel: _activityChannel, ...rest } = record;
  await native?.setActivity(record.keyId, null);
  await request(store.owner, "activity", {
    installation: record.installation,
    grant: record.grant,
    channel: null,
  });
  await store.save(id, rest);
  void configure(id, {
    action: "activity",
    publicKey: pushPublicKey(decodeBase64(record.secret)),
    channel: null,
  }).catch(() => logDiagnostic("push.activity"));
}

export type ActivityIntent = "arm" | "follow";

export const refreshActivity = (
  id: EnvironmentId,
  intent: ActivityIntent,
  current: () => boolean,
) =>
  withSubscriptions(async (store) => {
    const record = store.entries.get(id);
    if (
      !native ||
      !current() ||
      record?.phase !== "active" ||
      !store.preferences.enabled ||
      !store.preferences.live
    )
      return;
    const live = () => appAtomRegistry.get(pushPreferences)?.live && onCard(id) !== false;
    const ensureLive = () => {
      store.ensureCurrent();
      if (!live()) throw new Error("Live activity disabled");
    };
    const nextChannel =
      record.activityChannel && Platform.OS === "android"
        ? record.activityChannel
        : encodeBase64(await getRandomBytesAsync(32));
    ensureLive();
    if (!current()) return;
    let newCard = false;
    try {
      const activity =
        Platform.OS === "ios"
          ? await native.startActivity(record.keyId, nextChannel)
          : { channel: nextChannel, token: null };
      ensureLive();
      if (!activity) return;
      if (Platform.OS === "ios" && !activity.token) return "no-token" as const;
      const { channel, token } = activity;
      if (record.activityChannel !== channel) {
        newCard = Platform.OS === "ios";
        if (Platform.OS === "android") {
          const keys = pushKeys(decodeBase64(record.secret), record.publicKey, record.installation);
          await native.saveKey(
            record.keyId,
            encodeBase64(keys.key),
            pushMetadata(id, await getMessages()),
          );
          ensureLive();
        }
        await store.save(id, { ...record, activityChannel: channel });
      }
      if (Platform.OS === "android") await native.setActivity(record.keyId, channel);
      ensureLive();
      await request(store.owner, Platform.OS === "ios" ? "activity-group" : "activity", {
        installation: record.installation,
        grant: record.grant,
        channel,
        ...(token ? { token } : {}),
        ...(Platform.OS === "ios" && intent === "arm" ? { arm: true } : {}),
      });
      ensureLive();
      await configure(id, {
        action: "activity",
        publicKey: pushPublicKey(decodeBase64(record.secret)),
        channel,
        ...(Platform.OS === "ios" ? { activityFormat: "grouped-v2" as const } : {}),
      });
      if (Platform.OS === "ios") await native.activityBound?.(channel);
      return "bound" as const;
    } catch (cause) {
      if ((current() && newCard) || !live()) await native.setActivity(record.keyId, null);
      throw cause;
    }
  });
