import { EnvironmentId, isListedThreadLineage, type ThreadId } from "@supaterm/contracts";
import * as Option from "effect/Option";
import { encodeBase64 } from "@supaterm/shared/relay/protocol";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { getRandomBytesAsync } from "expo-crypto";
import { Platform } from "react-native";
import { whenProtectedDataAvailable } from "../../lib/protectedData";
import * as SecureStore from "../../persistence/secureStore";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentShell } from "../../state/shell";

const Grant = Schema.Struct({
  installation: Schema.String,
  keyId: Schema.String,
  grant: Schema.String,
});
export type Grant = typeof Grant.Type;
const retiring = Schema.optionalKey(Schema.Array(Grant));
const credentials = { ...Grant.fields, secret: Schema.String, publicKey: Schema.String };
const Subscription = Schema.Union([
  Schema.Struct({ phase: Schema.Literal("enrolling"), ...credentials, retiring }),
  Schema.Struct({
    phase: Schema.Literal("active"),
    ...credentials,
    tokenHash: Schema.String,
    renewedAt: Schema.Number,
    labels: Schema.optionalKey(Schema.String),
    alerts: Schema.optionalKey(Schema.Boolean),
    activityChannel: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ phase: Schema.Literal("revoking"), ...Grant.fields, retiring }),
]);
export type Subscription = typeof Subscription.Type;
export function revoking(record: Subscription) {
  const { installation, keyId, grant } = record;
  return {
    phase: "revoking",
    installation,
    keyId,
    grant,
    retiring: record.phase === "active" ? [] : (record.retiring ?? []),
  } as const;
}
const Preferences = Schema.Struct({
  enabled: Schema.Boolean,
  onlyWhenNeeded: Schema.Boolean,
  live: Schema.optionalKey(Schema.Boolean),
  alerts: Schema.optionalKey(Schema.Boolean),
});
export type PushPreferences = Required<typeof Preferences.Type>;
const Document = Schema.Struct({
  preferences: Schema.optionalKey(Preferences),
  owner: Schema.String,
  installations: Schema.optionalKey(Schema.Array(Schema.String)),
  subscriptions: Schema.Array(Schema.Struct({ id: EnvironmentId, value: Subscription })),
});
type Document = typeof Document.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Document));
const name = "supaterm.push.v1";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const pushPreferences = Atom.make<PushPreferences | null>(null).pipe(Atom.keepAlive);
export const activePushHosts = Atom.make<ReadonlyMap<EnvironmentId, string>>(new Map()).pipe(
  Atom.keepAlive,
);
export const lastSend = Atom.family((_id: EnvironmentId) => Atom.make(0));
export type LiveBinding = "idle" | "binding" | "bound" | "retrying";
export const liveBinding = Atom.family((_id: EnvironmentId) =>
  Atom.make<LiveBinding>("idle").pipe(Atom.keepAlive),
);

export function noteActivitySend(id: EnvironmentId, threadId: ThreadId) {
  if (
    Platform.OS !== "ios" ||
    !appAtomRegistry.get(pushPreferences)?.live ||
    !appAtomRegistry.get(activePushHosts).has(id)
  )
    return;
  const shell = appAtomRegistry.get(environmentShell.stateValueAtom(id));
  const thread =
    shell.status === "live" && Option.isSome(shell.snapshot)
      ? shell.snapshot.value.threads.find((candidate) => candidate.id === threadId)
      : undefined;
  if (thread && !isListedThreadLineage(thread.lineage)) return;
  appAtomRegistry.set(lastSend(id), Date.now());
}

const defaults: typeof Preferences.Type = { enabled: true, onlyWhenNeeded: false, alerts: false };
export const supportsLiveActivity = Platform.OS !== "android" || Platform.Version >= 26;

function resolvePreferences({ preferences = defaults }: Document): PushPreferences {
  const live = preferences.enabled && supportsLiveActivity && preferences.live !== false;
  const alerts = preferences.enabled && preferences.alerts !== false;
  return {
    onlyWhenNeeded: preferences.onlyWhenNeeded,
    enabled: alerts || live,
    alerts,
    live,
  };
}

