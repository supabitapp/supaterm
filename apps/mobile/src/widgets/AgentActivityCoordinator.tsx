import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import * as Linking from "expo-linking";
import { useLocale, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { AppState } from "react-native";

import type { MessageResolver } from "../i18n/messages";
import { environmentShell } from "../state/shell";
import { workspaceConnections } from "../state/workspace";
import { buildAgentActivitySnapshot } from "./agentActivitySnapshot";
import { publishAgentActivity } from "./publishWidget";
import { agentActivityWidgetPresence, useAgentActivityWidgetInstalled } from "./widgetPresence";
import { useWidgetPublisher } from "./useWidgetPublisher";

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
  }).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b)));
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
  const snapshot = useAtomValue(snapshotAtom(locale, resolve));
  useWidgetPublisher(snapshot, publishAgentActivity, true);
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
