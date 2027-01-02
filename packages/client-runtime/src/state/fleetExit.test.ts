import type { AtomCommandResult } from "./runtime.ts";
import { FleetError } from "@supaterm/contracts/fleet";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it } from "vite-plus/test";

import { signOutOfFleet } from "./fleetExit.ts";

type Answer = AtomCommandResult<unknown, unknown>;

const done = AsyncResult.success(null);
const dropped = AsyncResult.failure(Cause.interrupt());
const refused = AsyncResult.failure(
  Cause.fail(new FleetError({ reason: "storage", message: "It could not be saved." })),
);

async function signOut(isThisApp: boolean, answer: Answer | null) {
  const steps: Array<string> = [];
  const { result, unconfirmed } = await signOutOfFleet({
    isThisApp,
    remove:
      answer === null
        ? null
        : async () => {
            steps.push("remove");
            return answer;
          },
    clearDevice: async () => {
      steps.push("clear");
      return done;
    },
  });
  expect(unconfirmed).toBe(isThisApp && answer === dropped);
  return { steps, failed: result?._tag === "Failure" };
}

it("tells the fleet before it clears this device", async () => {
  expect(await signOut(true, done)).toEqual({ steps: ["remove", "clear"], failed: false });
});

it("clears this device when being removed ends the connection it asked through", async () => {
  expect(await signOut(true, dropped)).toEqual({ steps: ["remove", "clear"], failed: false });
});

it("keeps this device signed in when the fleet refuses", async () => {
  expect(await signOut(true, refused)).toEqual({ steps: ["remove"], failed: true });
});

it("clears only this device when no computer can hear it", async () => {
  expect(await signOut(true, null)).toEqual({ steps: ["clear"], failed: false });
});

it("never clears this device for another app, and reports a lost answer", async () => {
  expect(await signOut(false, done)).toEqual({ steps: ["remove"], failed: false });
  expect(await signOut(false, dropped)).toEqual({ steps: ["remove"], failed: true });
});
