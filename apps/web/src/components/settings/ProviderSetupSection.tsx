import { isProviderCheckPending } from "@supaterm/client-runtime/state/provider-instance-display";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";

import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import {
  ANTIGRAVITY_AUTH_METHODS,
  type AntigravityAuthMethod,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
} from "@supaterm/contracts";
import { useRef, useState } from "react";
import { TrashIcon } from "@supaterm/icons";

import { useInlineConfirm } from "../../hooks/useInlineConfirm";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { InlineConfirmIcon } from "../InlineConfirm";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { T, useGT, useMessages } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { textDirection } from "~/textDirection";
import { useFormattingLocale } from "~/i18n/I18nProvider";

interface ProviderSetupSectionProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly provider: ServerProvider | undefined;
  readonly binaryPath?: string | undefined;
  readonly authMethod?: AntigravityAuthMethod | undefined;
  readonly enabled: boolean;
  readonly readOnly: boolean;
  readonly onEnable: () => void;
  // The name the user sees, such as "Antigravity" or "Claude Code".
  readonly displayName: string;
  // Antigravity can also download a runtime Supaterm manages, next to a CLI on PATH.
  readonly managedRuntime?: boolean;
}

export function readAntigravityAuthMethod(config: unknown): AntigravityAuthMethod {
  const value =
    config !== null && typeof config === "object" && "authMethod" in config
      ? config.authMethod
      : undefined;
  return (
    ANTIGRAVITY_AUTH_METHODS.find((method) => method.value === value)?.value ?? "oauth-personal"
  );
}

/** Install and sign-in for a provider that reports it can install itself, as Antigravity does. */
export function ProviderSetupSection(props: ProviderSetupSectionProps) {
  const gt = useGT();
  const name = props.displayName;
  return (
    <section
      aria-label={gt`${{ name }} setup`}
      className="@container/setup divide-y divide-border/50 text-xs [&_[data-slot=settings-row]]:rounded-none"
    >
      <SettingsRow
        title={gt`Runs on`}
        description={gt`Device that runs this provider.`}
        control={
          <div className="flex min-w-0 flex-col gap-2 sm:items-end">
            <span
              className="text-sm text-muted-foreground [overflow-wrap:anywhere] sm:text-xs"
              dir={textDirection(props.environmentLabel)}
            >
              {props.environmentLabel}
            </span>
            {!props.enabled && !props.readOnly ? (
              <Button size="sm" variant="outline" onClick={props.onEnable}>
                {gt`Enable ${{ name }}`}
              </Button>
            ) : null}
          </div>
        }
      />
      {props.readOnly ? (
        <SettingsRow title={gt`Setup unavailable`} description={gt`Provider setup is read-only.`} />
      ) : props.provider?.setup === undefined ? (
        <SettingsRow
          title={gt`Update required`}
          description={gt`Update this environment to manage ${{ name }}.`}
        />
      ) : (
        <ProviderSetupActions
          key={`${props.environmentId}:${props.instanceId}`}
          environmentId={props.environmentId}
          environmentLabel={props.environmentLabel}
          instanceId={props.instanceId}
          provider={props.provider}
          binaryPath={props.binaryPath}
          authMethod={props.authMethod ?? "oauth-personal"}
          enabled={props.enabled}
          name={name}
          managedRuntime={props.managedRuntime ?? false}
        />
      )}
    </section>
  );
}

