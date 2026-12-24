import type { ThemedAssetUrl } from "@supaterm/contracts/assets";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ThemeAppearance } from "@supaterm/shared/themePalettes";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { ProjectFaviconSource, ProjectFaviconTarget } from "../projectFaviconCache.ts";
import * as AssetUrlMinter from "./assetUrlMinter.ts";
import { resolveAssetUrl } from "./assetUrlMinter.ts";
import { followStreamInEnvironment } from "./runtime.ts";

/**
 * The resource a project's icon URL is minted for. Minting it again makes the server resolve the
 * icon again instead of serving a cached answer.
 */
function projectFaviconResource(cwd: string, path: string | null | undefined) {
  return { _tag: "project-favicon" as const, cwd, ...(path ? { path } : {}) };
}

/** Each mint signs a new URL, so the shown one is renewed before it expires. */
const REFRESH_INTERVAL = "30 minutes";
const IDLE_TIME_TO_LIVE = "60 minutes";

/** What each theme shows. A project that ships one image shows it in both. */
export type ProjectFaviconSources = Readonly<Record<ThemeAppearance, ProjectFaviconSource>>;

/**
 * A project's icon URLs in its environment: minted on each new session, renewed on an interval and
 * on `refresh`, resolved against the current HTTP origin. A failed mint keeps the URLs shown.
 */
const makeProjectFaviconUrlChanges = (
  target: ProjectFaviconKey,
  refreshes: SubscriptionRef.SubscriptionRef<number>,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const minter = yield* AssetUrlMinter.AssetUrlMinter;
      const resource = projectFaviconResource(target.cwd, target.faviconPath);
      const mint = Stream.fromEffect(Effect.option(minter.mint({ resource }))).pipe(
        Stream.repeat(Schedule.spaced(REFRESH_INTERVAL)),
      );
      const minted = SubscriptionRef.changes(supervisor.session).pipe(
        Stream.map(Option.getOrNull),
        Stream.changes,
        Stream.switchMap((session) =>
          session === null
            ? Stream.empty
            : SubscriptionRef.changes(refreshes).pipe(Stream.switchMap(() => mint)),
        ),
        Stream.filterMap(Option.match({ onNone: () => Result.failVoid, onSome: Result.succeed })),
      );
      const httpBaseUrls = SubscriptionRef.changes(supervisor.prepared).pipe(
        Stream.map(Option.map((connection) => connection.httpBaseUrl)),
      );
      return minted.pipe(
        Stream.zipLatest(httpBaseUrls),
        Stream.filterMap(([asset, httpBaseUrl]) => {
          if (Option.isNone(httpBaseUrl)) return Result.failVoid;
          const sourceOf = (image: ThemedAssetUrl, isThemed: boolean) => {
            const url = resolveAssetUrl(httpBaseUrl.value, image.relativeUrl);
            return url === null ? null : { url, tileIn: image.tileIn, isThemed };
          };
          const shared = sourceOf(asset, false);
          if (shared === null) return Result.failVoid;
          const { light, dark } = asset.themed ?? {};
          return Result.succeed<ProjectFaviconSources>({
            light: (light && sourceOf(light, true)) ?? shared,
            dark: (dark && sourceOf(dark, true)) ?? shared,
          });
        }),
      );
    }),
  );

interface ProjectFaviconKey {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly faviconPath: string | null;
}

// A fresh plain object compares by value, so equal targets share one entry.
const keyOf = (target: ProjectFaviconTarget): ProjectFaviconKey => ({
  environmentId: target.environmentId,
  cwd: target.cwd,
  faviconPath: target.faviconPath || null,
});

export class ProjectFaviconUrls extends Context.Service<
  ProjectFaviconUrls,
  {
    /**
     * The icon's URLs, null until they are minted, then each new set. They can be the server's
     * "no icon file" placeholder; callers decide how to show that.
     */
    readonly changes: (target: ProjectFaviconTarget) => Stream.Stream<ProjectFaviconSources | null>;
    /** Mints the icon's URLs again if anything is following it; the next reader mints anyway. */
    readonly refresh: (target: ProjectFaviconTarget) => Effect.Effect<void>;
  }
>()("@supaterm/client-runtime/state/projectFaviconUrls") {}

const make = Effect.gen(function* () {
  const entries = yield* RcMap.make({
    lookup: Effect.fn("ProjectFaviconUrls.sync")(function* (key: ProjectFaviconKey) {
      const sources = yield* SubscriptionRef.make<ProjectFaviconSources | null>(null);
      const refreshes = yield* SubscriptionRef.make(0);
      yield* followStreamInEnvironment(
        key.environmentId,
        makeProjectFaviconUrlChanges(key, refreshes),
      ).pipe(
        Stream.runForEach((next) => SubscriptionRef.set(sources, next)),
        Effect.forkScoped,
      );
      return { sources, refreshes };
    }),
    idleTimeToLive: IDLE_TIME_TO_LIVE,
  });
  return ProjectFaviconUrls.of({
    changes: (target) =>
      Stream.unwrap(
        Effect.map(RcMap.get(entries, keyOf(target)), (entry) =>
          SubscriptionRef.changes(entry.sources),
        ),
      ),
    refresh: Effect.fn("ProjectFaviconUrls.refresh")(function* (target: ProjectFaviconTarget) {
      const key = keyOf(target);
      if (!(yield* RcMap.has(entries, key))) return;
      yield* Effect.scoped(
        Effect.flatMap(RcMap.get(entries, key), (entry) =>
          SubscriptionRef.update(entry.refreshes, (count) => count + 1),
        ),
      );
    }),
  });
});

export const layer: Layer.Layer<
  ProjectFaviconUrls,
  never,
  EnvironmentRegistry | AssetUrlMinter.AssetUrlMinter
> = Layer.effect(ProjectFaviconUrls, make);
