import {
  createFilesystemEnvironmentAtoms,
  resolveFilesystemReadAccess,
} from "@supaterm/client-runtime/state/filesystem";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentConnection } from "./presentation";
import { useEnvironmentQuery } from "./query";
import { environmentSession } from "./session";
import { type MessageResolver } from "../i18n/messages";
import { useMessages } from "gt-react";

export const filesystemEnvironment = createFilesystemEnvironmentAtoms(connectionAtomRuntime);

export function useFilesystemReadAccess(
  environmentId: EnvironmentId | null,
  providedResolve?: MessageResolver,
) {
  const currentMessages = useMessages();
  const resolve = providedResolve ?? currentMessages;
  const session = useEnvironmentQuery(
    environmentId === null ? null : environmentSession.sessionStateAtom(environmentId),
    resolve,
  );
  const environment = useEnvironmentConnection(environmentId);
  return resolveFilesystemReadAccess(
    {
      isCatalogReady: environment.isReady,
      connection: environment.connection,
      session: session.data,
      sessionError: session.error,
    },
    resolve,
  );
}