function ProviderSetupActions({
  environmentId,
  environmentLabel,
  instanceId,
  provider,
  enabled,
  binaryPath,
  name,
  managedRuntime,
}: Pick<
  ProviderSetupSectionProps,
  "environmentId" | "environmentLabel" | "instanceId" | "enabled" | "binaryPath"
> & {
  readonly provider: ServerProvider;
  readonly authMethod: AntigravityAuthMethod;
  readonly name: string;
  readonly managedRuntime: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const megabytes = new Intl.NumberFormat(useFormattingLocale(), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const target = { environmentId, input: { instanceId } };
  const authQuery = useEnvironmentQuery(serverEnvironment.providerAuthState(target));
  const installQuery = useEnvironmentQuery(serverEnvironment.providerInstallState(target));
  const auth = authQuery.data;
  const installation = installQuery.data;
  const commandOptions = { reportFailure: false, reportDefect: false };
  const startInstall = useAtomCommand(serverEnvironment.startProviderInstall, commandOptions);
  const cancelInstall = useAtomCommand(serverEnvironment.cancelProviderInstall, commandOptions);
  const removeInstall = useAtomCommand(
    serverEnvironment.removeProviderInstallation,
    commandOptions,
  );
  const [pendingLabel, setPendingLabel] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const authActive =
    auth?.phase === "starting" || auth?.phase === "waiting" || auth?.phase === "verifying";
  const installActive =
    installation?.phase === "downloading" ||
    installation?.phase === "extracting" ||
    installation?.phase === "verifying";
  const usesCustomBinary = Boolean(binaryPath?.trim());
  const installed =
    provider.installed || (!usesCustomBinary && installation?.installedVersion != null);
  const checking = !installed && isProviderCheckPending(provider);
  const queryError = authQuery.error ?? installQuery.error;
  const actionsDisabled = pendingLabel !== null || queryError !== null;
  const installationStatusMessage =
    installation === null
      ? gt`Checking ${{ name }}.`
      : installation?.phase === "downloading"
        ? installation.totalBytes === null
          ? gt`Downloading ${{ downloaded: megabytes.format(installation.downloadedBytes / 1_000_000) }} MB.`
          : gt`Downloading ${{ downloaded: megabytes.format(installation.downloadedBytes / 1_000_000) }} MB of ${{ total: megabytes.format(installation.totalBytes / 1_000_000) }} MB.`
        : installation?.phase === "extracting"
          ? gt`Extracting ${{ name }}.`
          : installation?.phase === "verifying"
            ? gt`Checking ${{ name }}.`
            : checking
              ? gt`Checking ${{ name }}.`
              : installed
                ? gt`Installed.`
                : usesCustomBinary
                  ? enabled
                    ? gt`The configured ${{ name }} binary is unavailable.`
                    : gt`The configured ${{ name }} binary has not been checked.`
                  : installation?.totalBytes
                    ? gt`${{ size: Math.ceil(installation.totalBytes / 1_000_000) }} MB download.`
                    : gt`Not installed.`;
  const installUnavailable = !installed && !provider.setup?.canInstall && !usesCustomBinary;
  const canStartInstall =
    !installActive &&
    !checking &&
    provider.setup?.canInstall === true &&
    !usesCustomBinary &&
    (managedRuntime ||
      !installed ||
      // The vendor scripts (Claude Code, and Codex outside ChatGPT account mode)
      // stop at an installed CLI, so they cannot reinstall it.
      (Boolean(installation?.installedVersion) &&
        provider.driver !== "claudeAgent" &&
        provider.driver !== "codex"));
  const canRemoveInstall = installation?.canRemove === true && !installActive;
  const hasInstallAction = installActive || canStartInstall || canRemoveInstall;
  const installationNote =
    !installActive && installation?.message && installation.message !== installationStatusMessage
      ? installation.message
      : null;

  async function runCommand<A, E>(
    label: string,
    request: () => Promise<AtomCommandResult<A, E>>,
  ): Promise<boolean> {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPendingLabel(label);
    setError(null);
    const settled = await settlePromise(request);
    pendingRef.current = false;
    setPendingLabel(null);
    if (settled._tag === "Failure") {
      setError(gt`Provider setup failed. Try again.`);
      return false;
    }
    const result = settled.value;
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        setError(
          failure instanceof Error
            ? (thrownErrorMessage(failure, m) ?? failure.message)
            : gt`Provider setup failed.`,
        );
      }
      return false;
    }
    return true;
  }

  return (
    <div className="divide-y divide-border/50">
      <p className="sr-only" role="status">
        {pendingLabel ? `${pendingLabel}.` : null}
      </p>
      <SettingsRow
        title={gt`Installation`}
        description={gt`Install and manage ${{ name }}.`}
        status={
          usesCustomBinary || installUnavailable ? (
            <div className="space-y-2">
              {usesCustomBinary ? (
                <p className="text-muted-foreground">
                  <T>Uses the custom binary path below. Installation keeps that path.</T>
                </p>
              ) : null}
              {installUnavailable ? (
                <p className="text-muted-foreground">
                  <T>
                    Automatic installation unavailable. Set a binary path or use another
                    environment.
                  </T>
                </p>
              ) : null}
            </div>
          ) : undefined
        }
        control={
          <div
            className={cn(
              "flex min-w-0 flex-col gap-2 @min-[32rem]/settings-row:max-w-56 @min-[32rem]/settings-row:text-right",
              (hasInstallAction || installationNote) && "w-full @min-[32rem]/settings-row:w-56",
            )}
          >
            <p role="status" className="text-sm text-muted-foreground tabular-nums sm:text-xs">
              {installationStatusMessage}
            </p>
            {installActive || canStartInstall ? (
              <div className="h-1">
                {installation?.phase === "downloading" &&
                installation.totalBytes !== null &&
                installation.totalBytes > 0 ? (
                  <progress
                    aria-label={gt`${{ name }} download`}
                    // Forced-colors mode repaints the track and fill as Canvas, and
                    // appearance:auto cannot bring the native widget back: the
                    // preflight border reset marks every <progress> as author-styled,
                    // so Chromium keeps its fallback paint. Use system colors instead.
                    className="block h-1 w-full appearance-none overflow-hidden rounded-full bg-muted forced-colors:border [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-primary forced-colors:[&::-moz-progress-bar]:bg-[Highlight] [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary forced-colors:[&::-webkit-progress-value]:bg-[Highlight]"
                    value={installation.downloadedBytes}
                    max={installation.totalBytes}
                  />
                ) : null}
              </div>
            ) : null}
            {installationNote ? (
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere] sm:text-xs">
                {installationNote}
              </p>
            ) : null}
            {hasInstallAction ? (
              <div
                className={cn(
                  "grid min-h-7 gap-2",
                  installation?.canRemove && "grid-cols-[1.75rem_minmax(0,1fr)]",
                )}
              >
                <div className={cn("row-start-1 grid", installation?.canRemove && "col-start-2")}>
                  {installActive && installation.operationId ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={actionsDisabled}
                      onClick={() => {
                        const operationId = installation.operationId;
                        if (!operationId) return;
                        void runCommand(gt`Cancelling installation`, () =>
                          cancelInstall({ environmentId, input: { instanceId, operationId } }),
                        );
                      }}
                    >
                      <T>Cancel installation</T>
                    </Button>
                  ) : canStartInstall ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={actionsDisabled || authActive}
                      onClick={() =>
                        void runCommand(gt`Starting installation`, () => startInstall(target))
                      }
                    >
                      {installation?.installedVersion
                        ? installation.version &&
                          installation.version !== installation.installedVersion
                          ? gt`Update ${{ name }}`
                          : gt`Reinstall ${{ name }}`
                        : installation?.phase === "failed" || installation?.phase === "cancelled"
                          ? gt`Retry installation`
                          : installed
                            ? gt`Install managed runtime`
                            : gt`Install ${{ name }}`}
                    </Button>
                  ) : null}
                </div>
                {canRemoveInstall ? (
                  <RemoveRuntimeButton
                    environmentLabel={environmentLabel}
                    disabled={actionsDisabled || authActive}
                    onRemove={() =>
                      void runCommand(gt`Removing runtime`, () => removeInstall(target))
                    }
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        }
      />

      <ProviderAuthenticationSection
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        instanceId={instanceId}
        provider={provider}
        readOnly={false}
      />

      {error || queryError ? (
        <div className="grid gap-2 px-3 py-3 sm:px-4">
          <p role="alert" className="text-destructive [overflow-wrap:anywhere]">
            {error ?? queryError}
          </p>
          {queryError ? (
            <Button
              size="sm"
              variant="outline"
              className="w-fit"
              onClick={() => {
                authQuery.refresh();
                installQuery.refresh();
              }}
            >
              <T>Retry setup status</T>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RemoveRuntimeButton({
  environmentLabel,
  disabled,
  onRemove,
}: {
  readonly environmentLabel: string;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const confirm = useInlineConfirm<"remove">();
  const armed = confirm.armed === "remove";
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          className="col-start-1 row-start-1"
          aria-label={armed ? gt`Confirm remove downloaded runtime` : gt`Remove downloaded runtime`}
          disabled={disabled}
          {...confirm.bind("remove", onRemove)}
        />
      }
      label={
        armed
          ? gt`Click again to remove the downloaded runtime from ${{ environment: environmentLabel }}. Google sign-in and thread history are kept.`
          : gt`Remove downloaded runtime`
      }
    >
      <InlineConfirmIcon armed={armed}>
        <TrashIcon className="size-3.5" />
      </InlineConfirmIcon>
    </SharedTooltipTrigger>
  );
}
