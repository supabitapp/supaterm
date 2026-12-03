import { createAttachmentEnvironmentAtoms } from "@supaterm/client-runtime/state/attachments";
import type { AtomCommand } from "@supaterm/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  EnvironmentAuthorizationError,
  type EnvironmentId,
} from "@supaterm/contracts";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../connection/runtime";
import { readEnvironmentScope } from "./session";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";

function requireAttachmentWriteAccess<W extends { readonly environmentId: EnvironmentId }, A, E>(
  command: AtomCommand<W, A, E>,
): AtomCommand<W, A, E | EnvironmentAuthorizationError> {
  return {
    ...command,
    run: (registry, input) =>
      Effect.suspend((): Effect.Effect<A, E | EnvironmentAuthorizationError> =>
        readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)
          ? command.run(registry, input)
          : Effect.fail(
              new EnvironmentAuthorizationError({
                message: m(msg("This connection cannot change attachments.")),
                requiredScope: AuthOrchestrationOperateScope,
              }),
            ),
      ),
  };
}

const commands = createAttachmentEnvironmentAtoms(connectionAtomRuntime);
export const attachmentEnvironment = {
  createUploadUrl: requireAttachmentWriteAccess(commands.createUploadUrl),
  remove: requireAttachmentWriteAccess(commands.remove),
  checkHttpOrigin: commands.checkHttpOrigin,
};
