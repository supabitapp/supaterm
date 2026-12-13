import {
  runAtomCommand,
  createEnvironmentRpcCommand,
} from "@supaterm/client-runtime/state/runtime";
import { WS_METHODS, type EnvironmentId, type MobilePushInput } from "@supaterm/contracts";
import native from "@supaterm/mobile-push";
import { pushGateways, pushKeys, pushPublicKey } from "@supaterm/shared/mobilePush";
import { decodeBase64, encodeBase64 } from "@supaterm/shared/relay/protocol";
import { applicationId } from "expo-application";
import { getRandomBytesAsync } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { msg } from "gt-react-native";
import { PermissionsAndroid, Platform } from "react-native";
import { connectionAtomRuntime } from "../../connection/runtime";
import { m } from "../../i18n/messages";
import { whenProtectedDataAvailable } from "../../lib/protectedData";
import { appAtomRegistry } from "../../state/atom-registry";

export const gateway =
  applicationId === "com.supaterm.mobile"
    ? "production"
    : applicationId === "com.supaterm.mobile.preview"
      ? "preview"
      : null;
export const pushCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:notifications",
  tag: WS_METHODS.serverMobilePush,
});

const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const ownerName = "supaterm.push.owner.v1";
const recordName = (id: EnvironmentId) =>
  "supaterm.push.v1." + encodeBase64(new TextEncoder().encode(id));
type Subscription = {
  installation: string;
  secret: string;
  publicKey: string;
  keyId: string;
  grant: string;
  revoking?: boolean;
};

async function read(id: EnvironmentId): Promise<Subscription | null> {
  await whenProtectedDataAvailable();
  const data = await SecureStore.getItemAsync(recordName(id), options);
  return data ? JSON.parse(data) : null;
}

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

async function request(path: "register" | "confirm" | "grant" | "revoke" | "remove", body: object) {
  if (!gateway) throw new Error("Unsupported app");
  let owner = await SecureStore.getItemAsync(ownerName, options);
  if (!owner) {
    owner = encodeBase64(await getRandomBytesAsync(32));
    await SecureStore.setItemAsync(ownerName, owner, options);
  }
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

let renewed: { token: string; installation: string; at: number } | undefined;
async function register(token: string) {
  if (!native) throw new Error("Push unavailable");
  if (renewed?.token === token && Date.now() - renewed.at < 86400000) return renewed.installation;
  const { promise, resolve } = Promise.withResolvers<string>();
  const listener = native.addListener("onChallenge", (data) => resolve(data.challenge));
  try {
    const response = await request("register", { platform: Platform.OS, token });
    const { installation } = await response.json();
    if (typeof installation !== "string" || !/^[a-f0-9]{64}$/.test(installation))
      throw new Error("Invalid registration");
    if (response.status === 202) {
      const challenge = await deadline(promise, 65000);
      await request("confirm", { installation, challenge });
    }
    renewed = { token, installation, at: Date.now() };
    return installation;
  } finally {
    listener.remove();
  }
}

async function enroll(id: EnvironmentId, previous: Subscription | null, refreshedToken?: string) {
  if (!native || !gateway) throw new Error("Push unavailable");
  const status = await configure(id, { action: "status" });
  if (previous && status.publicKey !== previous.publicKey)
    throw new Error("Environment identity changed");
  if (Platform.OS === "android" && Platform.Version >= 33) {
    const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (
      !(await PermissionsAndroid.check(permission)) &&
      (previous || (await PermissionsAndroid.request(permission)) !== "granted")
    ) {
      throw new Error("Notifications disabled");
    }
  }
  const token = refreshedToken ?? (await deadline(native.token(), 20000));
  const installation = await register(token);
  const secret = previous ? decodeBase64(previous.secret) : await getRandomBytesAsync(32);
  const keys = pushKeys(secret, status.publicKey, installation);
  const keyId = encodeBase64(keys.keyId);
  const metadata = JSON.stringify({
    environmentId: id,
    channel: m(msg("Thread notifications")),
    completed: m(msg("Run completed")),
    failed: m(msg("Run failed")),
    approval: m(msg("Approval needed")),
    user_input: m(msg("Question waiting")),
    test: m(msg("Notifications are working")),
  });
  await native.saveKey(keyId, encodeBase64(keys.key), metadata);
  const record: Subscription = {
    installation,
    secret: encodeBase64(secret),
    publicKey: status.publicKey,
    keyId,
    grant: keys.grant,
  };
  try {
    await request("grant", { installation, grant: keys.grant });
    await configure(id, {
      action: "enable",
      gateway,
      installation,
      publicKey: pushPublicKey(secret),
    });
    await SecureStore.setItemAsync(recordName(id), JSON.stringify(record), options);
  } catch (cause) {
    if (previous?.keyId !== keyId) {
      await native.forgetKey(keyId);
      await request("revoke", { installation, grant: keys.grant }).catch(() => {});
    }
    throw cause;
  }
  if (previous && previous.installation !== installation) {
    await native.forgetKey(previous.keyId);
    await request("remove", { installation: previous.installation });
  }
}

async function revoke(id: EnvironmentId, previous: Subscription) {
  const { installation, grant, keyId } = previous;
  await SecureStore.setItemAsync(
    recordName(id),
    JSON.stringify({ ...previous, revoking: true }),
    options,
  );
  await native?.forgetKey(keyId);
  await request("revoke", { installation, grant });
  await SecureStore.deleteItemAsync(recordName(id), options);
  await configure(id, { action: "disable" }).catch(() => {});
}

let pending = Promise.resolve();
function serialized(work: () => Promise<void>) {
  const result = pending.then(work);
  pending = result.catch(() => {});
  return result;
}

export const pushEnabled = async (id: EnvironmentId) => Boolean(await read(id));
export const enablePush = (id: EnvironmentId) => serialized(() => enroll(id, null));
export const testPush = (id: EnvironmentId) => configure(id, { action: "test" });
export const refreshPush = (id: EnvironmentId, token?: string) =>
  serialized(async () => {
    const previous = await read(id);
    if (!previous) return;
    if (previous.revoking) return revoke(id, previous);
    await enroll(id, previous, token);
  });
export const disablePush = (id: EnvironmentId) =>
  serialized(async () => {
    const previous = await read(id);
    if (previous) await revoke(id, previous);
  });
