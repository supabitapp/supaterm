import { AppIdentity, type AppIdentityService } from "@supaterm/client-runtime/platform";
import {
  FleetItem,
  FleetProfileBody,
  FleetPublicKey,
  FleetSignature,
} from "@supaterm/contracts/fleet";
import { DesktopAppIdentityFailed, DesktopAppProofInput } from "@supaterm/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const resultOf = <S extends Schema.Top>(value: S) =>
  Schema.Union([Schema.TaggedStruct("Done", { value }), DesktopAppIdentityFailed]);

// Electron reduces a rejected handler to its message, so the reason travels as a value.
const run = Effect.fn("desktop.ipc.appIdentity")(
  function* <A>(
    use: (identity: AppIdentityService) => Effect.Effect<A, AppIdentity.AppIdentityError>,
  ) {
    const value = yield* use(yield* AppIdentity.AppIdentity);
    return { _tag: "Done", value } as const;
  },
  Effect.tapError((error) => Effect.logWarning(error.message, { cause: error.cause })),
  Effect.catchTags({
    AppIdentityError: ({ reason }) => Effect.succeed({ _tag: "Failed", reason } as const),
  }),
);

export const getAppKey = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_APP_KEY_CHANNEL,
  payload: Schema.Void,
  result: resultOf(Schema.NullOr(FleetPublicKey)),
  handler: () => run((identity) => Effect.map(identity.existing, Option.getOrNull)),
});

export const getOrCreateAppKey = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_OR_CREATE_APP_KEY_CHANNEL,
  payload: Schema.Void,
  result: resultOf(FleetPublicKey),
  handler: () => run((identity) => identity.getOrCreate),
});

export const signAppProfile = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SIGN_APP_PROFILE_CHANNEL,
  payload: FleetProfileBody,
  result: resultOf(FleetItem),
  handler: (body) => run((identity) => identity.signProfile(body)),
});

export const proveAppKey = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.PROVE_APP_KEY_CHANNEL,
  payload: DesktopAppProofInput,
  result: resultOf(FleetSignature),
  handler: (input) => run((identity) => identity.prove(input)),
});

export const resetAppKey = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.RESET_APP_KEY_CHANNEL,
  payload: Schema.Void,
  result: resultOf(Schema.Void),
  handler: () => run((identity) => identity.reset),
});
