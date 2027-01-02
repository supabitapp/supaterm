import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
import {
  type CaptainGroupOffer,
  captainsFor,
  groupThreadsFor,
  type ListedCaptain,
  makeCaptain,
  moveThreadsWithOneUndo,
} from "@supaterm/client-runtime/state/captain";
import {
  captainClaimEnvironments,
  captainLinkDraft,
  type CaptainLinkNeed,
  type CaptainMove,
  offerCaptainLinkWithAlert,
} from "@supaterm/client-runtime/state/captain-moves";
import { linkableMachines } from "@supaterm/client-runtime/link-request";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import * as Result from "effect/Result";
import { msg, type M } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { linkDraftAtom } from "../../state/linkDraft";
import { mintPairingCodeOn } from "../../state/peerPairingCode";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { showThreadUndoNotice } from "../home/thread-undo-notice";

/** The machines that hand threads to captains on other machines. */
export const captainClaimEnvironmentsAtom = Atom.make((get) =>
  captainClaimEnvironments(get(environmentServerConfigsAtom)),
).pipe(Atom.withLabel("mobile-captain-claim-environments"));

/** The captains that take threads now, the newest first: only on machines with Captains on. */
export const availableCaptainsAtom = Atom.make((get) => {
  const configs = get(environmentServerConfigsAtom);
  return get(environmentThreadShells.listedCaptainsAtom).filter(
    ({ environmentId }) => configs.get(environmentId)?.settings.captainsEnabled === true,
  );
}).pipe(
  Atom.withEquality(
    (left: ReadonlyArray<ListedCaptain>, right: ReadonlyArray<ListedCaptain>) =>
      left.length === right.length && left.every((captain, index) => captain === right[index]),
  ),
  Atom.withLabel("mobile-available-captains"),
);

const NO_THREADS_ATOM = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]);

const membersOf = (
  threads: ReadonlyArray<EnvironmentThreadShell>,
  threadKeys: ReadonlyArray<string>,
) => {
  const members = new Set(threadKeys);
  return threads.filter(({ environmentId, id }) => members.has(`${environmentId}:${id}`));
};

/** The captains that can take over threads under a group's heading, by the heading's thread keys. */
export function useGroupCaptains(threadKeys: ReadonlyArray<string>): ReadonlyArray<ListedCaptain> {
  const captains = useAtomValue(availableCaptainsAtom);
  const claims = useAtomValue(captainClaimEnvironmentsAtom);
  // Selects ids, so the heading does not render again for what its threads are doing.
  const ids = useAtomValue(
    captains.length === 0 ? NO_THREADS_ATOM : environmentThreadShells.threadShellsAtom,
    (threads) => {
      const members = membersOf(threads, threadKeys);
      return captains
        .filter((captain) => groupThreadsFor(members, captain, claims).length > 0)
        .map(({ id }) => id)
        .join("\n");
    },
  );
  const offered = new Set(ids.split("\n"));
  return captains.filter(({ id }) => offered.has(id));
}

/** Moves the threads under a group's heading that this captain can take over. */
export function moveGroupToCaptain(
  threadKeys: ReadonlyArray<string>,
  captain: ListedCaptain,
  m: M,
): void {
  const moving = groupThreadsFor(
    membersOf(appAtomRegistry.get(environmentThreadShells.threadShellsAtom), threadKeys),
    captain,
    appAtomRegistry.get(captainClaimEnvironmentsAtom),
  );
  if (moving.length === 0) return;
  void moveThreads(
    moving.map(({ environmentId, id }) => ({ environmentId, threadId: id })),
    { to: { environmentId: captain.environmentId, threadId: captain.id } },
    m,
  );
}

/** The captains that can take over every one of these selected threads. */
export function useSelectionCaptains(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<ListedCaptain> {
  const captains = useAtomValue(availableCaptainsAtom);
  const claims = useAtomValue(captainClaimEnvironmentsAtom);
  return captainsFor(threads, captains, claims);
}

/** Moves the selected threads to a captain. Captains among them stay where they are. */
export function moveSelectionToCaptain(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  captain: ListedCaptain,
  m: M,
): void {
  void moveThreads(
    threads.flatMap(({ environmentId, id, captain: role }) =>
      role == null ? [{ environmentId, threadId: id }] : [],
    ),
    { to: { environmentId: captain.environmentId, threadId: captain.id } },
    m,
  );
}

type ThreadRef = Pick<EnvironmentThreadShell, "environmentId" | "id">;

async function sendCaptain(thread: ThreadRef, captain: boolean, m: M): Promise<boolean> {
  const result = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.setCaptain,
    { environmentId: thread.environmentId, input: { threadId: thread.id, captain } },
    { reportFailure: false },
  );
  if (result._tag === "Success") return true;
  if (!isAtomCommandInterrupted(result)) {
    Dialog.alert(
      captain
        ? m(msg("Could not make this thread a captain"))
        : m(msg("Could not turn this captain back into a thread")),
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        m(msg("Check the connection and try again.")),
    );
  }
  return false;
}

