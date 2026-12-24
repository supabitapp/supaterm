import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionCatalogEntry,
} from "./connection/index.ts";
import { savedThreadWebLinkRef, threadLinkWebFallback } from "./threadWebLinks.ts";

function entry(environment: string, httpBaseUrl: string, alternate?: string) {
  const environmentId = EnvironmentId.make(environment);
  const route = (url: string, connectionId: string) => ({
    target: new BearerConnectionTarget({ environmentId, label: "Remote", connectionId }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId,
        environmentId,
        label: "Remote",
        httpBaseUrl: url,
        wsBaseUrl: url.replace(/^http/, "ws"),
      }),
    ),
  });
  const saved: ConnectionCatalogEntry = {
    ...route(httpBaseUrl, `${environment}:main`),
    ...(alternate ? { alternateRoutes: [route(alternate, `${environment}:alt`)] } : {}),
    enabled: true,
  };
  return [environmentId, saved] as const;
}

it("opens a web address as a thread only on a saved route of the environment it names", () => {
  const entries = [
    entry("env-box", "https://box.test:4433/", "http://192.168.1.20:3773"),
    entry("env-other", "https://other.test"),
  ];
  const box = { environmentId: "env-box", threadId: ThreadId.make("mcp:1") };
  expect(savedThreadWebLinkRef("https://box.test:4433/env-box/mcp%3A1", entries)).toEqual(box);
  expect(savedThreadWebLinkRef("http://192.168.1.20:3773/env-box/mcp%3A1", entries)).toEqual(box);
  for (const elsewhere of [
    "https://other.test/env-box/mcp%3A1",
    "https://evil.test/env-box/mcp%3A1",
    "https://box.test/env-box/mcp%3A1",
    "https://box.test:4433/settings/general",
    "https://box.test:4433/env-box/mcp%3A1?prompt=go",
  ]) {
    expect(savedThreadWebLinkRef(elsewhere, entries)).toBeNull();
  }
});

it("offers a link's web address only when it is a web page somewhere else", () => {
  const thread = { environmentId: "env-box", threadId: "mcp:1" };
  expect(threadLinkWebFallback({ ...thread, webOrigin: "https://box.test:4433/x?y" })).toEqual({
    origin: "https://box.test:4433",
    url: "https://box.test:4433/env-box/mcp%3A1",
  });
  for (const webOrigin of [
    "javascript:alert(1)",
    "supaterm://app",
    "https://app.supaterm.com",
    "",
  ]) {
    expect(threadLinkWebFallback({ ...thread, webOrigin })).toBeNull();
  }
  expect(
    threadLinkWebFallback({
      ...thread,
      webOrigin: "https://box.test",
      ownOrigin: "https://box.test",
    }),
  ).toBeNull();
});
