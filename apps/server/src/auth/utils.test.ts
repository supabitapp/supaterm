// @effect-diagnostics nodeBuiltinImport:off - a tunneled request arrives on a real socket.
import * as NodeNet from "node:net";
import { describe, expect, it } from "vite-plus/test";

import { markTunnelSocket } from "../relay/tunnelPeer.ts";
import { deriveAuthClientMetadata, resolveSessionCookieName } from "./utils.ts";

describe("deriveAuthClientMetadata", () => {
  it("records the forwarded client address of a request proxied by Tailscale Serve", () => {
    const metadata = deriveAuthClientMetadata({
      request: {
        headers: {
          "x-forwarded-for": "100.64.0.2",
          "x-forwarded-host": "host-a.tailnet-name.ts.net",
          "x-forwarded-proto": "https",
        },
        source: { remoteAddress: "127.0.0.1" },
      } as never,
    });

    expect(metadata.ipAddress).toBe("100.64.0.2");

    const direct = deriveAuthClientMetadata({
      request: {
        headers: { "x-forwarded-for": "100.64.0.2" },
        source: { remoteAddress: "192.168.1.20" },
      } as never,
    });
    expect(direct.ipAddress).toBe("192.168.1.20");

    const socket = new NodeNet.Socket();
    markTunnelSocket(socket, { transport: "direct", remoteAddress: "127.0.0.1" });
    const tunneled = deriveAuthClientMetadata({
      request: { headers: { "x-forwarded-for": "100.64.0.2" }, source: { socket } } as never,
    });
    expect(tunneled.ipAddress).toBe("127.0.0.1");
  });
});

describe("session cookie isolation", () => {
  it("isolates loopback web servers by port and server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/supaterm-agent-one",
      environmentId: "environment-one",
      development: true,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "127.0.0.1",
      instanceKey: "/tmp/supaterm-agent-two",
      environmentId: "environment-two",
      development: true,
    });

    expect(first).toMatch(/^supaterm_session_5775_[a-f0-9]{12}$/);
    expect(second).toMatch(/^supaterm_session_5775_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });

  it("isolates remote web servers by server state", () => {
    const first = resolveSessionCookieName({
      mode: "web",
      port: 3773,
      host: "192.168.1.50",
      instanceKey: "/srv/supaterm-one",
      environmentId: "environment-one",
      development: false,
    });
    const second = resolveSessionCookieName({
      mode: "web",
      port: 5775,
      host: "192.168.1.50",
      instanceKey: "/srv/supaterm-two",
      environmentId: "environment-two",
      development: false,
    });

    expect(first).toMatch(/^supaterm_session_[a-f0-9]{12}$/);
    expect(second).toMatch(/^supaterm_session_[a-f0-9]{12}$/);
    expect(first).not.toBe(second);
  });
});
