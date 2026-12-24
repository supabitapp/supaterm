import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Flag from "effect/cli/Flag";

import type { RuntimeMode } from "../config.ts";

// Copied rather than imported so `supaterm --help` and subcommand dispatch skip contracts and server config.
const PortFlagSchema = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }));

const modeFlag = Flag.Literals("mode", [
  "web",
  "desktop",
] as const satisfies ReadonlyArray<RuntimeMode>).pipe(
  Flag.withDescription("Runtime mode. `desktop` keeps loopback defaults unless overridden."),
  Flag.withHidden,
  Flag.optional,
);
const portFlag = Flag.Int("port").pipe(
  Flag.withSchema(PortFlagSchema),
  Flag.withDescription("Port to listen on."),
  Flag.optional,
);
const hostFlag = Flag.String("host").pipe(
  Flag.withDescription("Address to listen on, such as 127.0.0.1, 0.0.0.0, or a Tailscale IP."),
  Flag.optional,
);
export const baseDirFlag = Flag.String("base-dir").pipe(
  Flag.withDescription("Supaterm's data folder. Defaults to SUPATERM_HOME, or ~/.supaterm."),
  Flag.optional,
);
export const devUrlFlag = Flag.String("dev-url").pipe(
  Flag.withSchema(Schema.URLFromString),
  Flag.withDescription("Dev web URL to proxy/redirect to (equivalent to VITE_DEV_SERVER_URL)."),
  Flag.withHidden,
  Flag.optional,
);
const noBrowserFlag = Flag.Boolean("no-browser").pipe(
  Flag.withDescription("Don't open a browser."),
  Flag.optional,
);
const bootstrapFdFlag = Flag.Int("bootstrap-fd").pipe(
  Flag.withSchema(Schema.Int),
  Flag.withDescription("Read one-time bootstrap secrets from the given file descriptor."),
  Flag.withHidden,
  Flag.optional,
);
const autoBootstrapProjectFromCwdFlag = Flag.Boolean("auto-bootstrap-project-from-cwd").pipe(
  Flag.withDescription(
    "Create a project for the current working directory on startup when missing.",
  ),
  Flag.withHidden,
  Flag.optional,
);
const logWebSocketEventsFlag = Flag.Boolean("log-websocket-events").pipe(
  Flag.withDescription(
    "Emit server-side logs for outbound WebSocket push traffic (equivalent to SUPATERM_LOG_WS_EVENTS).",
  ),
  Flag.withAlias("log-ws-events"),
  Flag.withHidden,
  Flag.optional,
);
const tailscaleServeFlag = Flag.Boolean("tailscale-serve").pipe(
  Flag.withDescription("Share this server on your tailnet over HTTPS with Tailscale Serve."),
  Flag.optional,
);
const tailscaleServePortFlag = Flag.Int("tailscale-serve-port").pipe(
  Flag.withSchema(PortFlagSchema),
  Flag.withDescription("HTTPS port for --tailscale-serve."),
  Flag.optional,
);

export const sharedServerCommandFlags = {
  mode: modeFlag,
  port: portFlag,
  host: hostFlag,
  lan: Flag.Boolean("lan").pipe(
    Flag.withDescription(
      "Allow LAN and tailnet access over plain HTTP. --no-lan turns it off. --host overrides it.",
    ),
    Flag.optional,
  ),
  baseDir: baseDirFlag,
  cwd: Argument.String("path").pipe(
    Argument.withDescription("Folder for agents to work in. Defaults to the current folder."),
    Argument.optional,
  ),
  devUrl: devUrlFlag,
  noBrowser: noBrowserFlag,
  bootstrapFd: bootstrapFdFlag,
  autoBootstrapProjectFromCwd: autoBootstrapProjectFromCwdFlag,
  logWebSocketEvents: logWebSocketEventsFlag,
  tailscaleServeEnabled: tailscaleServeFlag,
  tailscaleServePort: tailscaleServePortFlag,
} as const;
