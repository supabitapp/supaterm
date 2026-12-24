import { AuthGrantScope } from "@supaterm/contracts/auth";
import * as Flag from "effect/cli/Flag";

export const authScopesFlag = (defaults: ReadonlyArray<AuthGrantScope>) => {
  const all = AuthGrantScope.literals.every((scope) => defaults.includes(scope));
  return Flag.Literals("scope", AuthGrantScope.literals).pipe(
    Flag.withDescription(
      `What it can access. Repeat for more. Defaults to ${all ? "everything" : defaults.join(", ")}.`,
    ),
    Flag.atLeast(0),
    Flag.map((scopes) => [...new Set(scopes.length > 0 ? scopes : defaults)]),
  );
};
