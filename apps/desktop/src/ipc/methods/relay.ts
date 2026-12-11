import { DirectTunnelUrls, IrohRoute, RelayServerUrl } from "@supaterm/contracts";
import { transportChoice } from "@supaterm/shared/relay/loopbackPool";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { DesktopRelayGateway } from "../../relay/DesktopRelayGateway.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import * as Channels from "../channels.ts";

export const startRelay = DesktopIpc.makeIpcMethod({
  channel: Channels.START_RELAY_CHANNEL,
  payload: Schema.Struct({
    address: Schema.String,
    relayUrl: RelayServerUrl,
    directUrls: Schema.optionalKey(DirectTunnelUrls),
    iroh: Schema.optionalKey(IrohRoute),
    connecting: Schema.optionalKey(Schema.Boolean),
    upgrading: Schema.optionalKey(Schema.Boolean),
  }),
  result: Schema.String,
  handler: Effect.fn("desktop.ipc.relay.start")(function* (input) {
    return yield* (yield* DesktopRelayGateway).start(
      input.address,
      input.relayUrl,
      input.directUrls,
      { iroh: input.iroh, choosing: transportChoice(input) },
    );
  }),
});
export const stopRelay = DesktopIpc.makeIpcMethod({
  channel: Channels.STOP_RELAY_CHANNEL,
  payload: Schema.String,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.relay.stop")(function* (address) {
    yield* (yield* DesktopRelayGateway).stop(address);
  }),
});

export const installRelayViaForwarding = Effect.fn("desktop.ipc.relay.installViaForwarding")(
  function* () {
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    yield* (yield* DesktopRelayGateway).subscribe((change) =>
      electronWindow.sendAll(Channels.RELAY_VIA_CHANGED_CHANNEL, change),
    );
  },
);
