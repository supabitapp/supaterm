import {
  CommandId,
  MessageId,
  TurnItemId,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { repositoryGroupingKeyOf } from "@supaterm/contracts/environment";
import {
  isCompactionCommandMessage,
  isMovedThreadId,
  linkOriginIsFenced,
  ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
  type OrchestrationV2AppThread,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadHandoff,
  type OrchestrationV2TurnItem,
} from "@supaterm/contracts/orchestrationV2";
import {
  ORCHESTRATOR_MCP_TITLE_MAX_LENGTH,
  OrchestratorMcpFailure,
  type OrchestratorMcpImportedMessage,
  type OrchestratorMcpImportedSender,
  type OrchestratorMcpThreadImportInput,
  OrchestratorMcpThreadSendInput,
  OrchestratorMcpThreadSendResult,
} from "@supaterm/contracts/orchestratorMcp";
import { ThreadHandoffError } from "@supaterm/contracts/peerLink";
import type { RuntimeMode } from "@supaterm/contracts/providerPolicy";
import type { ThreadHandoffOption, ThreadHandoffProjectChoice } from "@supaterm/contracts/rpc";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Tool from "effect/ai/Tool";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { projectsWithRepository } from "@supaterm/shared/repositoryProjects";
import { sentMessageFromToolItem } from "@supaterm/shared/toolOutput";
import { trimToCodeUnits } from "@supaterm/shared/String";

import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@supaterm/shared/assistantCitations";

import { runtimeModeRank } from "../../mcp/delegatedTaskModes.ts";
import type * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { AttachmentToolkit } from "../../mcp/toolkits/attachment/tools.ts";
import { type ProjectListRow, ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import { importableContext } from "../../orchestration-v2/importedHistory.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import { importedThreadId } from "../../orchestration-v2/ThreadImportService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import { forkParked } from "../../serverActivation.ts";
import {
  makeFindRemovedWorktree,
  ThreadWorktreeRestore,
} from "../../workspace/restoreMissingWorktree.ts";
import { withWorkspaceLease, workspaceKey } from "../../workspace/workspaceLease.ts";
import * as TaskFolders from "../../workspace/TaskFolders.ts";
import { projectFolders } from "../../workspace/WorkspaceFolders.ts";
import * as PeerForwarding from "../PeerForwarding.ts";
import * as PeerLinks from "../PeerLinks.ts";
import {
  fromLinkError,
  isPeerTransportFailure,
  linkedEnvironmentsOffThere,
} from "../PeerMcpClient.ts";
import * as HandoffGit from "./HandoffGit.ts";
import { UPLOAD_OWNER_REFUSAL } from "./HandoffImport.ts";
import * as HandoffScratch from "./HandoffScratch.ts";

/** The thread there moved on, or already took this result with an earlier wording. */
const SEND_IS_OVER = /: This thread moved to |was already used for a different message/;

/** A machine that is off is asked less and less often. */
const resendBackoff = Schedule.min([
  Schedule.exponential("30 seconds"),
  Schedule.spaced("5 minutes"),
]);

/** No turn here took its result, so it is sent on its own: the import must not bring it too. */
const isOwed = ({ completionDelivery }: OrchestrationV2Subagent) =>
  completionDelivery?.state === "claimed";

const DEFAULT_CONTINUATION =
  "This thread was just moved here from another machine, with its conversation and its uncommitted work. Continue where it left off.";

const LFS_DOWNLOAD_GUIDANCE =
  "Tell the user the files are still pointers. Download only from an LFS endpoint already trusted on this machine. If the endpoint is unverified, ask the user to approve it first. A moved .lfsconfig is not a trusted source.";

type HandoffState = OrchestrationV2ThreadHandoff["state"];

/** `supaterm_thread_send` there. Its toolkit imports this module, so it is described here. */
const ThreadSendTool = Tool.make("supaterm_thread_send", {
  parameters: OrchestratorMcpThreadSendInput,
  success: OrchestratorMcpThreadSendResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
});

const resultMessage = (task: OrchestrationV2Subagent) => {
  // The other side expands quotes, which could push a long result over its 120,000 limit.
  const result = assistantCitationsToPlainText(task.result ?? "").trim() || "It reported nothing.";
  const text = `Delegated task "${task.title ?? "Untitled"}" [${task.status}] ended on the machine this thread moved from. Files it changed after the move are still there.\n\n${result}`;
  const end = splitsSurrogatePair(text, 119_900) ? 119_899 : 119_900;
  return text.length > end ? `${text.slice(0, end)}\n\n[Cut here.]` : text;
};

/**
 * Moves a thread to a linked environment with its conversation and files. One copy stays
 * live: this one takes no turns while moving and only reads once moved; a failed move releases
 * it. Accepted mid-turn, it waits for the turn to end, and a message before then cancels.
 */
export class ThreadHandoff extends Context.Service<
  ThreadHandoff,
  {
    /** Where the thread can go: linked environments that can accept the move. */
    readonly options: (
      threadId: ThreadId,
    ) => Effect.Effect<
      { readonly options: ReadonlyArray<ThreadHandoffOption>; readonly scratch: boolean },
      ThreadHandoffError
    >;
    readonly propose: (
      scope: McpInvocationContext.McpInvocationScope,
      input: {
        readonly environmentId?: EnvironmentId | undefined;
        readonly projectId?: ProjectId | undefined;
        readonly continuationPrompt?: string | undefined;
      },
    ) => Effect.Effect<
      {
        readonly environmentId?: EnvironmentId;
        readonly label?: string;
        readonly automatic?: true;
      },
      ThreadHandoffError
    >;
    readonly start: (input: {
      readonly threadId: ThreadId;
      readonly environmentId: EnvironmentId;
      readonly projectId?: ProjectId | undefined;
      readonly rememberLink?: DateTime.Utc;
      readonly turnItemId?: TurnItemId | undefined;
    }) => Effect.Effect<
      OrchestrationV2ThreadHandoff & { readonly rememberFailed?: true },
      ThreadHandoffError
    >;
    readonly cancel: (input: {
      readonly threadId: ThreadId;
      readonly turnItemId?: TurnItemId | undefined;
      readonly handoffId?: string | undefined;
      /** Lets the thread work here again although `handoffId` may also have landed there. */
      readonly release?: true | undefined;
    }) => Effect.Effect<void, ThreadHandoffError>;
    readonly adopt: (threadId: ThreadId) => Effect.Effect<void, ThreadHandoffError>;
    readonly start_: () => Effect.Effect<void, never, Scope.Scope>;
    readonly settle: (threadId: ThreadId) => Effect.Effect<void>;
  }
>()("supaterm/peer/handoff/ThreadHandoff") {}

const stillFenced = (threadId: ThreadId) =>
  isMovedThreadId(threadId)
    ? "This thread arrived over a limited link. Its user here makes it a normal thread before it can move on."
    : "This thread was started over a limited link, so it cannot move to another machine.";

const SUBAGENTS_STILL_WORK =
  "Background subagents are still working in this thread. Move it once they finish, or stop them and move it: it brings their reports and, where it can, the files they changed so far.";

const isRemoteFailure = Schema.is(OrchestratorMcpFailure);

const MAX_SUBAGENTS_CARRIED = 500;
const MAX_SUBAGENT_REPORT_CHARS = 8_000;
const MAX_SUBAGENT_REPORTS_CHARS = 150_000;
const MAX_SUBAGENT_LISTING_CHARS = 190_000;

const CONTEXT_LEFT_NOTICE =
  " Context attached to earlier messages, such as review comments and terminal excerpts, did not arrive because Supaterm on this machine is older. Ask the user for it if you need it.";

const importTitle = (title: string): string =>
  trimToCodeUnits(title, ORCHESTRATOR_MCP_TITLE_MAX_LENGTH) ||
  // One grapheme can exceed the limit, and the import refuses an empty title.
  title.trim().slice(0, ORCHESTRATOR_MCP_TITLE_MAX_LENGTH).toWellFormed().trimEnd();

/** A branch name there for a subagent's work, distinct per move and per subagent checkout. */
const movedBranch = (handoffId: string, index: number, from: string | null) => {
  const slug = (from ?? "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${HandoffGit.MOVED_BRANCH_PREFIX}${handoffId.slice(0, 8)}/${index + 1}-${slug || "subagent"}`;
};

// An older peer can omit the group, pin or message context, but must not silently lose the branches.
const refusesArgument = (failure: OrchestratorMcpFailure, name: string) =>
  failure.code === "invalid_request" &&
  /^Invalid parameters for tool 'supaterm_thread_import': Unknown arguments? (.+?)\. Accepted arguments: /
    .exec(failure.message)?.[1]
    ?.split(", ")
    .includes(`"${name}"`) === true;

// Older peers returned invalid_request for conflicts that prove the thread already landed.
const ALREADY_IMPORTED_REFUSAL = /^This handoff was already imported /;
const NOT_PENDING = "The file must be a pending upload from supaterm_attachment_prepare_upload.";

const isLegacyWorkspaceRefusal = (message: string) =>
  message === UPLOAD_OWNER_REFUSAL ||
  message === "The upload was not found. Upload it again." ||
  message === NOT_PENDING ||
  message === "The No project folder could not be unpacked safely." ||
  message ===
    "The destination cannot preserve all file names in this folder. Check for names that differ only by case." ||
  message ===
    "This checkout lacks the commits the handoff builds on, even after fetching. Push the branch where it came from, then hand off again." ||
  message.endsWith(
    " is checked out in another worktree here and differs. Switch that checkout off it, then hand off again.",
  ) ||
  message.endsWith(
    " here has commits the handed-off work lacks. Reconcile the branches, then hand off again.",
  );

/** A refusal the other machine repeats on every retry until the link or the project there changes. */
const refusesConfirmation = (failure: OrchestratorMcpFailure) =>
  failure.code === "capability_denied" ||
  failure.code === "invalid_request" ||
  failure.code === "runtime_mode_escalation_denied" ||
  failure.message === linkedEnvironmentsOffThere.message ||
  ALREADY_IMPORTED_REFUSAL.test(failure.message);

const fromRemote = (cause: OrchestratorMcpFailure) =>
  new ThreadHandoffError({
    reason: "failed",
    message: refusesArgument(cause, "scratch")
      ? "Update Supaterm on the other machine before moving a No project thread."
      : refusesArgument(cause, "subagentBranches")
        ? "Update Supaterm on the other machine before moving a thread with subagent branches."
        : // A lost transport's message ends in retry advice for an agent; a user reads this one.
          isPeerTransportFailure(cause)
          ? cause.diagnosis
          : cause.message,
    cause,
  });

/** The error as an agent hears it: a lost transport also says whether to retry. */
const messageForAgent = ({ message, cause }: ThreadHandoffError) =>
  isPeerTransportFailure(cause) ? cause.message : message;

const checkoutReport = (moved: HandoffGit.HandoffExtra | undefined) => {
  if (moved === undefined) return undefined;
  if (moved.pushedCommit) return `Its work is on the remote at commit ${moved.pushedCommit}.`;
  if (moved.left) return `The work in its own checkout stayed on that machine. ${moved.left}`;
  if (moved.commit === null) return undefined;
  const where = `The work from its own checkout is here as the branch ${moved.branch}`;
  if (moved.separateIndex) {
    return `${where}. Its last commit holds the working tree and its parent holds the staged version.`;
  }
  return moved.uncommitted
    ? `${where}, whose last commit holds what was uncommitted when the thread moved.`
    : `${where}.`;
};

// History selection keeps or drops whole messages. Keep the branch inventory newest
// and split on report boundaries so long reports cannot crowd out every other one.
const reportMessages = (summary: string, sections: ReadonlyArray<string>) => {
  const reports = [summary];
  let bytes = Buffer.byteLength(JSON.stringify(summary));
  for (const section of sections) {
    const size = Buffer.byteLength(JSON.stringify(section)) + 4;
    if (bytes + size > 12_000) {
      reports.push(section);
      bytes = size;
    } else {
      reports[reports.length - 1] += `\n\n${section}`;
      bytes += size;
    }
  }
  return reports;
};

type MoveDestination = Pick<OrchestrationV2ThreadHandoff, "environmentId" | "label">;

const make = Effect.gen(function* () {
  const handoffs = yield* Scope.Scope;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectService.ProjectService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const repositoryIdentities = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const crypto = yield* Digest.Digest;
  const forwarding = yield* PeerForwarding.PeerForwarding;
  const links = yield* PeerLinks.PeerLinks;
  const git = yield* HandoffGit.HandoffGit;
  const taskFolders = yield* TaskFolders.TaskFolders;
  const findRemovedWorktree = yield* makeFindRemovedWorktree();
  const worktreeRestore = yield* ThreadWorktreeRestore;
  const httpClient = yield* HttpClient.HttpClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const hereId = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );

  const scopeFor = (thread: {
    readonly id: ThreadId;
    readonly providerInstanceId: string;
  }): McpInvocationContext.McpThreadInvocationScope => ({
    environmentId: hereId,
    requestNamespace: `handoff:${thread.id}`,
    thread: {
      threadId: thread.id,
      providerSessionId: `handoff:${thread.id}`,
      providerInstanceId: thread.providerInstanceId as never,
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 0,
  });

  const setHandoff = (
    threadId: ThreadId,
    expected: HandoffState | null,
    handoff: OrchestrationV2ThreadHandoff | null,
    step: string,
    clearing?: string,
    acceptRequestId?: TurnItemId,
  ) =>
    threads
      .dispatch({
        type: "thread.handoff.update",
        commandId: CommandId.make(
          `command:handoff:${threadId}:${handoff?.handoffId ?? clearing ?? "clear"}:${step}`,
        ),
        threadId,
        expected,
        handoff,
        ...(acceptRequestId === undefined ? {} : { acceptRequestId }),
      })
      .pipe(
        Effect.asVoid,
        Effect.mapError(
          (error) => new ThreadHandoffError({ reason: "refused", message: error.message }),
        ),
      );

  const failMove = Effect.fnUntraced(function* (
    threadId: ThreadId,
    expected: HandoffState,
    failed: Extract<OrchestrationV2ThreadHandoff, { readonly state: "failed" }>,
    agentError = failed.lastError,
  ) {
    yield* setHandoff(threadId, expected, failed, "failed");
    yield* Effect.gen(function* () {
      const records = yield* threads.getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["handoff_request"],
        messageRoles: [],
      });
      const asked = records.turnItems.some(
        (item) =>
          item.type === "handoff_request" &&
          item.acceptedHandoffId === failed.handoffId &&
          item.failure !== undefined,
      );
      if (!asked || records.thread.archivedAt !== null || records.thread.deletedAt !== null) {
        return;
      }
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`command:handoff:${threadId}:${failed.handoffId}:tell-agent`),
        threadId,
        messageId: MessageId.make(`message:handoff-failed:${failed.handoffId}`),
        text: `Moving this thread to ${failed.label} failed: ${agentError} The thread stays here.`,
        notification: {
          source: { kind: "background_task" },
          outcome: "failed",
          summary: `Could not move to ${failed.label}`,
          machine: failed.label,
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      });
    }).pipe(Effect.ignoreCause({ log: true }));
  });

  const modeWithinLink = (environmentId: EnvironmentId, mode: RuntimeMode) =>
    links.get(environmentId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
      Effect.map((link) =>
        link === undefined ||
        link.access === "read-only" ||
        runtimeModeRank(mode) <= runtimeModeRank(link.access)
          ? mode
          : link.access,
      ),
    );

  const inspectRemoteProject = Effect.fn("ThreadHandoff.inspectRemoteProject")(function* (
    scope: McpInvocationContext.McpThreadInvocationScope,
    environmentId: EnvironmentId,
    projectId: ProjectId,
  ) {
    const here = yield* projects.getById(projectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    const identity =
      here === undefined
        ? null
        : yield* repositoryIdentities
            .resolve(here.workspaceRoot)
            .pipe(Effect.orElseSucceed(() => null));
    if (identity === null) {
      return {
        projectId: null,
        projectSelectionRequired: true,
        reason: "Choose the destination project for this thread.",
      } as const;
    }
    const rowsById = new Map<ProjectId, ProjectListRow>();
    let cursor: number | null = 0;
    while (cursor !== null) {
      const page: {
        readonly projects: ReadonlyArray<ProjectListRow>;
        readonly nextCursor: number | null;
      } = yield* forwarding
        .call(scope, ProjectToolkit.tools.supaterm_project_list, environmentId, {
          limit: 100,
          cursor,
        })
        .pipe(Effect.mapError(fromRemote));
      for (const row of page.projects) rowsById.set(row.id, row);
      cursor = page.nextCursor;
    }
    const matches = projectsWithRepository([...rowsById.values()], identity).map(
      ({ id, title, workspaceRoot }): ThreadHandoffProjectChoice => ({ id, title, workspaceRoot }),
    );
    if (matches.length === 1) return { projectId: matches[0]!.id, reason: null } as const;
    return {
      projectId: null,
      projectSelectionRequired: true,
      reason:
        matches.length === 0
          ? `No project there has this repository (${repositoryGroupingKeyOf(identity)}). Add it there first.`
          : `Several projects there have this repository; pick one: ${matches.map((p) => p.title).join(", ")}.`,
      ...(matches.length > 1 ? { projectChoices: matches } : {}),
    } as const;
  });

  /** A scratch folder that has become a Git checkout still moves with its history. */
  const remoteProject = Effect.fn("ThreadHandoff.remoteProject")(function* (
    scope: McpInvocationContext.McpThreadInvocationScope,
    environmentId: EnvironmentId,
    thread: OrchestrationV2AppThread,
    requested: ProjectId | undefined,
  ) {
    if (
      thread.worktreePath !== null &&
      (yield* managedFolders.isScratchProject(thread.projectId)) &&
      !(yield* git.canPack(thread.worktreePath))
    )
      return undefined;
    if (requested !== undefined) return requested;
    const match = yield* inspectRemoteProject(scope, environmentId, thread.projectId);
    if (match.projectId !== null) return match.projectId;
    return yield* new ThreadHandoffError({ reason: "project_required", message: match.reason });
  });

  /** The thread's subagents, newest last, each with the thread it ran in. */
  const subagentsOf = Effect.fn("ThreadHandoff.subagentsOf")(function* (threadId: ThreadId) {
    const { subagents } = yield* threads.getThreadRecords(threadId, ["subagents"]).pipe(
      Effect.mapError(
        (cause) =>
          new ThreadHandoffError({
            reason: "failed",
            message: "The thread's subagents could not be read.",
            cause,
          }),
      ),
    );
    const listed = yield* Effect.forEach(
      subagents.slice(-MAX_SUBAGENTS_CARRIED),
      (subagent) =>
        (subagent.childThreadId === null
          ? Effect.undefined
          : threads
              .getThreadRecords(
                subagent.childThreadId,
                subagent.result?.trim() ? [] : ["messages"],
                {
                  messageRoles: ["assistant"],
                  recentMessageLimit: 1,
                },
              )
              .pipe(Effect.orElseSucceed(() => undefined))
        ).pipe(
          Effect.map((records) => ({
            subagent,
            child: records?.thread,
            last: records?.messages?.at(-1)?.text.trim().slice(0, MAX_SUBAGENT_REPORT_CHARS),
          })),
        ),
      { concurrency: 8 },
    );
    return { listed, unlisted: subagents.length - listed.length };
  });

  /**
   * What the thread's subagents were asked and last reported, and where the work from their
   * own checkouts is now. They stay here, and the agent that continues there cannot ask this
   * machine for them.
   */
  const subagentReports = (
    { listed, unlisted }: Effect.Success<ReturnType<typeof subagentsOf>>,
    extras: ReadonlyArray<HandoffGit.HandoffExtra>,
  ) => {
    if (listed.length === 0 && extras.length === 0) return [];
    const work = new Map(extras.map((extra) => [extra.cwd, extra]));
    let budget = MAX_SUBAGENT_REPORTS_CHARS;
    let listing = 0;
    let unfit = 0;
    const sections: Array<string> = [];
    // Newest first: when there are too many to carry in full, the older ones keep one line.
    for (const { subagent, child, last } of listed.toReversed()) {
      const moved = child?.worktreePath == null ? undefined : work.get(child.worktreePath);
      const owed = isOwed(subagent);
      const heading = `${(subagent.title ?? child?.title ?? "Subagent").slice(0, 200)} (${owed ? "running" : subagent.status})`;
      const where = checkoutReport(moved);
      const task = subagent.prompt.trim();
      const said =
        (!owed && subagent.result?.trim()) ||
        last ||
        subagent.progress?.trim() ||
        "It reported nothing.";
      const section =
        budget > 0
          ? [
              `## ${heading}`,
              `Task: ${task.slice(0, 2_000)}`,
              ...(where === undefined ? [] : [where]),
              said.slice(0, MAX_SUBAGENT_REPORT_CHARS),
            ].join("\n\n")
          : [`- ${heading}`, `Task: ${task.slice(0, 100)}`, `Report: ${said.slice(0, 160)}`, where]
              .filter(Boolean)
              .join(" ")
              .replace(/\s+/g, " ");
      if (listing + section.length > MAX_SUBAGENT_LISTING_CHARS) {
        unfit++;
        continue;
      }
      budget -= section.length;
      listing += section.length + 2;
      sections.push(section);
    }
    const branches = extras.flatMap((extra) =>
      extra.commit === null ? [] : [extra.branch + (extra.lfs ? " (Git LFS pointers)" : "")],
    );
    const missing = extras.flatMap((extra) =>
      extra.cwd === undefined && extra.left ? [`${extra.branch} stayed behind. ${extra.left}`] : [],
    );
    const names = branches.join(", ");
    const summary = [
      "Subagents this thread started before it moved stayed on the source machine. Their reports are in the imported conversation.",
      ...(names
        ? [
            names.length <= 4_000
              ? `Branches carried by this move: ${names}.`
              : `This move carried ${branches.length} branches. List them with git branch --list 'supaterm/moved/*'.`,
          ]
        : []),
      ...(missing.length
        ? [`${missing.length} previously carried branches did not move this time.`]
        : []),
      ...(unlisted + unfit > 0 ? [`${unlisted + unfit} earlier subagents are not listed.`] : []),
    ].join("\n\n");
    const inventory = names.length > 4_000 ? branches.map((branch) => `- ${branch}`) : [];
    return reportMessages(summary, [...sections, ...missing, ...inventory]);
  };

  const senderFor = Effect.fnUntraced(function* (
    item: Extract<OrchestrationV2TurnItem, { readonly type: "user_message" }>,
    destination: MoveDestination,
    titles: Map<ThreadId, string>,
  ) {
    const { createdBy, creationSource, scheduledTaskId, senderThreadId } = item;
    if (createdBy === "user" && scheduledTaskId === undefined) return undefined;
    let from = item.linkedSender;
    if (from === undefined && senderThreadId !== undefined) {
      let title = titles.get(senderThreadId);
      if (title === undefined) {
        const shell = yield* threads
          .getThreadShell(senderThreadId)
          .pipe(Effect.orElseSucceed(() => null));
        title = shell?.title ?? "";
        titles.set(senderThreadId, title);
      }
      from = { environmentId: hereId, threadId: senderThreadId, title };
    }
    const sender: OrchestratorMcpImportedSender = {
      createdBy,
      creationSource,
      ...(scheduledTaskId === undefined ? {} : { scheduledTaskId }),
      ...(from === undefined
        ? {}
        : from.environmentId === destination.environmentId
          ? { senderThreadId: from.threadId }
          : { linkedSender: { ...from, receiverLabel: destination.label } }),
    };
    return sender;
  });

  /** The conversation the thread shows: with what a fork inherits, without what was rewound. */
  const shownMessages = Effect.fn("ThreadHandoff.shownMessages")(function* (
    { id: threadId, captain, captainEndedAt }: OrchestrationV2AppThread,
    destination: MoveDestination,
  ) {
    const newestFirst: Array<OrchestratorMcpImportedMessage> = [];
    const titles = new Map<ThreadId, string>();
    const promotedAtMs = captain == null ? Infinity : Date.parse(captain.promotedAt);
    let beforePosition = Number.POSITIVE_INFINITY;
    while (newestFirst.length < 2_000) {
      const page = yield* threads.getTimelinePage(threadId, {
        // What a captain told the user sits in its tool calls.
        view: captain == null && captainEndedAt == null ? "messages" : "activity",
        beforePosition,
        limit: 2_000,
      });
      for (const { item } of page.items.toReversed()) {
        const startedAt = item.startedAt ?? item.updatedAt;
        if (item.type === "dynamic_tool" && item.status === "completed") {
          const text = sentMessageFromToolItem(item);
          if (text !== undefined)
            newestFirst.push({
              role: "assistant",
              text,
              createdAt: DateTime.formatIso(startedAt),
            });
          continue;
        }
        // The user never saw a captain's own text, nor what woke it.
        if (
          DateTime.toEpochMillis(startedAt) >= promotedAtMs &&
          !(item.type === "user_message" && item.createdBy === "user")
        )
          continue;
        if (
          (item.type !== "user_message" && item.type !== "assistant_message") ||
          (item.type === "assistant_message" && item.streaming) ||
          item.text.trim() === ""
        )
          continue;
        const context = item.type === "user_message" ? importableContext(item.context) : undefined;
        const sender =
          item.type === "user_message" ? yield* senderFor(item, destination, titles) : undefined;
        newestFirst.push({
          role: item.type === "user_message" ? ("user" as const) : ("assistant" as const),
          text: item.text.slice(0, 200_000),
          createdAt: DateTime.formatIso(startedAt),
          ...(context ? { context } : {}),
          ...(sender ? { sender } : {}),
        });
      }
      if (!page.hasEarlier) break;
      beforePosition = page.items[0]!.position;
    }
    return newestFirst;
  });

  /** Picks the messages a move carries. Without context, its room goes to older messages. */
  const conversation = (
    thread: OrchestrationV2AppThread,
    destination: MoveDestination,
    reports: ReadonlyArray<string>,
  ) =>
    shownMessages(thread, destination).pipe(
      Effect.zipWith(DateTime.now, (items, now) => (withContext: boolean) => {
        const chunks: Array<OrchestratorMcpImportedMessage> = reports.map((text) => ({
          role: "assistant",
          text,
          createdAt: DateTime.formatIso(now),
        }));
        const sizeOf = (message: OrchestratorMcpImportedMessage) =>
          Buffer.byteLength(JSON.stringify(message)) + 1;
        let room = 4 * 1024 * 1024 - chunks.reduce((sum, message) => sum + sizeOf(message), 0);
        const held = new Set<OrchestratorMcpImportedMessage>();
        if (items.some((item) => item.sender !== undefined)) {
          const typed = (item: OrchestratorMcpImportedMessage) =>
            item.role === "user" && item.sender === undefined && !isCompactionCommandMessage(item);
          for (const item of [items.find(typed), items.findLast(typed)]) {
            if (item === undefined || held.has(item)) continue;
            held.add(item);
            const { context: _context, ...textOnly } = item;
            room -= sizeOf(textOnly);
          }
        }
        let slots = 2_000 - chunks.length - held.size;
        let full = false;
        // Newest first, so recent context outlasts old messages. The cap keeps it from
        // taking the whole conversation's place.
        let contextRoom = 2 * 1024 * 1024;
        const messages: Array<OrchestratorMcpImportedMessage> = [];
        for (const item of items) {
          if (full && !held.has(item)) continue;
          const { context, ...textOnly } = item;
          const textBytes = sizeOf(textOnly);
          if (!held.has(item)) {
            full = slots === 0 || textBytes > room;
            if (full) continue;
            slots -= 1;
            room -= textBytes;
          }
          const contextBytes = context === undefined ? 0 : sizeOf(item) - textBytes;
          if (!withContext || contextBytes > Math.min(room, contextRoom)) {
            messages.push(textOnly);
            continue;
          }
          room -= contextBytes;
          contextRoom -= contextBytes;
          messages.push(item);
        }
        if (chunks.length > 0) {
          // Both import budgets favor recent messages. Keep the last exchange after the reports.
          const user = messages.findIndex((message) => message.role === "user");
          const assistant = messages.findIndex((message) => message.role === "assistant");
          messages.splice(Math.max(user, assistant) + 1, 0, ...chunks);
        }
        return messages.reverse();
      }),
      Effect.mapError(
        (cause) =>
          new ThreadHandoffError({
            reason: "failed",
            message: "The conversation could not be read.",
            cause,
          }),
      ),
    );

  const upload = Effect.fn("ThreadHandoff.upload")(function* (
    scope: McpInvocationContext.McpThreadInvocationScope,
    handoff: Departing,
    packed: Pick<HandoffGit.HandoffPackage, "bundlePath" | "bundleBytes"> & {
      readonly snapshot?: string;
    },
    beforeSend?: (attachmentId: string) => Effect.Effect<void, ThreadHandoffError>,
  ) {
    const { environmentId, automaticLink } = handoff;
    const generation = automaticLink === undefined ? undefined : { linkedAt: automaticLink };
    const resolved = yield* links
      .resolve(environmentId, generation)
      .pipe(Effect.mapError((error) => fromRemote(fromLinkError(error))));
    const bundle = yield* fileSystem.readFile(packed.bundlePath).pipe(
      Effect.mapError(
        (cause) =>
          new ThreadHandoffError({
            reason: "failed",
            message: "The bundle could not be read.",
            cause,
          }),
      ),
    );
    if (bundle.byteLength !== packed.bundleBytes) {
      return yield* new ThreadHandoffError({
        reason: "failed",
        message: "The bundle changed before it could be uploaded.",
      });
    }
    const { bytes, name, mimeType } =
      packed.snapshot === undefined
        ? yield* HandoffScratch.forUpload(bundle, resolved.capabilities.scratchHandoffGzip === true)
        : {
            bytes: bundle,
            name: `${packed.snapshot.slice(0, 12)}.bundle`,
            mimeType: "application/x-git-bundle",
          };
    const prepared = yield* forwarding
      .call(
        scope,
        AttachmentToolkit.tools.supaterm_attachment_prepare_upload,
        environmentId,
        { upload: { type: "file", name, mimeType, sizeBytes: bytes.byteLength } },
        generation,
      )
      .pipe(Effect.mapError(fromRemote));
    if (beforeSend) yield* beforeSend(prepared.attachmentId);
    const response = yield* httpClient
      .execute(
        HttpClientRequest.post(`${resolved.url}${prepared.relativeUrl}`).pipe(
          HttpClientRequest.setBody(HttpBody.uint8Array(bytes, mimeType)),
        ),
      )
      .pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line supaterm/require-error-cause -- the request error names the signed upload URL
            new ThreadHandoffError({
              reason: "failed",
              message: "The linked environment stopped answering mid-upload.",
            }),
        ),
      );
    if (response.status !== 204) {
      const detail = (yield* response.text.pipe(Effect.orElseSucceed(() => ""))).trim();
      return yield* new ThreadHandoffError({
        reason: "failed",
        message: `The linked environment refused the upload (HTTP ${response.status})${
          detail === "" ? "." : `: ${detail.slice(0, 300)}`
        }`,
      });
    }
    return prepared.attachmentId;
  });

  type Departing = Extract<OrchestrationV2ThreadHandoff, { state: "departing" }>;
  // Subagent snapshot commits belong to a particular upload. Repacking can change their ids.
  interface Recovery {
    readonly handoffId: string;
    upload?: {
      readonly bundle: NonNullable<Departing["sentBundle"]>;
      readonly extras: ReadonlyArray<HandoffGit.HandoffExtra>;
      readonly lfs: boolean;
    };
  }
  const recovering = new Map<ThreadId, Recovery>();

  /** Set while a move runs, so releasing it can stop the attempt and wait for it to end. */
  interface RunningMove {
    attempt?: Fiber.Fiber<unknown>;
    readonly ended: Deferred.Deferred<void>;
  }
  const departing = new Map<string, RunningMove>();
  const released = new Set<string>();
  const releasedMove = () =>
    new ThreadHandoffError({ reason: "refused", message: "The move was released." });

  /** Why the last retry could not confirm the import, in words for the user. */
  const blockedReason = (handoff: Departing, failure: ThreadHandoffError) =>
    links.resolve(handoff.environmentId).pipe(
      Effect.match({
        onSuccess: () =>
          isRemoteFailure(failure.cause) && !refusesConfirmation(failure.cause)
            ? `${handoff.label} did not confirm whether the thread arrived.`
            : failure.message,
        onFailure: (error) =>
          error.reason === "unknown_link"
            ? `This machine is no longer linked to ${handoff.label}.`
            : error.message,
      }),
    );

  const recordBlocked = Effect.fn("ThreadHandoff.recordBlocked")(
    function* (threadId: ThreadId, handoffId: string, lastError: string) {
      const { thread } = yield* threads.getThreadRecords(threadId, []);
      const current = thread.handoff;
      if (
        current?.state !== "departing" ||
        current.handoffId !== handoffId ||
        current.lastError === lastError
      )
        return;
      yield* setHandoff(
        threadId,
        "departing",
        { ...current, lastError },
        `retry:${yield* random.uuidV4()}`,
      );
    },
    Effect.ignore({ log: "Warn" }),
  );

  /** The move itself, from `departing`: package, send, import, then mark departed. */
  const departOnce = Effect.fn("ThreadHandoff.depart")(function* (
    thread: OrchestrationV2AppThread,
    handoff: Departing,
    running: RunningMove,
  ) {
    const threadId = thread.id;
    const previous = recovering.get(threadId);
    const recovery: Recovery =
      previous?.handoffId === handoff.handoffId ? previous : { handoffId: handoff.handoffId };
    const stopRecovering = () => {
      if (recovering.get(threadId) === recovery) recovering.delete(threadId);
    };
    let uncertain = handoff.confirmingImport === true;
    // An earlier send got no answer, so the thread may already be there.
    let mayHaveLanded = uncertain;
    if (uncertain) recovering.set(threadId, recovery);
    const scope = scopeFor(thread);
    let replaceBundle = false;
    const attempt = Effect.gen(function* () {
      const projectId =
        handoff.sentScratch !== undefined
          ? undefined
          : (handoff.projectId ??
            (yield* remoteProject(scope, handoff.environmentId, thread, undefined)));
      const project = yield* projects.getById(thread.projectId).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.orElseSucceed(() => undefined),
      );
      const cwd = thread.worktreePath ?? project?.workspaceRoot;
      // The other repositories the thread works in: its task folder's worktrees, or the
      // project's folders when it runs in the project folder itself. A retry confirming an
      // import skips them: the attempt that sent it already found them clean.
      const taskFolder =
        projectId === undefined || thread.worktreePath === null || handoff.confirmingImport === true
          ? null
          : yield* taskFolders
              .find(thread.worktreePath)
              .pipe(
                Effect.mapError(
                  (error) => new ThreadHandoffError({ reason: "refused", message: error.message }),
                ),
              );
      const trackedFolders =
        projectId === undefined || handoff.confirmingImport === true
          ? []
          : taskFolder !== null
            ? taskFolder.repositories.map(({ worktreePath, name }) => ({
                path: worktreePath,
                name,
              }))
            : project !== undefined && cwd === project.workspaceRoot
              ? yield* projectFolders({
                  workspaceRoot: project.workspaceRoot,
                  trackedFolders: project.trackedFolders ?? [],
                }).pipe(
                  Effect.provideService(FileSystem.FileSystem, fileSystem),
                  Effect.provideService(Path.Path, path),
                )
              : [];
      const tempDir = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "supaterm-handoff-" })
        .pipe(
          Effect.mapError(
            (cause) =>
              new ThreadHandoffError({
                reason: "failed",
                message: "No temp space for the move.",
                cause,
              }),
          ),
        );
      const subagents = yield* subagentsOf(threadId);
      const checkouts = new Map<string, string>();
      for (const { child } of subagents.listed.toReversed()) {
        if (
          child?.worktreePath != null &&
          child.worktreePath !== cwd &&
          !checkouts.has(child.worktreePath)
        ) {
          checkouts.set(
            child.worktreePath,
            movedBranch(handoff.handoffId, checkouts.size, child.branch),
          );
        }
      }
      const requested = [
        ...(thread.movedSubagentBranches ?? []).map((branch) => ({ branch })),
        ...[...checkouts].map(([cwd, branch]) => ({ cwd, branch })),
      ];
      // The saved bundle can outlive its checkout. Only extra branches need commit ids
      // missing from the saved state. Confirm those moves before rebuilding their bundle.
      const saved = replaceBundle || recovery.upload ? undefined : handoff.sentBundle;
      const confirmOnly = saved !== undefined && requested.length > 0;
      let scratch = handoff.sentScratch;
      const uploadScratch = Effect.gen(function* () {
        if (!project) {
          return yield* new ThreadHandoffError({
            reason: "refused",
            message: "The No project folder is unavailable.",
          });
        }
        const archive = yield* HandoffScratch.pack(
          project.workspaceRoot,
          thread.worktreePath,
          tempDir,
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        );
        // Remember a replacement before POST. Shutdown can lose the reply to a stored archive.
        return yield* upload(
          scope,
          handoff,
          archive,
          scratch === undefined
            ? undefined
            : (sentScratch) =>
                setHandoff(
                  threadId,
                  "departing",
                  { ...handoff, confirmingImport: true, sentScratch },
                  `replace-scratch:${sentScratch}`,
                ).pipe(Effect.uninterruptible),
        );
      });
      if (projectId === undefined && scratch === undefined) {
        scratch = yield* uploadScratch;
      }
      if (replaceBundle && cwd === undefined) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "The checkout for this move is unavailable.",
        });
      }
      const packed =
        projectId === undefined || cwd === undefined || saved || recovery.upload
          ? undefined
          : yield* git
              .pack({
                cwd,
                handoffId: handoff.handoffId,
                outDir: tempDir,
                trackedFolders,
                extras: requested,
              })
              .pipe(
                (pack) =>
                  thread.worktreePath !== null &&
                  thread.branch !== null &&
                  !handoff.confirmingImport
                    ? withWorkspaceLease(
                        cwd,
                        worktreeRestore.restoreLeased(thread).pipe(Effect.andThen(pack)),
                      )
                    : pack,
                Effect.mapError(
                  (cause) =>
                    new ThreadHandoffError({ reason: "refused", message: cause.message, cause }),
                ),
              );
      if (packed !== undefined) {
        if (replaceBundle) uncertain = true;
        const attachmentId = yield* upload(scope, handoff, packed);
        const { branch, tip, snapshot, extras, lfs } = packed;
        recovery.upload = { bundle: { attachmentId, branch, tip, snapshot }, extras, lfs };
      }
      // Save a reusable replacement before import, even on a retry of a failed state write.
      // Bundles with extra branches still need their in-memory snapshot ids.
      if (
        handoff.confirmingImport &&
        recovery.upload?.extras.length === 0 &&
        recovery.upload.bundle.attachmentId !== handoff.sentBundle?.attachmentId
      ) {
        yield* setHandoff(
          threadId,
          "departing",
          { ...handoff, sentBundle: recovery.upload.bundle },
          `replace-bundle:${recovery.upload.bundle.attachmentId}`,
        ).pipe(Effect.uninterruptible);
      }
      const bundle =
        recovery.upload?.bundle ??
        (confirmOnly ? { ...saved, attachmentId: "confirm-only" } : saved);
      const extras = recovery.upload?.extras ?? [];
      const subagentBranches = extras.flatMap(({ branch, commit }) =>
        commit === null ? [] : [{ branch, commit }],
      );
      const continuation =
        handoff.continuationPrompt ??
        (bundle === undefined && scratch === undefined
          ? "This thread was moved here with its conversation. Continue where it left off."
          : DEFAULT_CONTINUATION);
      const lfsNotice = saved
        ? ` If the moved checkout or its subagent branches contain Git LFS pointers, follow this guidance. ${LFS_DOWNLOAD_GUIDANCE}`
        : recovery.upload?.lfs
          ? ` Git LFS files in this checkout arrived as pointers. ${LFS_DOWNLOAD_GUIDANCE}`
          : extras.some((extra) => extra.commit !== null && extra.lfs)
            ? ` Some moved subagent branches contain Git LFS pointers. ${LFS_DOWNLOAD_GUIDANCE}`
            : "";
      const promptWith = (notice: string) =>
        continuation.slice(0, 120_000 - notice.length) + notice;
      const messagesToMove = yield* conversation(
        thread,
        handoff,
        subagentReports(subagents, extras),
      );
      const importArgs = {
        source: {
          environmentId: hereId,
          threadId,
          handoffId: handoff.handoffId,
        },
        ...(scratch === undefined ? { projectId } : {}),
        title: importTitle(thread.title),
        modelSelection: thread.modelSelection,
        runtimeMode: yield* modeWithinLink(handoff.environmentId, thread.runtimeMode),
        messages: messagesToMove(true),
        continuationPrompt: promptWith(lfsNotice),
        ...(subagentBranches.length === 0 ? {} : { subagentBranches }),
        ...(bundle === undefined ? {} : { bundle }),
      };
      const optional: Pick<OrchestratorMcpThreadImportInput, "group" | "pin" | "messageContext"> = {
        ...(thread.group ? { group: thread.group } : {}),
        ...(thread.pinnedAt
          ? { pin: { pinnedAt: thread.pinnedAt, orderKey: thread.pinOrderKey ?? null } }
          : {}),
        ...(importArgs.messages.some((message) => message.context) ? { messageContext: true } : {}),
      };
      const importWith = (args: typeof importArgs & typeof optional) =>
        Effect.suspend(() =>
          forwarding.call(
            scope,
            ProjectToolkit.tools.supaterm_thread_import,
            handoff.environmentId,
            scratch === undefined ? args : { ...args, scratch },
            handoff.automaticLink === undefined ? undefined : { linkedAt: handoff.automaticLink },
          ),
        );
      const sendImport = importWith({ ...importArgs, ...optional }).pipe(
        Effect.catchIf(
          (error) =>
            (refusesArgument(error, "group") ||
              refusesArgument(error, "pin") ||
              refusesArgument(error, "messageContext")) &&
            !refusesArgument(error, "subagentBranches"),
          (error) => {
            const { group, pin, messageContext } = optional;
            return importWith({
              ...importArgs,
              ...(group && !refusesArgument(error, "group") ? { group } : {}),
              ...(pin && !refusesArgument(error, "pin") ? { pin } : {}),
              ...(refusesArgument(error, "messageContext")
                ? {
                    messages: messagesToMove(false),
                    continuationPrompt: promptWith(lfsNotice + CONTEXT_LEFT_NOTICE),
                  }
                : messageContext
                  ? { messageContext }
                  : {}),
            });
          },
        ),
      );
      // Older importers treated a failed shell lookup as absence. Their workspace
      // refusals need an independent read of this exact move before releasing the source.
      const importThere = sendImport.pipe(
        Effect.catchIf(
          (failure) =>
            mayHaveLanded &&
            failure.code === "invalid_request" &&
            !ALREADY_IMPORTED_REFUSAL.test(failure.message),
          (failure) =>
            Effect.gen(function* () {
              // Git and submodule failures have variable messages. A non-pending id
              // can confirm an import but cannot prepare a new checkout.
              if (!isLegacyWorkspaceRefusal(failure.message)) {
                if (!bundle) return yield* failure;
                const probe = yield* Effect.result(
                  importWith({
                    ...importArgs,
                    bundle: { ...bundle, attachmentId: "confirm-only" },
                  }),
                );
                if (probe._tag === "Success") return probe.success;
                if (
                  probe.failure.code !== "invalid_request" ||
                  probe.failure.message !== NOT_PENDING
                )
                  return yield* failure;
              }
              const id = yield* importedThreadId(crypto, importArgs.source);
              const read = yield* Effect.result(
                forwarding.readThread(scope, handoff.environmentId, {
                  threadId: id,
                  limit: 1,
                  runLimit: 1,
                }),
              );
              const missing =
                read._tag === "Failure" &&
                read.failure.code === "thread_not_found" &&
                read.failure.message === `Thread ${id} is no longer available.`;
              return yield* new OrchestratorMcpFailure({
                code: missing ? "thread_not_found" : "orchestration_error",
                message: failure.message,
              });
            }),
        ),
      );
      // Persist the fence before sending an import whose reply may be lost.
      if (handoff.confirmingImport !== true) {
        yield* setHandoff(
          threadId,
          "departing",
          {
            ...handoff,
            confirmingImport: true,
            ...(bundle === undefined ? {} : { sentBundle: bundle }),
            ...(scratch === undefined ? {} : { sentScratch: scratch }),
          },
          "confirming-import",
        ).pipe(
          Effect.tap(() => Effect.sync(() => recovering.set(threadId, recovery))),
          Effect.uninterruptible,
        );
      }
      const sendOrResend = Effect.gen(function* () {
        const first = yield* Effect.result(importThere);
        if (first._tag === "Success" || first.failure.code !== "orchestration_error") return first;
        mayHaveLanded = true;
        const second = yield* Effect.result(importThere);
        return second._tag === "Failure" && second.failure.code === "orchestration_error"
          ? first
          : second;
      });
      let reply = yield* sendOrResend;
      // The receiver forgets pending upload owners on restart. A lost reply alone
      // must still confirm the saved upload, even when the source folder is gone.
      if (
        scratch !== undefined &&
        reply._tag === "Failure" &&
        (reply.failure.code === "invalid_request" || reply.failure.code === "thread_not_found") &&
        reply.failure.message === UPLOAD_OWNER_REFUSAL
      ) {
        // The replacement command is durable even if its import reply never arrived.
        const replaced = yield* receipts
          .getByCommandId(
            CommandId.make(
              `command:handoff:${threadId}:${handoff.handoffId}:replace-scratch:${scratch}`,
            ),
          )
          .pipe(
            Effect.mapError(
              (cause) =>
                new ThreadHandoffError({ reason: "failed", message: cause.message, cause }),
            ),
          );
        const missing = reply.failure.code === "thread_not_found";
        if (Option.isSome(replaced)) {
          uncertain = !missing;
          return yield* fromRemote(reply.failure);
        }
        const replacement = yield* Effect.result(uploadScratch);
        if (replacement._tag === "Failure") {
          uncertain = mayHaveLanded && !missing;
          return yield* replacement.failure;
        }
        scratch = replacement.success;
        reply = yield* sendOrResend;
      }
      if (reply._tag === "Success") return reply.success;
      if (
        bundle !== undefined &&
        (reply.failure.code === "thread_not_found" || reply.failure.code === "invalid_request") &&
        (confirmOnly
          ? reply.failure.message ===
            "The file must be a pending upload from supaterm_attachment_prepare_upload."
          : reply.failure.message === UPLOAD_OWNER_REFUSAL ||
            reply.failure.message === "The upload was not found. Upload it again.")
      ) {
        delete recovery.upload;
        // Only a confirmed miss lets a missing checkout end the move. A second
        // lost upload stays scheduled until the next sweep.
        uncertain =
          replaceBundle || !handoff.confirmingImport || reply.failure.code !== "thread_not_found";
        replaceBundle = true;
        return yield* fromRemote(reply.failure);
      }
      // On retry even a peer's invalid_request can precede the import lookup.
      uncertain =
        ALREADY_IMPORTED_REFUSAL.test(reply.failure.message) ||
        (mayHaveLanded && reply.failure.code !== "thread_not_found");
      return yield* fromRemote(reply.failure);
    }).pipe(Effect.scoped, Effect.result);
    const runAttempt = Effect.gen(function* () {
      if (released.has(handoff.handoffId)) return yield* releasedMove();
      const fiber = yield* Effect.forkChild(attempt);
      running.attempt = fiber;
      if (released.has(handoff.handoffId)) yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      return exit._tag === "Failure" && released.has(handoff.handoffId)
        ? yield* releasedMove()
        : yield* exit;
    });
    let result = yield* runAttempt;
    // Replace once per sweep. On the initial send the next sweep must read the persisted fence.
    if (replaceBundle && handoff.confirmingImport) {
      result = yield* runAttempt;
    }
    if (result._tag === "Failure") {
      if (uncertain) {
        if (handoff.confirmingImport && !released.has(handoff.handoffId)) {
          yield* recordBlocked(
            threadId,
            handoff.handoffId,
            yield* blockedReason(handoff, result.failure),
          );
        }
        return yield* result.failure;
      }
      yield* failMove(
        threadId,
        "departing",
        {
          state: "failed",
          handoffId: handoff.handoffId,
          environmentId: handoff.environmentId,
          label: handoff.label,
          lastError: result.failure.message,
        },
        messageForAgent(result.failure),
      );
      stopRecovering();
      return yield* result.failure;
    }
    const departed: OrchestrationV2ThreadHandoff = {
      state: "departed",
      handoffId: handoff.handoffId,
      environmentId: handoff.environmentId,
      label: handoff.label,
      threadId: result.success.threadId,
    };
    yield* setHandoff(threadId, "departing", departed, "departed");
    stopRecovering();
    yield* sendResults(threadId);
    // Either upload may have landed before a reply was lost. Only now can we discard the other.
    const original = handoff.sentBundle?.attachmentId;
    const rebuilt = recovery.upload?.bundle.attachmentId;
    if (original && rebuilt && original !== rebuilt) {
      for (const attachmentId of result.success.created ? [original] : [original, rebuilt]) {
        yield* forwarding
          .call(scope, AttachmentToolkit.tools.supaterm_attachment_discard, handoff.environmentId, {
            attachmentId,
          })
          .pipe(Effect.ignore, Effect.forkIn(handoffs));
      }
    }
    return departed;
  });

  const sending = yield* FiberMap.make<ThreadId>();
  const sendSlots = yield* Semaphore.make(4);
  /** Sends the thread there refused and recorded: the next one needs its own request id. */
  const refusals = new Map<string, number>();
  /**
   * Sends each result the copy left behind still owes to the thread that continues it. Fails while
   * one is left open. One that can never get there, or any with `giveUp`, is disposed, which
   * leaves a notice on this copy.
   */
  const sendOpenResults = Effect.fn("ThreadHandoff.sendOpenResults")(function* (
    id: ThreadId,
    giveUp = false,
  ) {
    const thread = yield* threads.getThreadShell(id);
    const handoff = thread?.handoff;
    // A policy that turns links off lasts until a restart.
    if (!thread || thread.deletedAt || links.disabled) return;
    if (handoff?.state !== "departed") return;
    const { runs } = yield* threads.getThreadRecords(id, ["runs"], {
      delegatedDeliveriesOnly: true,
    });
    const subagentIds = runs.flatMap(({ delegatedCompletion: owed }) =>
      owed?.disposition === "open" ? (owed.delivery?.taskIds ?? []) : [],
    );
    if (subagentIds.length === 0) return;
    const { subagents } = yield* threads.getThreadRecords(id, ["subagents"], { subagentIds });
    const sendResult = Effect.fnUntraced(function* (task: OrchestrationV2Subagent) {
      if (task.completedAt === null) return yield* Effect.fail("The task runs again.");
      const key = `${task.id}:${task.completedAt.epochMilliseconds}`;
      const close = Effect.fnUntraced(function* (outcome: "acknowledge" | "dispose") {
        yield* threads.dispatch({
          type: `delegated_task.completion-delivery.${outcome}`,
          commandId: CommandId.make(`command:handoff:${outcome}:${yield* random.uuidV4()}`),
          parentThreadId: id,
          taskId: task.id,
          observedByRunId: task.runId,
        });
      });
      if (!isOwed(task)) return yield* close("acknowledge");
      if (giveUp) return yield* close("dispose");
      const scope = { ...scopeFor(thread), requestNamespace: `handoff-result:${key}` };
      const sent = yield* Effect.suspend(() =>
        forwarding.call(scope, ThreadSendTool, handoff.environmentId, {
          threadId: handoff.threadId,
          mode: "queue",
          message: resultMessage(task),
          clientRequestId: String(refusals.get(key) ?? 0),
        }),
      ).pipe(
        Effect.retry({
          while: ({ message }) =>
            message.includes("was previously rejected: ") &&
            refusals.set(key, (refusals.get(key) ?? 0) + 1).has(key),
        }),
        Effect.result,
        Effect.timeout("1 minute"),
      );
      if (sent._tag === "Success") return yield* close("acknowledge");
      const over =
        ["thread_not_found", "capability_denied"].includes(sent.failure.code) ||
        SEND_IS_OVER.test(sent.failure.message) ||
        Option.isNone(yield* links.get(handoff.environmentId));
      return yield* over ? close("dispose") : sent.failure;
    });
    const settled = yield* Effect.forEach(subagents, (task) => Effect.exit(sendResult(task)));
    yield* Exit.asVoidAll(settled);
  });
  /** One run per thread. A newer one takes over under the same request ids, so none lands twice. */
  const sendResults = (threadId: ThreadId) =>
    sendOpenResults(threadId).pipe(
      sendSlots.withPermits(1),
      Effect.tapError((cause) => Effect.logWarning("A result waits to follow its thread", cause)),
      // About a week.
      Effect.retry({ schedule: resendBackoff, times: 2_000 }),
      Effect.catch(() => sendOpenResults(threadId, true)),
      // A task that runs again, or a failed read or write here, starts over.
      Effect.retry({ schedule: resendBackoff, times: 10 }),
      FiberMap.run(sending, threadId),
      Effect.asVoid,
    );

  const depart = Effect.fn("ThreadHandoff.departCurrent")(function* (threadId: ThreadId) {
    const { thread } = yield* threads.getThreadRecords(threadId, []).pipe(
      Effect.mapError(
        (cause) =>
          new ThreadHandoffError({
            reason: "not_found",
            message: "The thread was not found.",
            cause,
          }),
      ),
    );
    const handoff = thread.handoff;
    if (handoff?.state !== "departing") {
      recovering.delete(threadId);
      return handoff;
    }
    const { handoffId } = handoff;
    const running: RunningMove = { ended: yield* Deferred.make<void>() };
    if (departing.has(handoffId) || released.has(handoffId)) return undefined;
    departing.set(handoffId, running);
    return yield* departOnce(thread, handoff, running).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          departing.delete(handoffId);
          return Deferred.succeed(running.ended, undefined);
        }),
      ),
    );
  });

  const subagentsStillWork = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.map(
        (shell) => shell?.pendingBackgroundTasks?.some((task) => task.kind === "subagent") ?? false,
      ),
      Effect.orElseSucceed(() => false),
    );

  const options: ThreadHandoff["Service"]["options"] = Effect.fn("ThreadHandoff.options")(
    function* (threadId) {
      const records = yield* threads.getThreadRecords(threadId, []).pipe(
        Effect.mapError(
          (cause) =>
            new ThreadHandoffError({
              reason: "not_found",
              message: "The thread was not found.",
              cause,
            }),
        ),
      );
      const listed = yield* links.list.pipe(
        Effect.mapError(
          (cause) => new ThreadHandoffError({ reason: "failed", message: cause.message, cause }),
        ),
      );
      const { worktreePath, projectId } = records.thread;
      const removed = Option.getOrNull(yield* findRemovedWorktree(records.thread));
      const checkoutRemoved =
        removed !== null &&
        worktreePath !== null &&
        (removed === worktreePath ||
          (yield* workspaceKey(removed)) === (yield* workspaceKey(worktreePath)));
      const cwd =
        worktreePath === null || checkoutRemoved
          ? yield* projects.getById(projectId).pipe(
              Effect.map((project) => Option.getOrUndefined(project)?.workspaceRoot),
              Effect.orElseSucceed(() => undefined),
            )
          : worktreePath;
      // The move would refuse it once accepted, so no destination is offered.
      const notGit =
        cwd !== undefined &&
        !(yield* git.canPack(cwd, checkoutRemoved ? records.thread.branch : null));
      const scratch =
        notGit && worktreePath !== null && (yield* managedFolders.isScratchProject(projectId));
      const options = yield* Effect.forEach(
        listed,
        (link) =>
          Effect.gen(function* () {
            const destination = { environmentId: link.environmentId, label: link.label };
            if (link.status !== "reachable" || link.access === "read-only") {
              return {
                ...destination,
                projectId: null,
                reason:
                  link.status === "expired"
                    ? "The link expired."
                    : link.status !== "reachable"
                      ? "Not answering right now."
                      : "This link is read-only, so nothing can be moved over it.",
              };
            }
            const offer =
              link.access === "full-access" &&
              link.fleet !== true &&
              !link.automaticThreadMoves &&
              !records.thread.lineage.sideChat
                ? { rememberLink: link.linkedAt }
                : {};
            if (scratch) return { ...destination, ...offer, projectId: null, reason: null };
            if (notGit) {
              return {
                ...destination,
                projectId: null,
                reason:
                  "This thread's folder is not a Git repository with a commit, so it cannot move.",
              };
            }
            return yield* inspectRemoteProject(
              scopeFor(records.thread),
              link.environmentId,
              projectId,
            ).pipe(
              Effect.map((match) => ({
                ...destination,
                ...match,
                ...offer,
              })),
              Effect.catch((error) =>
                Effect.succeed({ ...destination, projectId: null, reason: error.message }),
              ),
            );
          }),
        { concurrency: 4 },
      );
      return { options, scratch };
    },
  );

  const notFound = () =>
    new ThreadHandoffError({ reason: "not_found", message: "The thread was not found." });

  const requestCards = (threadId: ThreadId) =>
    threads
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["handoff_request"],
        messageRoles: [],
      })
      .pipe(
        Effect.map((records) =>
          records.turnItems.flatMap((item) =>
            item.type === "handoff_request" && item.runId !== null && item.nodeId !== null
              ? [{ ...item, runId: item.runId, nodeId: item.nodeId }]
              : [],
          ),
        ),
        Effect.mapError(notFound),
      );
  type RequestCard = Effect.Success<ReturnType<typeof requestCards>>[number];

  const recordRequest = (
    card: Pick<
      RequestCard,
      "id" | "threadId" | "runId" | "nodeId" | "environmentId" | "label" | "projectId"
    > & { readonly continuationPrompt?: string | undefined },
    resolution:
      | "pending"
      | "cancelled"
      | "declined"
      | { handoffId: string; linkedAt: string; acceptedAt: string },
  ) =>
    threads
      .dispatch({
        type: "handoff_request.record",
        commandId: CommandId.make(
          `handoff-request:${card.id}:${typeof resolution === "string" ? resolution : "accepted"}`,
        ),
        threadId: card.threadId,
        runId: card.runId,
        nodeId: card.nodeId,
        turnItemId: card.id,
        ...(card.environmentId === undefined ? {} : { environmentId: card.environmentId }),
        ...(card.label === undefined ? {} : { label: card.label }),
        ...(card.projectId === undefined ? {} : { projectId: card.projectId }),
        ...(card.continuationPrompt === undefined
          ? {}
          : { continuationPrompt: card.continuationPrompt }),
        resolution,
      })
      .pipe(
        Effect.asVoid,
        Effect.mapError(
          (error) => new ThreadHandoffError({ reason: "refused", message: error.message }),
        ),
      );

  const closeOpenRequests = (threadId: ThreadId) =>
    requestCards(threadId).pipe(
      Effect.flatMap((cards) =>
        Effect.forEach(
          cards.filter((card) => card.handoffStatus === "pending"),
          (card) => recordRequest(card, "cancelled"),
          { discard: true },
        ),
      ),
    );

  const automaticLinkActive = (environmentId: EnvironmentId, linkedAt: string) =>
    links.get(environmentId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.zipWith(
        DateTime.now,
        (link, now) =>
          links.disabled === undefined &&
          link?.access === "full-access" &&
          link.automaticThreadMoves === true &&
          DateTime.formatIso(link.linkedAt) === linkedAt &&
          DateTime.isGreaterThan(link.expiresAt, now),
      ),
      Effect.orElseSucceed(() => false),
    );

  const propose: ThreadHandoff["Service"]["propose"] = Effect.fn("ThreadHandoff.propose")(
    function* (scope, input) {
      if (scope.thread === undefined) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "Only an agent running in a Supaterm thread can ask to move it.",
        });
      }
      if (
        input.environmentId === hereId ||
        (input.environmentId === undefined && input.projectId !== undefined)
      ) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message:
            "This tool only moves threads to another machine; projectId needs that machine's environmentId. To change the project on this machine, tell the user to choose Move to project… from the thread's menu once your turn ends. Side chats and subagents cannot change projects.",
        });
      }
      const threadId = scope.thread.threadId;
      const records = yield* threads
        .getThreadRecords(threadId, ["runs"], { runStatuses: ThreadManagement.ACTIVE_RUN_STATUSES })
        .pipe(Effect.mapError(notFound));
      const thread = records.thread;
      if (thread.archivedAt !== null) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "Unarchive the thread to move it.",
        });
      }
      if (thread.linkOrigin !== undefined && linkOriginIsFenced(thread.linkOrigin)) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: stillFenced(thread.id),
        });
      }
      const current = thread.handoff?.state ?? null;
      if (current === "pending" || current === "departing" || current === "departed") {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: `This thread's move is already ${current}.`,
        });
      }
      const run = ThreadManagement.latestActiveRun(records);
      if (
        run === undefined ||
        run.rootNodeId === null ||
        run.providerInstanceId !== scope.thread.providerInstanceId
      ) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "Asking to move a thread requires an active run of that thread's own agent.",
        });
      }
      const suggested =
        input.environmentId === undefined
          ? undefined
          : yield* links.get(input.environmentId).pipe(
              Effect.map(Option.getOrUndefined),
              Effect.orElseSucceed(() => undefined),
            );
      const suggestion =
        input.environmentId === undefined
          ? {}
          : {
              environmentId: input.environmentId,
              ...(suggested === undefined ? {} : { label: suggested.label }),
              ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
            };
      const card = {
        id: TurnItemId.make(
          `turn-item:handoff-request:${(yield* random.uuidV4()).replaceAll("-", "")}`,
        ),
        threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        ...suggestion,
        continuationPrompt: input.continuationPrompt,
      };
      yield* closeOpenRequests(threadId);
      if (
        !thread.lineage.sideChat &&
        suggested?.automaticThreadMoves &&
        suggested.access === "full-access" &&
        run.status === "running"
      ) {
        const acceptedAt = yield* DateTime.now;
        const linkedAt = DateTime.formatIso(suggested.linkedAt);
        const target = yield* remoteProject(
          scopeFor(thread),
          suggested.environmentId,
          thread,
          undefined,
        ).pipe(Effect.option);
        if (
          Option.isSome(target) &&
          (input.projectId === undefined || target.value === input.projectId) &&
          (yield* automaticLinkActive(suggested.environmentId, linkedAt))
        ) {
          yield* recordRequest(
            { ...card, projectId: target.value },
            {
              handoffId: (yield* random.uuidV4()).replaceAll("-", ""),
              linkedAt,
              acceptedAt: DateTime.formatIso(acceptedAt),
            },
          );
          return { ...suggestion, automatic: true as const };
        }
      }
      yield* recordRequest(card, "pending");
      return suggestion;
    },
  );

  const start: ThreadHandoff["Service"]["start"] = Effect.fn("ThreadHandoff.start")(
    function* (input) {
      const records = yield* threads
        .getThreadRecords(input.threadId, ["runs"], {
          runStatuses: ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES,
        })
        .pipe(Effect.mapError(notFound));
      const thread = records.thread;
      if (thread.archivedAt !== null) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "Unarchive the thread to move it.",
        });
      }
      if (thread.linkOrigin !== undefined && linkOriginIsFenced(thread.linkOrigin)) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: stillFenced(thread.id),
        });
      }
      const current = thread.handoff?.state ?? null;
      if (current === "pending" || current === "departing" || current === "departed") {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: `This thread's move is already ${current}.`,
        });
      }
      const request =
        input.turnItemId === undefined
          ? undefined
          : (yield* requestCards(input.threadId)).find((card) => card.id === input.turnItemId);
      if (input.turnItemId !== undefined && request?.handoffStatus !== "pending") {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "This request to move the thread was already answered.",
        });
      }
      // The move keeps this label for good, so the machine is asked for its current one.
      const link = yield* links.summary(input.environmentId).pipe(
        Effect.map(Option.getOrUndefined),
        Effect.orElseSucceed(() => undefined),
      );
      if (link === undefined) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "That environment is not linked.",
        });
      }
      if (
        input.rememberLink !== undefined &&
        (request === undefined ||
          link.access !== "full-access" ||
          link.status !== "reachable" ||
          !DateTime.Equivalence(link.linkedAt, input.rememberLink))
      ) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "Refresh the move request to use the current full-access link.",
        });
      }
      const projectHint =
        input.projectId ??
        (request?.environmentId === input.environmentId ? request.projectId : undefined);
      const projectId = yield* remoteProject(
        scopeFor(thread),
        input.environmentId,
        thread,
        projectHint,
      );
      const handoffId = (yield* random.uuidV4()).replaceAll("-", "");
      const busy = records.runs.length > 0;
      const base = {
        handoffId,
        environmentId: input.environmentId,
        label: link.label,
        projectId,
        ...(request?.continuationPrompt === undefined
          ? {}
          : { continuationPrompt: request.continuationPrompt }),
      };
      return yield* Effect.gen(function* () {
        if (busy) {
          if (request === undefined) {
            return yield* new ThreadHandoffError({
              reason: "refused",
              message: "The thread is running a turn. Stop it, then move it.",
            });
          }
          const pending: OrchestrationV2ThreadHandoff = {
            state: "pending",
            ...base,
            acceptedAt: DateTime.formatIso(yield* DateTime.now),
          };
          yield* setHandoff(input.threadId, current, pending, "pending", undefined, request.id);
          yield* settle(input.threadId);
          const settled = yield* threads
            .getThreadRecords(input.threadId, [])
            .pipe(Effect.mapError(notFound));
          if (settled.thread.handoff === undefined) {
            return yield* new ThreadHandoffError({
              reason: "refused",
              message: "A message sent in the meantime keeps this thread here.",
            });
          }
          return settled.thread.handoff;
        }
        if (yield* subagentsStillWork(input.threadId)) {
          return yield* new ThreadHandoffError({
            reason: "refused",
            message: SUBAGENTS_STILL_WORK,
          });
        }
        const moving: OrchestrationV2ThreadHandoff = { state: "departing", ...base };
        yield* setHandoff(input.threadId, current, moving, "departing", undefined, request?.id);
        if (request === undefined) {
          yield* closeOpenRequests(input.threadId).pipe(Effect.ignoreCause({ log: true }));
        }
        return (yield* depart(input.threadId)) ?? moving;
      }).pipe(
        Effect.flatMap(
          Effect.fnUntraced(function* (move) {
            if (input.rememberLink === undefined || move.state === "failed") return move;
            const saved = yield* Effect.isSuccess(
              links.setAutomaticMoves({
                environmentId: input.environmentId,
                linkedAt: input.rememberLink,
                enabled: true,
              }),
            );
            return saved ? move : { ...move, rememberFailed: true as const };
          }),
        ),
        Effect.forkIn(handoffs),
        Effect.flatMap(Fiber.join),
      );
    },
  );

  const release = Effect.fn("ThreadHandoff.release")(function* (
    threadId: ThreadId,
    handoffId: string | undefined,
  ) {
    const readHandoff = threads.getThreadRecords(threadId, []).pipe(
      Effect.map(({ thread }) => thread.handoff),
      Effect.mapError(notFound),
    );
    const handoff = yield* readHandoff;
    if (
      handoff?.state !== "departing" ||
      handoff.handoffId !== handoffId ||
      handoff.confirmingImport !== true ||
      handoff.lastError === undefined
    ) {
      return yield* new ThreadHandoffError({
        reason: "refused",
        message: "This thread has no move to release.",
      });
    }
    const { environmentId, label, lastError } = handoff;
    yield* Effect.gen(function* () {
      // No sweep may start the move again, and an import still in flight ends before the thread opens.
      released.add(handoffId);
      const running = departing.get(handoffId);
      if (running !== undefined) {
        if (running.attempt !== undefined) yield* Fiber.interrupt(running.attempt);
        yield* Deferred.await(running.ended);
      }
      const current = yield* readHandoff;
      if (current?.state === "departed") {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: `The move finished. This thread continues on ${label}.`,
        });
      }
      if (current?.state !== "departing" || current.handoffId !== handoffId) return;
      yield* failMove(threadId, "departing", {
        state: "failed",
        handoffId,
        environmentId,
        label,
        lastError: `${/[.!?]$/u.test(lastError) ? lastError : `${lastError}.`} The thread may also be running on ${label}.`,
      });
      if (recovering.get(threadId)?.handoffId === handoffId) recovering.delete(threadId);
    }).pipe(
      Effect.onError(() => Effect.sync(() => released.delete(handoffId))),
      // A client that disconnects mid-release must not undo the user's choice.
      Effect.forkIn(handoffs),
      Effect.flatMap(Fiber.join),
    );
  });

  const cancel: ThreadHandoff["Service"]["cancel"] = Effect.fn("ThreadHandoff.cancel")(
    function* (input) {
      if (input.release === true) return yield* release(input.threadId, input.handoffId);
      if (input.turnItemId !== undefined) {
        const request = (yield* requestCards(input.threadId)).find(
          (card) => card.id === input.turnItemId,
        );
        if (request?.handoffStatus !== "pending") {
          return yield* new ThreadHandoffError({
            reason: "refused",
            message: "This request to move the thread was already answered.",
          });
        }
        return yield* recordRequest(request, "declined");
      }
      const { thread } = yield* threads
        .getThreadRecords(input.threadId, [])
        .pipe(Effect.mapError(notFound));
      const handoff = thread.handoff;
      if (
        (handoff?.state !== "pending" && handoff?.state !== "failed") ||
        (input.handoffId !== undefined && handoff.handoffId !== input.handoffId)
      ) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "This thread has no move to cancel.",
        });
      }
      yield* setHandoff(
        input.threadId,
        handoff.state,
        null,
        handoff.state === "failed" ? "dismiss" : "cancel",
        handoff.handoffId,
      );
    },
  );

  const adopt: ThreadHandoff["Service"]["adopt"] = Effect.fn("ThreadHandoff.adopt")(
    function* (threadId) {
      const { thread } = yield* threads
        .getThreadRecords(threadId, [])
        .pipe(Effect.mapError(notFound));
      if (!isMovedThreadId(thread.id) || thread.linkOrigin === undefined) {
        return yield* new ThreadHandoffError({
          reason: "refused",
          message: "This thread was not moved here from a linked environment.",
        });
      }
      yield* threads
        .dispatch({
          type: "thread.link-origin.adopt",
          commandId: CommandId.make(`command:handoff:${threadId}:adopt`),
          threadId,
        })
        .pipe(
          Effect.asVoid,
          Effect.mapError(
            (error) => new ThreadHandoffError({ reason: "refused", message: error.message }),
          ),
        );
    },
  );

  const settle = Effect.fn("ThreadHandoff.settle")(
    function* (threadId: ThreadId) {
      const shell = yield* threads.getThreadRecords(threadId, []);
      if (shell.thread.handoff === undefined) return;
      if (shell.thread.handoff.state === "departed") return yield* sendResults(threadId);
      if (shell.thread.handoff.state === "pending") {
        const records = yield* threads.getThreadRecords(threadId, ["runs", "messages"], {
          messageRoles: ["user"],
        });
        const handoff = records.thread.handoff;
        if (handoff?.state !== "pending") return;
        const live = records.runs.some(
          (run) =>
            run.status === "running" ||
            run.status === "starting" ||
            run.status === "waiting" ||
            run.status === "preparing",
        );
        if (live) return;
        const asked =
          (handoff.acceptedAt === undefined
            ? undefined
            : Option.getOrUndefined(DateTime.make(handoff.acceptedAt))) ??
          records.runs.at(-1)?.requestedAt;
        const writtenSince = records.messages.some(
          (message) => asked !== undefined && DateTime.isGreaterThan(message.createdAt, asked),
        );
        if (
          writtenSince ||
          records.runs.some((run) => run.status === "queued") ||
          (handoff.automaticLink !== undefined &&
            !(yield* automaticLinkActive(handoff.environmentId, handoff.automaticLink)))
        ) {
          yield* setHandoff(threadId, "pending", null, "cancel-by-user", handoff.handoffId);
          return;
        }
        if (yield* subagentsStillWork(threadId)) {
          const { acceptedAt: _a, projectId: _p, continuationPrompt: _c, ...failed } = handoff;
          yield* failMove(threadId, "pending", {
            ...failed,
            state: "failed",
            lastError: SUBAGENTS_STILL_WORK,
          });
          return;
        }
        const { acceptedAt: _accepted, ...moving } = handoff;
        yield* setHandoff(threadId, "pending", { ...moving, state: "departing" }, "departing");
      }
      const now = yield* threads.getThreadRecords(threadId, []);
      if (now.thread.handoff?.state === "departing") {
        yield* depart(threadId).pipe(Effect.ignoreCause({ log: true }));
      }
    },
    Effect.ignoreCause({ log: true }),
  );

  const start_: ThreadHandoff["Service"]["start_"] = () =>
    forkParked(
      Effect.gen(function* () {
        const snapshot = yield* projections.getPendingHandoffSnapshot().pipe(Effect.option);
        yield* Effect.forEach(
          Option.getOrUndefined(snapshot)?.threadIds ?? [],
          (threadId) => settle(threadId).pipe(Effect.forkIn(handoffs)),
          { discard: true },
        );
        yield* projections
          .getRecoveryThreadIds("delegated-completions")
          .pipe(
            Effect.flatMap(Effect.forEach(sendResults, { discard: true })),
            Effect.retry({ schedule: resendBackoff, times: 10 }),
            Effect.ignoreCause({ log: true }),
            Effect.forkIn(handoffs),
          );
        // Turns that ended from the snapshot on, during that sweep included, still settle.
        const ended = Option.match(snapshot, {
          onNone: () => threads.streamReactorEvents("lifecycle"),
          onSome: ({ snapshotSequence }) =>
            threads.streamReactorEvents("lifecycle", snapshotSequence),
        });
        yield* ended.pipe(
          Stream.filter(
            (event) =>
              (event.type === "run.updated" &&
                ["completed", "failed", "cancelled", "interrupted", "rolled_back"].includes(
                  event.payload.status,
                )) ||
              // The sweep above skips archived threads, so their moves resume once unarchived.
              event.type === "thread.unarchived",
          ),
          Stream.map((event) => event.threadId),
          Stream.merge(
            Stream.tick("30 seconds").pipe(
              Stream.flatMap(() => Stream.fromIterable([...recovering.keys()])),
            ),
          ),
          // Each thread settles on its own fiber: one stalled move must not hold up the others.
          Stream.runForEach((threadId) => settle(threadId).pipe(Effect.forkIn(handoffs))),
        );
      }).pipe(Effect.ignoreCause({ log: true })),
    );

  return ThreadHandoff.of({ options, propose, start, cancel, adopt, start_, settle });
});

export const layer = Layer.effect(ThreadHandoff, make);
