import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { fleetConsentText } from "@supaterm/client-runtime/state/fleet";
import {
  AuthAccessWriteScope,
  AuthDiagnosticsReadScope,
  AuthFilesystemReadScope,
  AuthGrantScope,
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type AuthEnvironmentScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { RelayConnectionInfo } from "@supaterm/contracts/relay";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AUTH_SCOPE_OPTIONS } from "@supaterm/shared/authScopeOptions";
import {
  ArrowUpRightIcon,
  CircleAlertIcon,
  EyeIcon,
  PlusIcon,
  QrCodeIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon,
} from "@supaterm/icons";
import { type RefObject, useEffect, useId, useState } from "react";

import { WEBSITE_URL } from "~/branding";
import { authEnvironment } from "~/state/auth";
import { useEnvironmentLabel } from "~/state/environments";
import { fleetEnvironment, pairDeviceRequestAtom, useInvitingFleet } from "~/state/fleet";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { type CreatedInvitation, fleetAppInvitation } from "./createdInvitation";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { ScrollArea } from "../ui/scroll-area";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  invitationFromWords,
  togglePairingScopeSelection,
  type PairingMode,
} from "@supaterm/client-runtime/environment-access";
import { msg, T, useGT, useMessages } from "gt-react";

const permissionRow =
  "flex cursor-pointer gap-3 px-3.5 py-2.5 hover:bg-muted/50 has-disabled:cursor-default";

const PERMISSION_SCOPES = {
  standard: AuthStandardClientScopes,
  "read-only": [
    AuthOrchestrationReadScope,
    AuthFilesystemReadScope,
    AuthDiagnosticsReadScope,
    AuthTerminalReadScope,
  ],
};

const PERMISSION_PRESETS = [
  {
    value: "standard",
    label: msg("Full access"),
    icon: ShieldCheckIcon,
    description: msg("Run agents, edit files, and use terminals."),
  },
  {
    value: "read-only",
    label: msg("Read only"),
    icon: EyeIcon,
    description: msg("View threads, files, and terminal output."),
  },
  {
    value: "custom",
    label: msg({ context: "permission preset" })`Custom`,
    icon: SlidersHorizontalIcon,
    description: msg("Choose individual permissions."),
  },
] as const;

