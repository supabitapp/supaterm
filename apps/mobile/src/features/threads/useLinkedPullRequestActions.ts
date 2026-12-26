import { addMessageReference } from "../../state/messageReference";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  pullRequestLinkProject,
  resolveLinkPullRequestInput,
} from "@supaterm/client-runtime/pull-request-link-input";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import { isListedThreadLineage } from "@supaterm/contracts/orchestrationV2";
import type {
  ThreadPullRequestKey,
  ThreadPullRequestLink,
} from "@supaterm/contracts/threadPullRequest";
import {
  canStartThreadPullRequestWatch,
  normalizeThreadPullRequestKey,
} from "@supaterm/client-runtime/thread-pull-requests";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import * as Clipboard from "expo-clipboard";

import * as Dialog from "../../components/ui/Dialog";
import { notifyClipboardWriteStart } from "../../lib/clipboardWriteObserver";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { MenuProps } from "../../components/ui/Menu.types";
import type { EnvironmentRuntimeState } from "../../state/remote-runtime-types";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useGT, useMessages, select } from "gt-react-native";

type MenuAction = MenuProps["actions"][number];

export function useLinkedPullRequestActions(input: {
  readonly thread: EnvironmentThreadShell | null;
  readonly project: EnvironmentProject | null;
  readonly runtime: EnvironmentRuntimeState | null;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { thread, project, runtime } = input;
  const terminology = sourceControlClients.get(project?.repositoryIdentity?.provider).changeRequest;
  const canOperate = useEnvironmentScope(
    thread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const canEdit = canOperate && runtime?.serverConfig != null;
  const canStartWatch =
    canEdit &&
    thread !== null &&
    canStartThreadPullRequestWatch(thread) &&
    isListedThreadLineage(thread.lineage);
  const link = useAtomCommand(threadEnvironment.linkPullRequest, { reportFailure: false });
  const unlink = useAtomCommand(threadEnvironment.unlinkPullRequest, { reportFailure: false });
  const watch = useAtomCommand(threadEnvironment.watchPullRequest, { reportFailure: false });

  const run = async (
    failureTitle: string,
    pending: Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    const result = await pending;
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    Dialog.alert(failureTitle, cause instanceof Error ? cause.message : gt`Try again.`);
  };

  const setLinked = (
    reference: ThreadPullRequestKey & { readonly url: string },
    linked: boolean,
  ) => {
    if (thread === null) return;
    const { environmentId, id: threadId } = thread;
    const key = normalizeThreadPullRequestKey(reference);
    void run(
      linked
        ? gt`${select({ term: changeRequestTermKind(terminology) }, { mr: "Couldn't link this merge request", cr: "Couldn't link this change request", other: "Couldn't link this pull request" })}`
        : gt`${select({ term: changeRequestTermKind(terminology) }, { mr: "Couldn't unlink this merge request", cr: "Couldn't unlink this change request", other: "Couldn't unlink this pull request" })}`,
      linked
        ? link({
            environmentId,
            input: { threadId, ...reference, ...key, source: "manual" },
          })
        : unlink({ environmentId, input: { threadId, ...key } }),
    );
  };

  const promptLink = () => {
    const term = changeRequestTermKind(terminology);
    Dialog.prompt({
      title: gt`${select(
        { term },
        {
          mr: "Link merge request",
          cr: "Link change request",
          other: "Link pull request",
        },
      )}`,
      message: gt`${select(
        { term },
        {
          mr: "Paste a merge request URL, or enter 123 / #123 for this thread's repository.",
          cr: "Paste a change request URL, or enter 123 / #123 for this thread's repository.",
          other: "Paste a pull request URL, or enter 123 / #123 for this thread's repository.",
        },
      )}`,
      placeholder: gt`${select(
        { term },
        {
          mr: "Merge request URL or #42",
          cr: "Change request URL or #42",
          other: "Pull request URL or #42",
        },
      )}`,
      initialValue: "",
      confirmText: gt({ context: "verb, confirms linking a pull request" })`Link`,
      onConfirm: (reference) => {
        const resolved = resolveLinkPullRequestInput(
          {
            reference,
            project: pullRequestLinkProject(project?.repositoryIdentity),
            hasProject: () => true,
          },
          messages,
        );
        if (resolved === null) {
          Dialog.alert(
            gt`${select(
              { term },
              {
                mr: "Couldn't link this merge request",
                cr: "Couldn't link this change request",
                other: "Couldn't link this pull request",
              },
            )}`,
            gt`${select(
              { term },
              {
                mr: "Use a merge request URL, 123, or #123.",
                cr: "Use a change request URL, 123, or #123.",
                other: "Use a pull request URL, 123, or #123.",
              },
            )}`,
          );
          return;
        }
        if ("error" in resolved) {
          Dialog.alert(
            gt`${select(
              { term },
              {
                mr: "Couldn't link this merge request",
                cr: "Couldn't link this change request",
                other: "Couldn't link this pull request",
              },
            )}`,
            resolved.error,
          );
          return;
        }
        setLinked(resolved.link, true);
      },
    });
  };

  const menuActions = (link: ThreadPullRequestLink): MenuAction[] => {
    const open = link.snapshot === null || link.snapshot.state === "open";
    const watching = link.watch !== undefined;
    return [
      ...(thread && canOperate
        ? [{ id: "add-to-message", title: gt`Add to message`, image: "plus.bubble" }]
        : []),
      { id: "copy", title: gt`Copy link`, image: "link" },
      { id: "browser", title: gt`Open in browser`, image: "safari" },
      ...((watching ? canEdit : canStartWatch) && open
        ? [
            {
              id: "watch",
              title: watching ? gt`Stop watching` : gt`Watch for changes`,
              image: watching ? "eye.slash" : "eye",
            },
          ]
        : []),
      ...(canEdit
        ? [
            {
              id: "unlink",
              title: link.source === "stack" ? gt`Dismiss from thread` : gt`Unlink from thread`,
              image: "xmark",
              attributes: { destructive: true },
            },
          ]
        : []),
    ];
  };

  const onMenuAction = (link: ThreadPullRequestLink, action: string) => {
    if (action === "add-to-message" && thread) {
      addMessageReference(scopedThreadKey(thread.environmentId, thread.id), {
        type: "link",
        url: link.url,
        title: link.snapshot?.title ?? "",
      });
      return;
    }
    if (action === "copy") {
      notifyClipboardWriteStart();
      void Clipboard.setStringAsync(link.url);
    } else if (action === "browser")
      void tryOpenExternalUrl(link.url, "pull-request").then((opened) => {
        if (!opened) {
          const term = changeRequestTermKind(
            (
              sourceControlClients.findByChangeRequestUrl(link.url) ??
              sourceControlClients.get(undefined)
            ).changeRequest,
          );
          Dialog.alert(
            gt`${select(
              { term },
              {
                mr: "Unable to open MR",
                cr: "Unable to open change request",
                other: "Unable to open PR",
              },
            )}`,
            gt`${select(
              { term },
              {
                mr: "The merge request could not be opened.",
                cr: "The change request could not be opened.",
                other: "The pull request could not be opened.",
              },
            )}`,
          );
        }
      });
    else if (action === "watch" && thread !== null)
      void run(
        gt`Couldn't change watching`,
        watch({
          environmentId: thread.environmentId,
          input: {
            threadId: thread.id,
            host: link.host,
            repository: link.repository,
            number: link.number,
            watching: link.watch === undefined,
          },
        }),
      );
    else if (action === "unlink") setLinked(link, false);
  };

  return { canLink: canEdit, terminology, promptLink, menuActions, onMenuAction };
}

export type LinkedPullRequestActions = ReturnType<typeof useLinkedPullRequestActions>;
