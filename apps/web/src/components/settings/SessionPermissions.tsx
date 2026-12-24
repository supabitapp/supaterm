import { sessionGrantsScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  AUTH_SCOPE_OPTIONS,
  sessionPermissionsUnavailableMessage,
} from "@supaterm/shared/authScopeOptions";
import { useEnvironmentSessionState } from "~/state/session";
import { T, useGT, useMessages } from "gt-react";

export function SessionPermissions({
  environmentId,
  connected,
  routeContext = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly routeContext?: boolean;
}) {
  const messages = useMessages();
  const gt = useGT();
  const session = useEnvironmentSessionState(environmentId);
  return connected && !session.hasError && !session.isPending && session.data?.authenticated ? (
    <div className="space-y-3 py-3 text-xs">
      <p className="text-muted-foreground">
        {routeContext ? (
          <T>
            These permissions apply to your active route. Other routes may have different
            permissions.
          </T>
        ) : (
          <T>These permissions apply to this client’s current connection.</T>
        )}
      </p>
      <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {AUTH_SCOPE_OPTIONS.map(({ scope, title }) => (
          <li key={scope} className="flex items-start justify-between gap-3">
            <span>{messages(title)}</span>
            <span className="shrink-0 text-muted-foreground">
              {sessionGrantsScope(session.data!, scope)
                ? gt({ context: "permission state" })`Allowed`
                : gt`Not granted`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  ) : (
    <p className="py-3 text-xs text-muted-foreground">
      {sessionPermissionsUnavailableMessage(
        {
          connected,
          failed: session.hasError,
          rejected:
            !session.hasError && !session.isPending && session.data?.authenticated === false,
        },
        messages,
      )}
    </p>
  );
}
