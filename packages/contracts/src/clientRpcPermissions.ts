import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import { GuestShareCreateInput } from "./guestShare.ts";
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthStandardClientScopes,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
  mcpClientScopes,
} from "./auth.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { PeerLinkLinkPairingInput } from "./peerLink.ts";
import { containsSecretReference } from "./settingsSecretValue.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  [WS_METHODS.prepareRelay]: AuthAccessWriteScope,
  [WS_METHODS.providerAuthRemoveMethod]: AuthProvidersManageScope,
  // Drivers may spawn their CLI on the host, as saving a secret provider does.
  [WS_METHODS.serverListSecretProviderConfigChoices]: AuthProvidersManageScope,
  // An MCP sign-in stores a credential for the agent, as an account sign-in does.
  [WS_METHODS.providerMcpSignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInStart]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.mcpGatewaySignOut]: AuthProvidersManageScope,
  [WS_METHODS.providerMcpSignInComplete]: AuthProvidersManageScope,
  [WS_METHODS.providerConsumeResetCredit]: AuthProvidersManageScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  // Restarts the server, as an update does.
  [WS_METHODS.serverReclaimDatabaseSpace]: AuthEnvironmentMaintainScope,
  [WS_METHODS.deviceSimlockIdentity]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckSecretSource]: AuthSettingsWriteScope,
  // The agent's commands can read the stored key, as they can read what a sent message names.
  [WS_METHODS.secretsStorePasted]: AuthOrchestrationOperateScope,
  [WS_METHODS.worktreeSetupSkipScript]: AuthOrchestrationOperateScope,
  [WS_METHODS.serverMobilePush]: AuthOrchestrationReadScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesCreate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesComment]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesSetState]: AuthSourceControlWriteScope,
  [WS_METHODS.issuesReact]: AuthSourceControlWriteScope,
  // A tracker credential and a project's binding are settings, saved under the same grant.
  [WS_METHODS.issueTrackersConnect]: AuthSettingsWriteScope,
  [WS_METHODS.issueTrackersBindProject]: AuthSettingsWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadsMoveWorkspace]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceAddTaskFolderRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.workspaceApproveLayoutCommands]: AuthTerminalOperateScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.secretsAnswerRequest]: AuthOrchestrationOperateScope,
  [WS_METHODS.orchestrationSkillsInstall]: AuthProvidersManageScope,
  [WS_METHODS.orchestrationSkillsUninstall]: AuthProvidersManageScope,
  [WS_METHODS.mcpAppsCallTool]: AuthOrchestrationOperateScope,
  [WS_METHODS.mcpAppsUpdateModelContext]: AuthOrchestrationOperateScope,
  [WS_METHODS.previewReportProfiles]: AuthPreviewOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // An answer, a resume and a cancel each decide what a run's agents do next.
  [WS_METHODS.workflowsAnswer]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsResume]: AuthOrchestrationOperateScope,
  [WS_METHODS.workflowsCancel]: AuthOrchestrationOperateScope,
  // The server runs this file: saving it is running code there, as a terminal does.
  [WS_METHODS.workflowsSaveDefinition]: AuthTerminalOperateScope,
  [WS_METHODS.workflowsDeleteDefinition]: AuthTerminalOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
  // A guest link hands thread access to someone outside, like a pairing link.
  [WS_METHODS.guestShareCreate]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksLink]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksSetAutomaticMoves]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksUnlink]: AuthAccessWriteScope,
  // A link lets every agent here reach the other environment: Settings' bar.
  [WS_METHODS.peerLinksAnswerRequest]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairClient]: AuthAccessWriteScope,
  [WS_METHODS.peerLinksPairLink]: AuthAccessWriteScope,
  // A fleet lists and reaches every computer in it, so a limited client never learns of one.
  [WS_METHODS.fleetSubscribe]: AuthAccessWriteScope,
  [WS_METHODS.fleetExchange]: AuthAccessWriteScope,
  [WS_METHODS.fleetCreate]: AuthAccessWriteScope,
  [WS_METHODS.fleetInvite]: AuthAccessWriteScope,
  [WS_METHODS.fleetPreviewInvitation]: AuthAccessWriteScope,
  [WS_METHODS.fleetJoin]: AuthAccessWriteScope,
  [WS_METHODS.fleetLeave]: AuthAccessWriteScope,
  [WS_METHODS.fleetForget]: AuthAccessWriteScope,
  [WS_METHODS.fleetRemove]: AuthAccessWriteScope,
  [WS_METHODS.fleetAllow]: AuthAccessWriteScope,
  [WS_METHODS.threadHandoffStart]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffCancel]: AuthOrchestrationOperateScope,
  [WS_METHODS.threadHandoffAdopt]: AuthOrchestrationOperateScope,
  [WS_METHODS.captainsMoveLinkedThread]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const FLEET_METHODS: ReadonlySet<string> = new Set([
  WS_METHODS.fleetSubscribe,
  WS_METHODS.fleetExchange,
  WS_METHODS.fleetCreate,
  WS_METHODS.fleetInvite,
  WS_METHODS.fleetPreviewInvitation,
  WS_METHODS.fleetJoin,
  WS_METHODS.fleetLeave,
  WS_METHODS.fleetForget,
  WS_METHODS.fleetRemove,
  WS_METHODS.fleetAllow,
]);

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const isQuestionTimerCommand = Schema.is(
  Schema.Struct({ type: Schema.Literal("thread.user-input.auto-dismiss.pause") }),
);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);
const decodeLinkPairing = Schema.decodeUnknownSync(PeerLinkLinkPairingInput);
const decodeGuestShareCreate = Schema.decodeUnknownSync(GuestShareCreateInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (method === ORCHESTRATION_V2_WS_METHODS.dispatchCommand && isQuestionTimerCommand(input))
    return [AuthOrchestrationOperateScope];
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  // Checking has the server read the secret the caller names, as saving a reference does.
  if (
    method === WS_METHODS.serverCheckSecretSource ||
    ((method === WS_METHODS.deviceSimlockIdentity || method === WS_METHODS.issueTrackersConnect) &&
      containsSecretReference(input))
  )
    return [AuthSettingsWriteScope, AuthProvidersManageScope];
  if (
    method === WS_METHODS.peerLinksSetAutomaticMoves ||
    (method === WS_METHODS.threadHandoffStart && Predicate.hasProperty(input, "rememberLink"))
  )
    return [AuthOrchestrationOperateScope, AuthAccessWriteScope, AuthAccessReadScope];
  // As pairing here, a code minted through a link never grants what the client lacks here.
  if (method === WS_METHODS.peerLinksPairLink && input !== undefined)
    return [AuthAccessWriteScope, ...mcpClientScopes(decodeLinkPairing(input).access)];
  // Membership hands out full access here, and the fleet's list leads to full access elsewhere.
  if (FLEET_METHODS.has(method)) return AuthStandardClientScopes;
  // A link hands out what it lets its guest do: reading the thread, or also driving it.
  if (method === WS_METHODS.guestShareCreate)
    return input !== undefined && decodeGuestShareCreate(input).access === "send"
      ? [AuthAccessWriteScope, AuthOrchestrationReadScope, AuthOrchestrationOperateScope]
      : [AuthAccessWriteScope, AuthOrchestrationReadScope];
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
