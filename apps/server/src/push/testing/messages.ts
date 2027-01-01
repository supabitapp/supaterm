// oxlint-disable-next-line effecttsgo/node-builtin-import -- Builds the sample key id.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A maintenance command writes the committed samples.
import * as NodeFS from "node:fs";
import type { pushKeys } from "@supaterm/shared/mobilePush";
import {
  type Alert,
  type AlertItem,
  type LiveSnapshot,
  sealActivity,
  sealAlert,
  sealCompletion,
} from "../delivery.ts";

const file = new URL("./messages.json", import.meta.url);
const now = Date.UTC(2100, 0, 1);
const expiresAt = now / 1000 + 180;

export const channel = "b".repeat(43);
const key = new Uint8Array(32).fill(1);
/** Phones and hosts derive this in shared code. A constant shows that it protects nothing. */
export const keys: ReturnType<typeof pushKeys> = {
  key,
  keyId: NodeCrypto.createHash("sha256").update(key).digest().subarray(0, 16),
  sender: "",
  grant: "",
};

const item = (kind: AlertItem["kind"], threadId: string, thread: string): AlertItem => ({
  kind,
  occurredAt: now,
  threadId,
  thread,
  project: "Supaterm",
  model: "model",
  run: "run-" + threadId,
});
const batch = (...items: AlertItem[]): Alert => ({ kind: "batch", items });
const row = (threadId: string, thread: string, status: "approval" | "starting" | "completed") => ({
  threadId,
  thread,
  project: "Supaterm",
  status,
  at: now - 30_000,
});
const snapshot: LiveSnapshot = {
  ...row("deploy", "Deploy 🚀", "approval"),
  kind: "update",
  working: 1,
  waiting: 1,
  completed: 1,
  failed: 0,
  model: "model",
  run: "run-deploy",
  others: [row("build", "Build", "starting"), row("docs", "Docs", "completed")],
};

type Opens = "alert" | "completion" | "clear" | "iosCard" | "androidCard";
interface Message {
  readonly name: string;
  /** First client revision whose phones must read it. */
  readonly since: number;
  readonly opens: Opens;
  readonly seal: () => { eventId: string; ciphertext: string };
}

const card = (since: number): Message[] => [
  {
    name: `iPhone card, revision ${since}`,
    since,
    opens: "iosCard",
    seal: () => sealActivity(keys, snapshot, channel, now, "grouped-v2", since),
  },
  {
    name: `Android card, revision ${since}`,
    since,
    opens: "androidCard",
    seal: () => sealActivity(keys, snapshot, channel, now, undefined, since),
  },
];

/** Every format a host sends. Released phones read these, so add to the list and never edit it. */
export const messages: ReadonlyArray<Message> = [
  ...(["completed", "failed", "approval", "user_input"] as const).map((kind): Message => ({
    name: kind,
    since: 1,
    opens: "alert",
    seal: () => sealAlert(keys, item(kind, "deploy", "Deploy 🚀"), expiresAt),
  })),
  {
    name: "test",
    since: 1,
    opens: "alert",
    seal: () => sealAlert(keys, { kind: "test" }, expiresAt),
  },
  ...card(1),
  {
    name: "batch",
    since: 2,
    opens: "alert",
    seal: () =>
      sealAlert(
        keys,
        batch(item("approval", "deploy", "Deploy 🚀"), item("completed", "build", "Build")),
        expiresAt,
      ),
  },
  ...card(2),
  {
    name: "clear",
    since: 4,
    opens: "clear",
    seal: () => sealAlert(keys, { kind: "clear", events: ["a".repeat(43)] }, expiresAt),
  },
  {
    name: "compact completion",
    since: 5,
    opens: "completion",
    seal: () => sealCompletion(keys, item("completed", "deploy", "Deploy 🚀"), expiresAt)!,
  },
  {
    name: "compact batch",
    since: 5,
    opens: "completion",
    seal: () =>
      sealCompletion(
        keys,
        batch(item("completed", "deploy", "Deploy 🚀"), item("completed", "build", "Build")),
        expiresAt,
      )!,
  },
];

export interface Sample {
  readonly name: string;
  readonly since: number;
  readonly opens: Opens;
  readonly eventId: string;
  readonly ciphertext: string;
}
interface Samples {
  readonly key: string;
  readonly channel: string;
  readonly messages: ReadonlyArray<Sample>;
}

export const readSamples = (): Samples => JSON.parse(NodeFS.readFileSync(file, "utf8"));

// `node apps/server/src/push/testing/messages.ts` seals new messages and leaves committed ones alone.
if (import.meta.main) {
  const saved = NodeFS.existsSync(file) ? readSamples().messages : [];
  const samples: Samples = {
    key: Buffer.from(keys.key).toString("base64url"),
    channel,
    messages: messages.map(({ name, since, opens, seal }) => {
      const { eventId, ciphertext } = seal();
      return (
        saved.find((sample) => sample.name === name) ?? { name, since, opens, eventId, ciphertext }
      );
    }),
  };
  NodeFS.writeFileSync(file, JSON.stringify(samples, null, 2) + "\n");
}
