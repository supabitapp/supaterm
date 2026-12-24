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
  const { data } = session;
  const granted = data?.authenticated
    ? AUTH_SCOPE_OPTIONS.filter(({ scope }) => sessionGrantsScope(data, scope)).length
    : 0;
  return connected && !session.hasError && !session.isPending && data?.authenticated ? (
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
      {granted === AUTH_SCOPE_OPTIONS.length ? (
        <p>{gt`Full access: all ${{ count: granted }} permissions`}</p>
      ) : (
        <ul className="grid gap-x-10 gap-y-2 sm:grid-cols-2">
          {AUTH_SCOPE_OPTIONS.map(({ scope, title }) => {
            const allowed = sessionGrantsScope(data, scope);
            return (
              <li key={scope} className="flex flex-wrap items-baseline gap-x-2">
                <span className={allowed ? undefined : "text-muted-foreground"}>
                  {messages(title)}
                </span>
                <span className="text-muted-foreground">
                  {allowed ? gt({ context: "permission state" })`Allowed` : gt`Not granted`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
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
