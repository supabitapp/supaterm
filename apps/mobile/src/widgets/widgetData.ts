import {
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
  type EnvironmentId,
} from "@supaterm/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { environmentCatalog } from "../connection/catalog";
import { environmentSession } from "../state/session";
import { environmentShell } from "../state/shell";
import { widgetScopeAccess } from "./widgetRefreshGate";

export function readWidgetAccess(
  get: Atom.AtomContext,
  id: EnvironmentId,
  scope: AuthEnvironmentScope,
) {
  return widgetScopeAccess(
    AsyncResult.getOrElse(get(environmentCatalog.stateAtom(id)), () => null),
    get(environmentSession.sessionStateAtom(id)),
    scope,
  );
}

export const activitySourceAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const shell = get(environmentShell.stateValueAtom(environmentId));
    const snapshot =
      shell.status === "live" &&
      readWidgetAccess(get, environmentId, AuthOrchestrationReadScope) === "granted"
        ? Option.getOrNull(shell.snapshot)
        : null;
    return { environmentId, snapshot };
  }),
);
