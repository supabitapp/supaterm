import {
  runAtomCommand,
  createEnvironmentRpcCommand,
} from "@supaterm/client-runtime/state/runtime";
import { WS_METHODS, type EnvironmentId, type MobilePushInput } from "@supaterm/contracts";
import native from "@supaterm/mobile-push";
import { pushGateways, pushKeys, pushPublicKey, pushTokenHash } from "@supaterm/shared/mobilePush";
import { decodeBase64, encodeBase64 } from "@supaterm/shared/relay/protocol";
import Constants from "expo-constants";
import { getRandomBytesAsync } from "expo-crypto";
import {
  withSubscriptions,
  type Grant,
  type SubscriptionStore,
  type Subscription,
} from "./subscriptions";
import { msg } from "gt-react-native";
import { PermissionsAndroid, Platform } from "react-native";
import { connectionAtomRuntime } from "../../connection/runtime";
import { m } from "../../i18n/messages";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { appAtomRegistry } from "../../state/atom-registry";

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

async function request(
  owner: string,
  path: "register" | "confirm" | "grant" | "revoke",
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
    if (!response.ok && !(response.status === 403 && path === "revoke")) {
      logDiagnostic("push.gateway", { code: response.status });
      throw new Error("Push enrollment failed");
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

async function register(owner: string, token: string) {
  if (!native) throw new Error("Push unavailable");
  const { promise, resolve } = Promise.withResolvers<string>();
  const listener = native.addListener("onChallenge", (data) => resolve(data.challenge));
  try {
    const response = await request(owner, "register", { platform: Platform.OS, token });
    const { installation } = await response.json();
    if (typeof installation !== "string" || !/^[a-f0-9]{64}$/.test(installation))
      throw new Error("Invalid registration");
    if (response.status === 202) {
      const challenge = await deadline(promise, 65000);
      await request(owner, "confirm", { installation, challenge });
    }
    return installation;
  } finally {
    listener.remove();
  }
}

type Enrolled = Exclude<Subscription, { phase: "revoking" }>;

async function retireGrant(owner: string, { installation, grant, keyId }: Grant) {
  await native?.forgetKey(keyId);
  await request(owner, "revoke", { installation, grant });
}

async function revoke(store: SubscriptionStore, id: EnvironmentId, record: Subscription) {
  const { installation, grant, keyId } = record;
  const retiring = record.phase === "active" ? [] : (record.retiring ?? []);
  if (record.phase !== "revoking")
    await store.save(id, { phase: "revoking", installation, grant, keyId, retiring });
  await retireGrant(store.owner, record);
  for (const stale of retiring) await retireGrant(store.owner, stale);
  await store.save(id, null);
}

let deviceToken: string | undefined;
const renewalInterval = 24 * 60 * 60 * 1000;

async function enroll(
  store: SubscriptionStore,
  id: EnvironmentId,
  previous?: Enrolled,
  refreshedToken?: string,
) {
  if (!native || !gateway) throw new Error("Push unavailable");
  if (Platform.OS === "android" && Platform.Version >= 33) {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (
      !(await PermissionsAndroid.check(permission)) &&
      (previous || (await PermissionsAndroid.request(permission)) !== "granted")
    ) {
      throw new Error("Notifications disabled");
    }
  }
  deviceToken = refreshedToken ?? deviceToken ?? (await deadline(native.token(), 20000));
  const tokenHash = pushTokenHash(deviceToken);
  const status = await configure(id, { action: "status" });
  if (previous && status.publicKey !== previous.publicKey) {
    await revoke(store, id, previous);
    throw new Error("Environment identity changed");
  }
  if (
    status.enabled &&
    previous?.phase === "active" &&
    previous.tokenHash === tokenHash &&
    Date.now() - previous.renewedAt < renewalInterval
  )
    return;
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
  const installation = active?.installation ?? (await register(store.owner, deviceToken));
  const renewedAt = active?.phase === "active" ? active.renewedAt : Date.now();
  const secret = previous ? decodeBase64(previous.secret) : await getRandomBytesAsync(32);
  const keys = pushKeys(secret, status.publicKey, installation);
  const keyId = encodeBase64(keys.keyId);
  const metadata = JSON.stringify({
    scheme: build?.push.scheme,
    environmentId: id,
    channel: m(msg("Thread notifications")),
    completed: m(msg("Run completed")),
    failed: m(msg("Run failed")),
    approval: m(msg("Approval needed")),
    user_input: m(msg("Question waiting")),
    test: m(msg("Notifications are working")),
  });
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
    await native.saveKey(keyId, encodeBase64(keys.key), metadata);
    await request(store.owner, "grant", { installation, grant: keys.grant });
    await configure(id, {
      action: "enable",
      gateway,
      installation,
      publicKey: pushPublicKey(secret),
    });
    for (const stale of retiring) await retireGrant(store.owner, stale);
    await store.save(id, { ...record, phase: "active", tokenHash, renewedAt });
  } catch (cause) {
    if (!previous) await revoke(store, id, enrolling);
    throw cause;
  }
}

export const enablePush = (id: EnvironmentId) =>
  withSubscriptions(async (store) => {
    const previous = store.entries.get(id);
    if (previous?.phase === "revoking") await revoke(store, id, previous);
    await enroll(store, id, previous?.phase === "revoking" ? undefined : previous);
  });
export const testPush = (id: EnvironmentId) => configure(id, { action: "test" });
export const refreshPush = (id: EnvironmentId, token?: string) =>
  withSubscriptions(async (store) => {
    const previous = store.entries.get(id);
    if (!previous || previous.phase === "revoking") return;
    await enroll(store, id, previous, token);
  });
export const disablePush = (id: EnvironmentId) =>
  withSubscriptions(async (store) => {
    const previous = store.entries.get(id);
    const disabled = configure(id, { action: "disable" }).catch(() =>
      logDiagnostic("push.revocation"),
    );
    try {
      if (previous) await revoke(store, id, previous);
    } finally {
      await disabled;
    }
  });
export const retireSubscriptions = (saved: () => ReadonlyMap<EnvironmentId, unknown> | null) =>
  withSubscriptions(async (store) => {
    for (const [id, record] of store.entries) {
      if (record.phase === "revoking" || saved()?.has(id) === false) {
        await revoke(store, id, record).catch(() => logDiagnostic("push.revocation"));
      }
    }
  });
