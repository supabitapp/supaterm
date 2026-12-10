import { normalizeIrohRelayUrl, type ServerSettings } from "@supaterm/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ManagedLimits from "../policy/managedLimits.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsService from "../serverSettings.ts";

/** The iroh relay this machine uses. While there is none, iroh is off here. */
export class IrohRelay extends Context.Service<
  IrohRelay,
  { readonly url: SubscriptionRef.SubscriptionRef<Option.Option<string>> }
>()("supaterm/iroh/IrohRelay") {}

/** The relay `settings` names, unless the organization's policy keeps this machine off relays. */
export const irohRelayOf = (
  settings: Pick<ServerSettings, "irohRelayUrl">,
  relayAllowed: boolean,
): Option.Option<string> =>
  relayAllowed ? Option.fromNullishOr(normalizeIrohRelayUrl(settings.irohRelayUrl)) : Option.none();

export const layerSettings = Layer.effect(
  IrohRelay,
  Effect.gen(function* () {
    const settings = yield* ServerSettingsService.ServerSettingsService;
    const relayAllowed = ManagedLimits.allowsRelay(yield* ManagedPolicy.ManagedPolicy);
    const changes = yield* settings.subscribeChanges;
    const url = yield* SubscriptionRef.make(
      yield* settings.getSettings.pipe(
        Effect.map((value) => irohRelayOf(value, relayAllowed)),
        Effect.orElseSucceed(() => Option.none<string>()),
      ),
    );
    yield* changes.pipe(
      Stream.runForEach((value) => SubscriptionRef.set(url, irohRelayOf(value, relayAllowed))),
      Effect.forkScoped,
    );
    return IrohRelay.of({ url });
  }),
);

export const layerFixed = (relayUrl: Option.Option<string>) =>
  Layer.effect(
    IrohRelay,
    Effect.map(SubscriptionRef.make(relayUrl), (url) => IrohRelay.of({ url })),
  );
