import { EnvironmentId } from "@supaterm/contracts";
import { encodeBase64 } from "@supaterm/shared/relay/protocol";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { getRandomBytesAsync } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { whenProtectedDataAvailable } from "../../lib/protectedData";
import { appAtomRegistry } from "../../state/atom-registry";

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
  }),
  Schema.Struct({ phase: Schema.Literal("revoking"), ...Grant.fields, retiring }),
]);
export type Subscription = typeof Subscription.Type;
const Document = Schema.Struct({
  owner: Schema.String,
  subscriptions: Schema.Array(Schema.Struct({ id: EnvironmentId, value: Subscription })),
});
type Document = typeof Document.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Document));
const name = "supaterm.push.v1";
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const phases = Atom.make<ReadonlyMap<EnvironmentId, Subscription["phase"]> | null>(null).pipe(
  Atom.keepAlive,
);
export const pushPhase = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const all = get(phases);
    return all ? (all.get(id) ?? "off") : "loading";
  }),
);

function publish(doc: Document) {
  appAtomRegistry.set(phases, new Map(doc.subscriptions.map(({ id, value }) => [id, value.phase])));
}

let queue = Promise.resolve();
export interface SubscriptionStore {
  owner: string;
  entries: ReadonlyMap<EnvironmentId, Subscription>;
  save: (id: EnvironmentId, value: Subscription | null) => Promise<void>;
}
export function withSubscriptions(work: (store: SubscriptionStore) => Promise<void>) {
  const result = queue.then(async () => {
    await whenProtectedDataAvailable();
    const raw = await SecureStore.getItemAsync(name, options);
    const doc = raw
      ? decode(raw)
      : { owner: encodeBase64(await getRandomBytesAsync(32)), subscriptions: [] };
    if (!raw) await SecureStore.setItemAsync(name, JSON.stringify(doc), options);
    const entries = new Map(doc.subscriptions.map(({ id, value }) => [id, value]));
    publish(doc);
    await work({
      owner: doc.owner,
      entries,
      save: async (id, value) => {
        if (value) entries.set(id, value);
        else entries.delete(id);
        const next = {
          owner: doc.owner,
          subscriptions: Array.from(entries, ([id, value]) => ({ id, value })),
        };
        await SecureStore.setItemAsync(name, JSON.stringify(next), options);
        publish(next);
      },
    });
  });
  queue = result.catch(() => {});
  return result;
}
