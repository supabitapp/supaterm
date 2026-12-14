import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import * as Linking from "expo-linking";
import { useLocale, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import type { MessageResolver } from "../i18n/messages";
import { environmentShell } from "../state/shell";
import { workspaceConnections } from "../state/workspace";
import { type AgentActivitySnapshot, buildAgentActivitySnapshot } from "./agentActivitySnapshot";
import { publishAgentActivity } from "./publishAgentActivity";
import { agentActivityWidgetPresence, useAgentActivityWidgetInstalled } from "./widgetPresence";
import { createWidgetTheme } from "./widgetTheme";

const snapshotAtoms = new Map<string, ReturnType<typeof makeSnapshotAtom>>();

function makeSnapshotAtom(resolve: MessageResolver) {
  return Atom.make((get) => {
    const sources = get(workspaceConnections.environmentsAtom)
      .filter((environment) => environment.isEnabled)
      .map(({ environmentId }) => {
        const shell = get(environmentShell.stateValueAtom(environmentId));
        return {
          environmentId,
          snapshot:
            shell.status === "live" && Option.isSome(shell.snapshot) ? shell.snapshot.value : null,
        };
      });
    return buildAgentActivitySnapshot({
      sources,
      now: Date.now(),
      home: Linking.createURL("/"),
      threadUrl: (environmentId: EnvironmentId, threadId: string) =>
        Linking.createURL(
          `threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
        ),
      resolve,
    });
  }).pipe(
    Atom.withEquality(
      (a: AgentActivitySnapshot, b: AgentActivitySnapshot) =>
        JSON.stringify({ ...a, checkedAt: 0 }) === JSON.stringify({ ...b, checkedAt: 0 }),
    ),
  );
}

function snapshotAtom(locale: string, resolve: MessageResolver) {
  let atom = snapshotAtoms.get(locale);
  if (atom === undefined) {
    atom = makeSnapshotAtom(resolve);
    snapshotAtoms.set(locale, atom);
  }
  return atom;
}

function AgentActivityPublisher({
  locale,
  resolve,
}: {
  readonly locale: string;
  readonly resolve: MessageResolver;
}) {
  const {
    themeMode,
    themeAppearance,
    themeVariablesByAppearance,
    isReady: appearanceReady,
  } = useAppearancePreferences();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const snapshot = useAtomValue(snapshotAtom(locale, resolve));
  const androidAppearance = Platform.OS === "android" ? themeAppearance : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- publishes agent activity and theme to the native home screen widget
  useEffect(() => {
    if (!catalog.isReady || !appearanceReady) return;
    const publish = (checkedAt: number) =>
      void Promise.resolve()
        .then(() =>
          publishAgentActivity({
            ...snapshot,
            checkedAt,
            theme: createWidgetTheme(themeMode, themeVariablesByAppearance),
          }),
        )
        .catch((error: unknown) => {
          console.warn("Could not update agent activity widget", error);
        });
    publish(snapshot.checkedAt);
    const leaving = AppState.addEventListener("change", (state) => {
      if (state === "background") publish(Date.now());
    });
    return () => leaving.remove();
  }, [
    catalog.isReady,
    appearanceReady,
    snapshot,
    themeMode,
    themeVariablesByAppearance,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Android stores resolved colors; System appearance changes must republish them.
    androidAppearance,
  ]);
  return null;
}

export function AgentActivityCoordinator() {
  const resolve = useMessages();
  const locale = useLocale();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- widgets are added and removed outside the app, so presence is rechecked on each return
  useEffect(() => {
    void agentActivityWidgetPresence.refresh();
    const returning = AppState.addEventListener("change", (state) => {
      if (state === "active") void agentActivityWidgetPresence.refresh();
    });
    return () => returning.remove();
  }, []);
  if (!useAgentActivityWidgetInstalled()) return null;
  return <AgentActivityPublisher locale={locale} resolve={resolve} />;
}