export function CreatePairingLinkDialog({
  environmentId,
  triggerRef,
  triggerVariant = "default",
  mode,
  delegatableScopes,
  onCreated,
}: {
  readonly environmentId: EnvironmentId;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly triggerVariant?: "default" | "outline";
  readonly mode: PairingMode;
  readonly delegatableScopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly onCreated: (invitation: CreatedInvitation) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const prepareRelay = useAtomCommand(serverEnvironment.prepareRelay, { reportFailure: false });
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const createPairingWords = useAtomCommand(authEnvironment.createPairingWords, {
    reportFailure: false,
  });
  const inviteToFleet = useAtomCommand(fleetEnvironment.invite, { reportFailure: false });
  const revoke = useAtomCommand(authEnvironment.revokePairingLink);
  const supportsPush = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.mobilePush === true,
  );
  const canPrepareRelay = useAtomValue(
    serverEnvironment.prepareRelay.permissionAtom(environmentId),
  );
  const permissionsId = useId();
  const labelId = useId();
  const reachId = useId();
  const [opened, setOpened] = useState(false);
  // Fleet sends the user here to pair an app, with this dialog already open.
  const [requested, setRequested] = useAtom(pairDeviceRequestAtom);
  const open = opened || requested === environmentId;
  const setOpen = (next: boolean) => {
    setOpened(next);
    if (!next && requested !== null) setRequested(null);
  };
  const environmentLabel = useEnvironmentLabel(environmentId) ?? "";
  const [onlyHere, setOnlyHere] = useState(false);
  const invitingFleet = useInvitingFleet(environmentId, open);
  const [label, setLabel] = useState("");
  const [preset, setPreset] = useState<(typeof PERMISSION_PRESETS)[number]["value"]>("standard");
  const [customScopes, setCustomScopes] = useState<ReadonlyArray<AuthGrantScope>>([]);
  const [requestInFlight, setRequestInFlight] = useState<AbortController | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- abort pending creation when the dialog unmounts
  useEffect(() => () => requestInFlight?.abort(), [requestInFlight]);
  const pending = requestInFlight !== null;
  const close = () => {
    requestInFlight?.abort();
    setRequestInFlight(null);
    setOpen(false);
  };
  const canShare = (scope: AuthGrantScope) => delegatableScopes.includes(scope);
  const selectedScopes = (preset === "custom" ? customScopes : PERMISSION_SCOPES[preset]).filter(
    canShare,
  );
  const canShareReadOnly = PERMISSION_SCOPES["read-only"].some(canShare);
  const presetDescription = ({ value, description }: (typeof PERMISSION_PRESETS)[number]) => {
    if (value === "custom" || PERMISSION_SCOPES[value].every(canShare)) return m(description);
    if (value === "standard") return gt`Limited to the permissions you can share.`;
    if (!canShareReadOnly) return gt`Unavailable`;
    return AUTH_SCOPE_OPTIONS.filter(
      ({ scope }) =>
        canShare(scope) && PERMISSION_SCOPES["read-only"].some((read) => read === scope),
    )
      .map(({ title }) => m(title))
      .join(" · ");
  };
  const fullAccess = AuthStandardClientScopes.every((scope) =>
    selectedScopes.some((selected) => selected === scope),
  );
  const fleetId = fullAccess && !onlyHere ? invitingFleet.fleetId : null;
  const canCreate =
    selectedScopes.length > 0 &&
    !(fullAccess && invitingFleet.pending) &&
    (fleetId !== null || mode === "direct" || canPrepareRelay);
  const mayCreate = () =>
    !pending &&
    canCreate &&
    readEnvironmentScope(environmentId, AuthAccessWriteScope) &&
    selectedScopes.every((scope) => readEnvironmentScope(environmentId, scope));
  const access = () => {
    const trimmedLabel = label.trim();
    return { ...(trimmedLabel ? { label: trimmedLabel } : {}), scopes: selectedScopes };
  };

  const createInvitation = async () => {
    if (!mayCreate()) return;
    const controller = new AbortController();
    const { signal } = controller;
    setRequestInFlight(controller);
    const request = { environmentId, input: access() };
    const { label: deviceName } = request.input;
    const result = await settlePromise(async () => {
      if (fleetId !== null) {
        const invited = await inviteToFleet({
          environmentId,
          input: {
            kind: "app",
            words: mode === "words",
            ...(deviceName === undefined ? {} : { label: deviceName }),
          },
        });
        if (invited._tag === "Failure") {
          if (isAtomCommandInterrupted(invited)) return;
          throw squashAtomCommandFailure(invited);
        }
        if (signal.aborted) {
          await revoke({ environmentId, input: { id: invited.value.id } });
          return;
        }
        setOpen(false);
        onCreated(fleetAppInvitation(environmentId, invited.value));
        return;
      }
      let relay: RelayConnectionInfo | undefined;
      if (mode === "words") {
        const words = await createPairingWords(request);
        if (words._tag === "Failure") {
          if (isAtomCommandInterrupted(words)) return;
          throw squashAtomCommandFailure(words);
        }
        if (words.value) {
          const invitation = invitationFromWords(words.value);
          if (invitation && !signal.aborted) {
            setOpen(false);
            onCreated(invitation);
            return;
          }
          const revoked = await revoke({ environmentId, input: { id: words.value.id } });
          if (revoked._tag === "Failure") return;
        }
      }
      if (signal.aborted) return;
      if (mode !== "direct") {
        const prepared = await prepareRelay({ environmentId, input: {} }, { signal });
        if (prepared._tag === "Failure") {
          if (isAtomCommandInterrupted(prepared)) return;
          throw squashAtomCommandFailure(prepared);
        }
        relay = prepared.value;
      }
      if (signal.aborted) return;
      const created = await createPairingCredential(request);
      if (created._tag === "Failure") {
        if (isAtomCommandInterrupted(created)) return;
        throw squashAtomCommandFailure(created);
      }
      if (signal.aborted) {
        await revoke({ environmentId, input: { id: created.value.id } });
        return;
      }
      setOpen(false);
      onCreated({ ...created.value, kind: "credential", ...(relay ? { relay } : {}) });
    });
    if (signal.aborted) return;
    setRequestInFlight(null);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not create invitation`,
          description:
            error instanceof Error
              ? (thrownErrorMessage(error, m) ?? error.message)
              : gt`Try creating the link again.`,
        }),
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) return close();
        setLabel("");
        setPreset("standard");
        setCustomScopes([]);
        setOnlyHere(false);
        setOpen(true);
      }}
    >
      <DialogTrigger
        render={
          <Button ref={triggerRef} size="sm" variant={triggerVariant}>
            <PlusIcon aria-hidden />
            <T>Pair a device</T>
          </Button>
        }
      />
      <DialogPopup className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void createInvitation();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Pair a device</T>
            </DialogTitle>
            <DialogDescription>
              {mode === "words" ? (
                <T>This one-time invitation replaces the previous QR code and four words.</T>
              ) : (
                <T>Choose what this device can access. The invitation works once.</T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor={labelId}>
                  <T>Device name</T>
                </Label>
                <span className="text-xs text-muted-foreground">
                  <T>Optional</T>
                </span>
              </div>
              <Input
                id={labelId}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder={gt`e.g. Living room iPad`}
                dir="auto"
                disabled={pending}
                autoComplete="off"
              />
            </div>
            <div className="grid gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <Label id={permissionsId} render={<span />}>
                  <T>Permissions</T>
                </Label>
                {supportsPush && canShare(AuthOrchestrationReadScope) ? (
                  <a
                    inert={!selectedScopes.includes(AuthOrchestrationReadScope)}
                    href={`${WEBSITE_URL}/docs/mobile-notifications`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring inert:invisible pointer-coarse:min-h-11"
                  >
                    <T>Mobile notification guide</T>
                    <ArrowUpRightIcon className="size-3.5 shrink-0" aria-hidden />
                  </a>
                ) : null}
              </div>
              <RadioGroup
                aria-labelledby={permissionsId}
                value={preset}
                disabled={pending}
                onValueChange={(value) => {
                  if (value === "custom") setCustomScopes(selectedScopes);
                  setPreset(value);
                }}
              >
                <div className="divide-y divide-border overflow-hidden rounded-xl border">
                  {PERMISSION_PRESETS.map((option) => {
                    const { value, label, icon: Icon } = option;
                    return (
                      <label
                        key={value}
                        className={`${permissionRow} group items-center has-checked:bg-primary/5 has-disabled:opacity-60`}
                      >
                        <Icon
                          className="size-5 shrink-0 text-muted-foreground group-has-checked:text-primary"
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium">{m(label)}</span>
                          <span className="block text-pretty text-xs leading-5 text-muted-foreground">
                            {presetDescription(option)}
                          </span>
                        </span>
                        <Radio
                          value={value}
                          disabled={value === "read-only" && !canShareReadOnly}
                        />
                      </label>
                    );
                  })}
                </div>
              </RadioGroup>
            </div>
            {invitingFleet.fleetId === null ? null : (
              <div className="grid gap-1.5">
                <Label id={reachId} render={<span />}>
                  <T>Computers it can use</T>
                </Label>
                <RadioGroup
                  aria-labelledby={reachId}
                  value={fleetId === null ? "computer" : "fleet"}
                  disabled={pending}
                  onValueChange={(value) => setOnlyHere(value === "computer")}
                >
                  <div className="divide-y divide-border overflow-hidden rounded-xl border">
                    <label className={`${permissionRow} items-center has-checked:bg-primary/5`}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">
                          <T>Every computer in the fleet</T>
                        </span>
                        <span className="block text-pretty text-xs leading-5 text-muted-foreground">
                          {fullAccess ? fleetConsentText("app", m) : gt`Needs full access.`}
                        </span>
                      </span>
                      <Radio value="fleet" disabled={!fullAccess} />
                    </label>
                    <label className={`${permissionRow} items-center has-checked:bg-primary/5`}>
                      <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">
                        {gt`Only ${{ computer: environmentLabel }}`}
                      </span>
                      <Radio value="computer" />
                    </label>
                  </div>
                </RadioGroup>
              </div>
            )}
            {preset === "custom" ? (
              <div className="overflow-hidden rounded-xl border">
                <ScrollArea scrollFade chainVerticalScroll className="sm:max-h-64">
                  <div className="divide-y divide-border">
                    {AUTH_SCOPE_OPTIONS.filter(({ scope }) => canShare(scope)).map(
                      ({ scope, title, description }) => (
                        <label key={scope} className={`${permissionRow} min-h-11 items-start`}>
                          <Checkbox
                            className="mt-0.5"
                            checked={selectedScopes.includes(scope)}
                            disabled={pending}
                            onCheckedChange={(checked) =>
                              setCustomScopes((current) =>
                                togglePairingScopeSelection(current, scope, checked === true),
                              )
                            }
                          />
                          <span className="min-w-0 space-y-0.5">
                            <span className="block text-xs font-medium">{m(title)}</span>
                            <span className="block text-xs leading-5 text-muted-foreground">
                              {m(description)}
                            </span>
                            {scope === AuthTerminalOperateScope &&
                            selectedScopes.includes(scope) ? (
                              <span className="block text-xs text-warning-foreground">
                                <T>
                                  Terminal commands can read or change files within the server
                                  account’s permissions.
                                </T>
                              </span>
                            ) : null}
                          </span>
                        </label>
                      ),
                    )}
                  </div>
                </ScrollArea>
              </div>
            ) : null}
          </DialogPanel>
          <div
            className="px-6 pt-2 text-pretty text-xs leading-5 max-sm:min-h-12"
            aria-live="polite"
          >
            {selectedScopes.length === 0 ? (
              <p className="flex items-start gap-2 text-destructive">
                <CircleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <T>Select at least one permission to continue.</T>
              </p>
            ) : selectedScopes.includes(AuthAccessWriteScope) ? (
              <p className="flex items-start gap-2 text-warning-foreground">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <T>This device can also give or revoke access to other devices.</T>
              </p>
            ) : (
              <p className="text-muted-foreground">
                <T>You can revoke this device’s access anytime in Authorized clients.</T>
              </p>
            )}
          </div>
          <DialogFooter variant="bare">
            <Button variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              className="w-full sm:w-auto sm:min-w-44"
              disabled={pending || !canCreate}
              aria-busy={pending}
            >
              {pending ? <Spinner /> : <QrCodeIcon aria-hidden />}
              <span aria-live="polite">
                {pending ? gt`Creating invitation…` : gt`Create invitation`}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