function publish(doc: Document) {
  const prefs = resolvePreferences(doc);
  const current = appAtomRegistry.get(pushPreferences);
  if (
    current?.enabled !== prefs.enabled ||
    current.onlyWhenNeeded !== prefs.onlyWhenNeeded ||
    current.live !== prefs.live ||
    current.alerts !== prefs.alerts
  )
    appAtomRegistry.set(pushPreferences, prefs);
  appAtomRegistry.set(
    activePushHosts,
    new Map(
      doc.subscriptions
        .filter((entry) => entry.value.phase === "active")
        .map((entry) => [entry.id, entry.value.keyId] as const),
    ),
  );
}

let storage = Promise.resolve();
let generation = 0;
function transact<T>(operation: (doc: Document) => Promise<T>, onMissing?: () => T) {
  const result = storage.then(async () => {
    await whenProtectedDataAvailable();
    const raw = await SecureStore.getItemAsync(name, options);
    if (!raw && onMissing) return onMissing();
    const doc: Document = raw
      ? decode(raw)
      : { owner: encodeBase64(await getRandomBytesAsync(32)), subscriptions: [] };
    if (raw) publish(doc);
    else await persist(doc);
    return operation(doc);
  });
  storage = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function persist(doc: Document) {
  await SecureStore.setItemAsync(name, JSON.stringify(doc), options);
  publish(doc);
}

export type PreferenceChanges = Partial<
  Pick<PushPreferences, "alerts" | "live" | "onlyWhenNeeded">
>;

export function savePreferences(changes: PreferenceChanges) {
  return transact(async (doc) => {
    const merged = { ...resolvePreferences(doc), ...changes };
    const preferences = {
      ...merged,
      enabled: merged.alerts || (supportsLiveActivity && merged.live),
    };
    const subscriptions = preferences.enabled
      ? doc.subscriptions
      : doc.subscriptions.map(({ id, value }) => ({ id, value: revoking(value) }));
    const next = { ...doc, preferences, subscriptions };
    await persist(next);
    if (preferences.enabled !== resolvePreferences(doc).enabled) generation++;
    return { subscriptions, preferences: resolvePreferences(next) };
  });
}

export interface SubscriptionStore {
  readonly owner: string;
  readonly preferences: PushPreferences;
  readonly installations: readonly string[];
  rememberInstallation: (installation: string) => Promise<void>;
  finishRemoval: () => Promise<void>;
  readonly entries: ReadonlyMap<EnvironmentId, Subscription>;
  ensureCurrent: () => void;
  save: (id: EnvironmentId, value: Subscription | null) => Promise<void>;
}

let reconciliation: Promise<unknown> = Promise.resolve();
export function withSubscriptions<T>(work: (store: SubscriptionStore) => Promise<T>): Promise<T>;
export function withSubscriptions(
  work: (store: SubscriptionStore) => Promise<void>,
  options: { existingOnly: true },
): Promise<void>;
export function withSubscriptions<T>(
  work: (store: SubscriptionStore) => Promise<T>,
  options?: { existingOnly: true },
) {
  const result = reconciliation.then(async () => {
    const snapshot = await transact<{ doc: Document; revision: number } | undefined>(
      async (doc) => ({ doc, revision: generation }),
      options?.existingOnly ? () => undefined : undefined,
    );
    if (!snapshot) return;
    const { doc, revision } = snapshot;
    const entries = new Map(doc.subscriptions.map(({ id, value }) => [id, value]));
    const ensureCurrent = () => {
      if (generation !== revision) throw new Error("Notification preferences changed");
    };
    return work({
      owner: doc.owner,
      installations: doc.installations ?? [],
      rememberInstallation: (installation) =>
        transact(async (current) => {
          if (!current.installations?.includes(installation))
            await persist({
              ...current,
              installations: [...(current.installations ?? []), installation],
            });
          ensureCurrent();
        }),
      finishRemoval: () =>
        transact(async (current) => {
          ensureCurrent();
          if (current.subscriptions.length || current.installations?.length)
            await persist({ ...current, subscriptions: [], installations: [] });
        }),
      preferences: resolvePreferences(doc),
      entries,
      ensureCurrent,
      save: (id, value) =>
        transact(async (current) => {
          ensureCurrent();
          if (value) entries.set(id, value);
          else entries.delete(id);
          await persist({
            ...current,
            subscriptions: Array.from(entries, ([id, value]) => ({ id, value })),
          });
        }),
    });
  });
  reconciliation = result.catch(() => {});
  return result;
}
