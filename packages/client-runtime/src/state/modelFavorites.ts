import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerSettings, ServerSettingsPatch } from "@supaterm/contracts/settings";
import {
  applyServerSettingsPatch,
  modelFavoriteChanges,
  resolveModelFavoriteSlug,
} from "@supaterm/shared/serverSettings";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import type { AtomCommand } from "./runtime.ts";
import { sameData } from "./sameData.ts";

type Favorites = ServerSettings["favorites"];
type Row = Favorites[number];
type Toggle = Row & {
  readonly environmentId: EnvironmentId;
  readonly providers?: Parameters<typeof modelFavoriteChanges>[0];
};
type Changes = ReturnType<typeof modelFavoriteChanges>;
type Write = { readonly changes: Changes; readonly savedInSession?: number };
type Writes = ReadonlyArray<Write>;

function reflected(changes: Changes, favorites: Favorites, waiting: Writes = []) {
  return changes.every(({ provider, model, favorite }) => {
    const matches = (row: Row) => row.provider === provider && row.model === model;
    return (
      !waiting.some((earlier) => earlier.changes.some(matches)) &&
      favorites.some(matches) === favorite
    );
  });
}

function reconcile(writes: Writes, settings: ServerSettings | null, session: number): Writes {
  if (!settings) return [];
  const waiting: Write[] = [];
  for (const write of writes) {
    if (write.savedInSession !== undefined && write.savedInSession !== session) continue;
    if (!reflected(write.changes, settings.favorites, waiting)) waiting.push(write);
  }
  return waiting.length === writes.length ? writes : waiting;
}

function settle(
  writes: Writes,
  target: Write,
  reply: Exit.Exit<ServerSettings, unknown>,
  settings: ServerSettings | null,
  session: number,
): Writes {
  if (!writes.includes(target)) return writes;
  if (Exit.isFailure(reply) || !reflected(target.changes, reply.value.favorites)) {
    return writes.filter((write) => write !== target);
  }
  const saved = writes.map((write) =>
    write === target ? { ...write, savedInSession: session } : write,
  );
  return reconcile(saved, settings, session);
}

export function createModelFavorites<E>(
  settingsValueAtom: (id: EnvironmentId) => Atom.Atom<ServerSettings | null>,
  sessionGenerationAtom: (id: EnvironmentId) => Atom.Atom<number>,
  updateSettings: AtomCommand<
    {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly patch: ServerSettingsPatch };
    },
    ServerSettings,
    E
  >,
) {
  const pendingAtom = Atom.family((id: EnvironmentId) => {
    const source = settingsValueAtom(id);
    return Atom.writable<Writes, Writes>(
      (get) =>
        reconcile(
          Option.getOrElse(get.self<Writes>(), () => []),
          get(source),
          get(sessionGenerationAtom(id)),
        ),
      (ctx, writes) => ctx.setSelf(writes),
    );
  });

  const modelFavoritesAtom = Atom.family((id: EnvironmentId | null) =>
    Atom.make((get): Favorites | null => {
      if (!id) return null;
      const settings = get(settingsValueAtom(id));
      if (!settings) return null;
      const writes = get(pendingAtom(id));
      return writes.length === 0
        ? settings.favorites
        : applyServerSettingsPatch(settings, {
            setModelFavorites: writes.flatMap((write) => write.changes),
          }).favorites;
    }).pipe(Atom.withEquality(sameData)),
  );

  const toggleModelFavorite: AtomCommand<Toggle, void, E> = {
    label: "environment-data:server:toggle-model-favorite",
    run: (registry, { environmentId, provider, model, providers = [] }) =>
      Effect.suspend(() => {
        const favorites = registry.get(modelFavoritesAtom(environmentId));
        if (!favorites) return Effect.void;
        const starred = favorites.some(
          (row) => row.provider === provider && resolveModelFavoriteSlug(providers, row) === model,
        );
        const stored = registry.get(settingsValueAtom(environmentId))?.favorites ?? favorites;
        const changes = modelFavoriteChanges(
          providers,
          stored === favorites ? favorites : [...stored, ...favorites],
          { provider, model },
          !starred,
        );
        const pending = pendingAtom(environmentId);
        if (registry.get(pending).length === 0) {
          const release = registry.subscribe(pending, (writes) => {
            if (writes.length === 0) release();
          });
        }
        const write = { changes };
        registry.update(pending, (writes) => [...writes, write]);
        const save = updateSettings.run(registry, {
          environmentId,
          input: { patch: { setModelFavorites: changes } },
        });
        const onReply = (reply: Exit.Exit<ServerSettings, E>) =>
          Effect.sync(() => {
            const settings = registry.get(settingsValueAtom(environmentId));
            const session = registry.get(sessionGenerationAtom(environmentId));
            registry.update(pending, (writes) => settle(writes, write, reply, settings, session));
          });
        return save.pipe(Effect.onExit(onReply), Effect.asVoid);
      }),
  };
  return { modelFavoritesAtom, toggleModelFavorite };
}
