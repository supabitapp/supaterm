import * as Schema from "effect/Schema";

export const IROH_PROTOCOL_VERSION = 1;

const Version = Schema.Literal(IROH_PROTOCOL_VERSION);

export const HelperRelay = Schema.Struct({
  url: Schema.String,
  quicPort: Schema.optionalKey(Schema.Number),
});
export type HelperRelay = typeof HelperRelay.Type;

export const HelperHost = Schema.Struct({
  secretKey: Schema.String,
  ingressAddress: Schema.String,
  ingressSecret: Schema.String,
});
export type HelperHost = typeof HelperHost.Type;

export const HelperCommand = Schema.Union([
  Schema.Struct({
    version: Version,
    type: Schema.Literal("start"),
    relays: Schema.Array(HelperRelay),
    direct: Schema.Boolean,
    host: Schema.NullOr(HelperHost),
    verbose: Schema.Boolean,
  }),
  Schema.Struct({
    version: Version,
    type: Schema.Literal("open"),
    id: Schema.String,
    endpointId: Schema.String,
    relayUrl: Schema.NullOr(Schema.String),
    port: Schema.Number,
  }),
  Schema.Struct({
    version: Version,
    type: Schema.Literal("offer"),
    id: Schema.String,
    payload: Schema.String,
  }),
  Schema.Struct({
    version: Version,
    type: Schema.Literal("claim"),
    id: Schema.String,
    code: Schema.String,
  }),
  Schema.Struct({ version: Version, type: Schema.Literal("close"), id: Schema.String }),
]);
export type HelperCommand = typeof HelperCommand.Type;

export const HelperVia = Schema.Literals(["relay", "direct"]);

const NodeStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("starting") }),
  Schema.Struct({
    state: Schema.Literal("running"),
    endpointId: Schema.NullOr(Schema.String),
    relays: Schema.Array(Schema.Struct({ url: Schema.String, connected: Schema.Boolean })),
    directAddresses: Schema.Array(Schema.String),
  }),
  Schema.Struct({ state: Schema.Literal("stopped") }),
]);

const GatewayStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("listening"), origin: Schema.String }),
  Schema.Struct({ state: Schema.Literal("connected"), via: HelperVia }),
  Schema.Struct({ state: Schema.Literal("disconnected"), failure: Schema.NullOr(Schema.String) }),
  Schema.Struct({ state: Schema.Literal("closed") }),
]);

export const HelperOfferStatus = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("waiting"),
    code: Schema.String,
    expiresInMs: Schema.Number,
  }),
  Schema.Struct({ state: Schema.Literal("claimed"), endpointId: Schema.String }),
  Schema.Struct({
    state: Schema.Literal("ended"),
    reason: Schema.Literals(["expired", "wrong-code", "interrupted", "unavailable"]),
  }),
]);
export type HelperOfferStatus = typeof HelperOfferStatus.Type;

export const HelperClaimFailure = Schema.Literals([
  "invalid-code",
  "not-found",
  "used",
  "expired",
  "wrong-code",
  "interrupted",
  "relay-unreachable",
  "busy",
]);
export type HelperClaimFailure = typeof HelperClaimFailure.Type;

const HelperClaimStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("received"), payload: Schema.String }),
  Schema.Struct({ state: Schema.Literal("failed"), reason: HelperClaimFailure }),
]);
export type HelperClaimStatus = typeof HelperClaimStatus.Type;

export const HelperEvent = Schema.Union([
  Schema.Struct({ version: Version, type: Schema.Literal("hello") }),
  Schema.Struct({ version: Version, type: Schema.Literal("status"), status: NodeStatus }),
  Schema.Struct({
    version: Version,
    type: Schema.Literal("gateway"),
    id: Schema.String,
    gateway: GatewayStatus,
  }),
  Schema.Struct({
    version: Version,
    type: Schema.Literal("offer"),
    id: Schema.String,
    offer: HelperOfferStatus,
  }),
  Schema.Struct({
    version: Version,
    type: Schema.Literal("claim"),
    id: Schema.String,
    claim: HelperClaimStatus,
  }),
  Schema.Struct({
    version: Version,
    type: Schema.Literal("error"),
    code: Schema.String,
    message: Schema.String,
  }),
]);
export type HelperEvent = typeof HelperEvent.Type;

export const IngressPreamble = Schema.Struct({
  version: Version,
  secret: Schema.String,
  endpointId: Schema.String,
  remoteAddress: Schema.NullOr(Schema.String),
});
export type IngressPreamble = typeof IngressPreamble.Type;
