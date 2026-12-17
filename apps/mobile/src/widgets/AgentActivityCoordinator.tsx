import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import * as Linking from "expo-linking";
import { useMessages } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";

import { workspaceConnections } from "../state/workspace";
import { buildAgentActivitySnapshot } from "./agentActivitySnapshot";
import { publishAgentActivity } from "./publishWidget";
import { activitySourceAtom } from "./widgetData";
import { useAgentActivityWidgetInstalled } from "./widgetPresence";
import { useWidgetPublisher } from "./useWidgetPublisher";

const snapshotAtom = Atom.family((resolve: MessageResolver) =>
  Atom.make((get) =>
    buildAgentActivitySnapshot({
      sources: get(workspaceConnections.environmentsAtom)
        .filter((environment) => environment.isEnabled)
        .map(({ environmentId }) => get(activitySourceAtom(environmentId))),
      now: Date.now(),
      home: Linking.createURL("/"),
      resolve,
    }),
  ).pipe(Atom.withEquality((a, b) => JSON.stringify(a) === JSON.stringify(b))),
);

function AgentActivityPublisher() {
  const snapshot = useAtomValue(snapshotAtom(useMessages()));
  useWidgetPublisher(snapshot, publishAgentActivity, true);
  return null;
}

export function AgentActivityCoordinator() {
  return useAgentActivityWidgetInstalled() ? <AgentActivityPublisher /> : null;
}
