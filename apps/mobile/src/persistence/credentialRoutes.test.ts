import { expect, it } from "vite-plus/test";

import { credentialRoute } from "./credentialRoutes";

const settled = { groups: ["shared", "legacy"], pending: false };
const waiting = { groups: ["legacy"], pending: true };

it("keeps a key native code does not list in the group every settled item uses", () => {
  const routes = { catalog: waiting, device: settled };
  expect(credentialRoute(routes, "new-key")).toEqual(settled);
  expect(credentialRoute(routes, "catalog")).toEqual(waiting);
  expect(credentialRoute({ ...routes, "new-key": settled }, "new-key")?.groups[0]).toBe("shared");
});

it("has no place for an unlisted key while every item is still waiting to move", () => {
  expect(credentialRoute({ catalog: waiting }, "new-key")).toBeUndefined();
  expect(credentialRoute(undefined, "new-key")).toBeUndefined();
});
