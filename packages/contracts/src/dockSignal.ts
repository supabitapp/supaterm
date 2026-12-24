import * as Schema from "effect/Schema";

/**
 * An animation an agent wrote for the bolt on the macOS Dock icon of connected desktop apps: a
 * formula for each dot's brightness and, optionally, one for its colour. It plays once and ends
 * without the user.
 */
export const DockSignal = Schema.Struct({
  formula: Schema.String,
  hue: Schema.optionalKey(Schema.String),
});
export type DockSignal = typeof DockSignal.Type;

/** `sentAt` differs for every signal a server sends, so a client never plays its newest one twice. */
export const DockSignalEvent = Schema.Struct({ sentAt: Schema.Number, signal: DockSignal });
export type DockSignalEvent = typeof DockSignalEvent.Type;
