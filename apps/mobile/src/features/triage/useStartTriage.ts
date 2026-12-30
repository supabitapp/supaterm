import * as Dialog from "../../components/ui/Dialog";
import { useNavigation } from "@react-navigation/native";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useRef, useState } from "react";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { uuidv4 } from "../../lib/uuid";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNewTaskDraft,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { usePrepareTriage } from "./usePrepareTriage";
import { useGT } from "gt-react-native";

const CLI_COMMAND = "npx supaterm triage";

function activeRootRoute() {
  const state = rootNavigationRef.getRootState();
  return state?.routes[state.index];
}

/**
 * In-app `supaterm triage`, as on web: the server writes the session files and
 * clones the matching source, then a No project draft opens with the prompt.
 */
export function useStartTriage() {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const prepare = usePrepareTriage();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const inFlight = useRef(false);
  const [isPending, setIsPending] = useState(false);

  const openTriageDraft = async (environmentId: EnvironmentId) => {
    const startRoute = activeRootRoute();
    const scratch = await openScratch({ environmentId, input: {} });
    if (scratch._tag === "Failure") return scratch;
    const prepared = await prepare(environmentId);
    if (prepared._tag === "Failure") return prepared;
    const opened = await settlePromise(async () => {
      await waitForComposerDraftsLoaded();
      const route = activeRootRoute();
      // The user went elsewhere while this waited; leave them there. Split view
      // selects another thread by changing the route's params, not its key.
      if (
        !navigation.isFocused() ||
        route?.key !== startRoute?.key ||
        route?.params !== startRoute?.params
      ) {
        return;
      }
      const draftId = createNewTaskDraft({ environmentId, projectId: scratch.value.id });
      updateComposerDraftSettings(draftId, { triagePrompt: prepared.value.prompt });
      selectDetail({
        name: "Thread",
        params: {
          draft: {
            requestId: uuidv4(),
            draftId,
            environmentId: String(environmentId),
            projectId: String(scratch.value.id),
            title: gt({ context: "draft thread title" })`Triage`,
          },
        },
      });
    });
    return opened._tag === "Failure" ? opened : null;
  };

  async function startTriage(environmentId: EnvironmentId) {
    if (inFlight.current) return;
    inFlight.current = true;
    setIsPending(true);
    const failure = await openTriageDraft(environmentId);
    inFlight.current = false;
    setIsPending(false);
    if (failure !== null && !isAtomCommandInterrupted(failure)) {
      const error = squashAtomCommandFailure(failure);
      Dialog.alert(
        gt`Could not start triage`,
        gt`${{ message: error instanceof Error ? error.message : gt`An error occurred.` }} Run ${{ command: CLI_COMMAND }} in a terminal on that machine instead.`,
        [
          {
            text: gt`Copy command`,
            onPress: () =>
              void tryCopyTextWithHaptic(CLI_COMMAND, { target: "triage command" }).then(
                (didCopy) => {
                  if (!didCopy)
                    Dialog.alert(gt`Could not copy`, gt`Type ${{ command: CLI_COMMAND }} instead.`);
                },
              ),
          },
          { text: gt`OK`, style: "cancel" },
        ],
      );
    }
  }

  return { startTriage, isPending };
}
