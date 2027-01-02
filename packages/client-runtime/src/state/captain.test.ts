import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import { type CaptainRequest, captainStatus } from "./captain.ts";
import { presentThreadShell } from "./models.ts";
import { v2Now, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";

const thread = (id: string, captain = false) =>
  presentThreadShell(EnvironmentId.make("desk"), {
    ...v2ThreadShell,
    id: ThreadId.make(id),
    captain: captain ? { promotedAt: DateTime.formatIso(v2Now) } : null,
  });
const asks = (id: string, captain = false): CaptainRequest => ({
  kind: "action",
  key: id,
  thread: thread(id, captain),
  text: null,
});
const line = (requests: ReadonlyArray<CaptainRequest>) =>
  captainStatus(
    {
      rows: [],
      shown: [],
      sending: false,
      working: false,
      counts: { asks: true, needsYou: 2, working: 1 },
      requests,
    },
    mSource,
  );

it("names only the threads that no card asks for yet", () => {
  expect(line([])).toMatchObject({
    label: "Needs your answer · 2 threads need you · 1 working",
    needsYou: true,
  });
  expect(line([asks("captain", true), asks("a"), asks("a")])).toMatchObject({
    label: "1 thread needs you · 1 working",
    needsYou: true,
  });
  expect(line([asks("captain", true), asks("a"), asks("b")])).toMatchObject({
    label: "1 thread working",
    needsYou: false,
  });
});
