import * as Schema from "effect/Schema";

export const DOCK_BADGE_TEXT_MAX_LENGTH = 12;

const DockBadgeText = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(DOCK_BADGE_TEXT_MAX_LENGTH),
);

/**
 * What an agent asks the macOS Dock icon of connected desktop apps to do. Every effect ends without
 * the user: `strike`, `bounce` and `formula` play once, and the badge clears when Supaterm is next
 * focused.
 */
export const DockSignal = Schema.Union([
  Schema.Struct({ effect: Schema.Literals(["strike", "bounce"]) }),
  Schema.Struct({ effect: Schema.Literal("badge"), text: DockBadgeText }),
  Schema.Struct({
    effect: Schema.Literal("formula"),
    formula: Schema.String,
    hue: Schema.optionalKey(Schema.String),
  }),
]);
export type DockSignal = typeof DockSignal.Type;

/** `sentAt` differs for every signal a server sends, so a client never plays its newest one twice. */
export const DockSignalEvent = Schema.Struct({ sentAt: Schema.Number, signal: DockSignal });
export type DockSignalEvent = typeof DockSignalEvent.Type;
