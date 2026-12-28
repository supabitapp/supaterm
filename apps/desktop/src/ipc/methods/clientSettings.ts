import { ClientSettingsSchema } from "@supaterm/contracts/settings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { applyLanguage } from "../../i18n/messages.ts";
import * as CodexMicro from "../../codexMicro/CodexMicro.ts";
import * as DesktopClientSettings from "../../settings/DesktopClientSettings.ts";
import * as SidePulse from "../../sidePulse/SidePulse.ts";
import * as DesktopTray from "../../window/DesktopTray.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.GET_CLIENT_SETTINGS_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(ClientSettingsSchema),
  handler: Effect.fn("desktop.ipc.clientSettings.get")(function* () {
    const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
    return Option.getOrNull(yield* clientSettings.get);
  }),
});

export const setClientSettings = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_CLIENT_SETTINGS_CHANNEL,
  payload: ClientSettingsSchema,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.clientSettings.set")(function* (settings) {
    const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
    const codexMicro = yield* CodexMicro.CodexMicro;
    const sidePulse = yield* SidePulse.SidePulse;
    const tray = yield* DesktopTray.DesktopTray;
    yield* clientSettings.set(settings);
    yield* tray.configure(settings.keepRunningInTray);
    yield* applyLanguage(settings.language);
    yield* codexMicro.configure(settings.codexMicro);
    yield* sidePulse.configure(settings.sidePulse);
  }),
});