function askAboutGroup(offer: CaptainGroupOffer) {
  return new Promise<"move" | "alone" | null>((resolve) => {
    const move = { text: offer.move, isPreferred: true, onPress: () => resolve("move") };
    const alone = { text: offer.alone, onPress: () => resolve("alone") };
    const cancel = { text: offer.cancel, style: "cancel" as const, onPress: () => resolve(null) };
    Dialog.alert(
      offer.title,
      offer.message,
      // iOS stacks the first choice on top. Android fills the last one.
      Platform.OS === "ios" ? [move, alone, cancel] : [cancel, alone, move],
      { cancelable: true, onDismiss: () => resolve(null) },
    );
  });
}

/**
 * Makes a thread a captain, or an ordinary thread again. A thread in a group asks first whether
 * the rest of the group moves to it. Resolves to whether it did.
 */
export function setThreadCaptain(thread: ThreadRef, captain: boolean, m: M): Promise<boolean> {
  if (!captain) return sendCaptain(thread, false, m);
  return makeCaptain(
    {
      ref: { environmentId: thread.environmentId, threadId: thread.id },
      readThreads: () =>
        appAtomRegistry.get(environmentThreadShells.liveNavigationThreadShellsAtom),
      claims: appAtomRegistry.get(captainClaimEnvironmentsAtom),
      ask: askAboutGroup,
      promote: () => sendCaptain(thread, true, m),
      move: (threads) =>
        void moveThreads(
          threads.map(({ environmentId, id }) => ({ environmentId, threadId: id })),
          { to: { environmentId: thread.environmentId, threadId: thread.id } },
          m,
        ),
    },
    m,
  );
}

const offerLink = (need: CaptainLinkNeed, m: M) => {
  const { captainEnvironmentId: source, threadEnvironmentId: target } = need;
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const label = (id: EnvironmentId) => presentations.get(id)?.entry.target.label ?? "";
  return offerCaptainLinkWithAlert(
    {
      names: { source: label(source), target: label(target) },
      machine: linkableMachines({
        environments: [...presentations].map(([environmentId, presentation]) => ({
          ...presentation,
          environmentId,
        })),
        threadEnvironmentId: source,
        links: [],
      }).find((machine) => machine.environmentId === target),
      mint: mintPairingCodeOn,
      link: async (input) => {
        const result = await runAtomCommand(
          appAtomRegistry,
          peerLinkEnvironment.link,
          { environmentId: source, input },
          // The failure cause holds the request, and with it the code; keep it out of the console.
          { reportFailure: false, reportDefect: false },
        );
        return result._tag === "Success"
          ? Result.succeed(result.value)
          : Result.fail(squashAtomCommandFailure(result));
      },
      ask: (title, message, buttons) =>
        new Promise((resolve) =>
          Dialog.alert(
            title,
            message,
            buttons.map((button, index) => ({
              text: button.title,
              ...(button.cancel ? { style: "cancel" as const } : {}),
              onPress: () => resolve(index),
            })),
            { cancelable: true, onDismiss: () => resolve(0) },
          ),
        ),
      openForm: () => {
        appAtomRegistry.set(linkDraftAtom(source), captainLinkDraft(target));
        whenRootNavigationReady(() =>
          rootNavigationRef.navigate("SettingsLinkEnvironment", { environmentId: source }),
        );
      },
    },
    m,
  );
};

const threadTitles = (threads: ReadonlyArray<ScopedThreadRef>) =>
  threads
    .flatMap(
      (ref) => appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref))?.title ?? [],
    )
    .join(", ");

const moveThreads = (threads: ReadonlyArray<ScopedThreadRef>, move: CaptainMove, m: M) => {
  const title = threadTitles(threads);
  return moveThreadsWithOneUndo(
    threads,
    move,
    {
      moves: {
        assign: ({ environmentId, threadId }, direction) =>
          runAtomCommand(
            appAtomRegistry,
            threadEnvironment.assignCaptain,
            { environmentId, input: { threadId, move: direction } },
            { reportFailure: false },
          ),
        moveLinked: (captain, thread, direction) =>
          runAtomCommand(
            appAtomRegistry,
            threadEnvironment.moveLinkedToCaptain,
            {
              environmentId: captain.environmentId,
              input: {
                captainThreadId: captain.threadId,
                environmentId: thread.environmentId,
                threadId: thread.threadId,
                move: direction,
              },
            },
            { reportFailure: false },
          ),
        offerLink: (need) => offerLink(need, m),
      },
      alert: (title, message) => Dialog.alert(title, message),
      showUndo: (notice) => showThreadUndoNotice({ ...notice, title }),
    },
    m,
  );
};

/** Moves a thread to a captain, or takes it back from the one that runs it. Both can be undone. */
export function moveThreadToCaptain(thread: ThreadRef, move: CaptainMove, m: M): Promise<void> {
  return moveThreads([{ environmentId: thread.environmentId, threadId: thread.id }], move, m);
}
