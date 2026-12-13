import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { useAtomValue } from "@effect/atom-react";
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
  type EnvironmentId,
  type RelayConnectionInfo,
} from "@supaterm/contracts";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AUTH_SCOPE_OPTIONS } from "@supaterm/shared/authScopeOptions";
import { QrCodeIcon, PlusIcon } from "@supaterm/icons";
import { type RefObject, useEffect, useId, useRef, useState } from "react";

import { WEBSITE_URL } from "~/branding";
import { authEnvironment } from "~/state/auth";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { invitationFromWords, type DeviceInvitation, type PairingMode } from "./pairingUrls";
import { togglePairingScopeSelection } from "./ConnectionsSettings.logic";
import { isImeComposing } from "~/lib/imeComposition";
import { msg, T, useGT, useMessages } from "gt-react";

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
    description: msg(
      "Run agents, work with files, use terminals, and manage device access with the permissions you can share.",
    ),
  },
  {
    value: "read-only",
    label: msg("Read only"),
    description: msg(
      "Follow threads, browse files, and view terminal output without making changes.",
    ),
  },
  {
    value: "custom",
    label: msg({ context: "permission preset" })`Custom`,
    description: msg("Choose which of your permissions to share with this device."),
  },
] as const;

export function CreatePairingLinkDialog({
  environmentId,
  triggerRef,
  mode,
  delegatableScopes,
  onCreated,
}: {
  readonly environmentId: EnvironmentId;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly mode: PairingMode;
  readonly delegatableScopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly onCreated: (invitation: DeviceInvitation) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const presets = PERMISSION_PRESETS.map((item) => ({
    ...item,
    label: m(item.label),
    description: m(item.description),
  }));
  const prepareRelay = useAtomCommand(serverEnvironment.prepareRelay, { reportFailure: false });
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const createPairingWords = useAtomCommand(authEnvironment.createPairingWords, {
    reportFailure: false,
  });
  const revoke = useAtomCommand(authEnvironment.revokePairingLink);
  const supportsPush = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.mobilePush === true,
  );
  const canPrepareRelay = useAtomValue(
    serverEnvironment.prepareRelay.permissionAtom(environmentId),
  );
  const permissionsId = useId();
  const createButtonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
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
  const selectedScopes = (preset === "custom" ? customScopes : PERMISSION_SCOPES[preset]).filter(
    (scope) => delegatableScopes.includes(scope),
  );
  const canCreate = selectedScopes.length > 0 && (mode === "direct" || canPrepareRelay);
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
    const result = await settlePromise(async () => {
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
        setOpen(true);
      }}
    >
      <DialogTrigger
        render={
          <Button ref={triggerRef} size="xs-multiline" className="max-w-full">
            <PlusIcon aria-hidden />
            <T>Add device</T>
          </Button>
        }
      />
      <DialogPopup className="max-w-md" initialFocus={canCreate ? createButtonRef : undefined}>
        <DialogHeader>
          <DialogTitle>
            <T>Add a device</T>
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
          <label className="block space-y-2">
            <span className="flex items-baseline gap-2 text-sm font-medium">
              <T>Device name</T>
              <span className="text-xs font-normal text-muted-foreground">
                <T>Optional</T>
              </span>
            </span>
            <Input
              size="comfortable"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={gt`e.g. Living room iPad`}
              dir="auto"
              disabled={pending}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || isImeComposing(event)) return;
                event.preventDefault();
                if (canCreate) void createInvitation();
              }}
            />
          </label>
          <div className="space-y-2">
            <label htmlFor={permissionsId} className="block text-sm font-medium">
              <T>Permissions</T>
            </label>
            <Select
              items={presets}
              value={preset}
              disabled={pending}
              onValueChange={(value) => {
                if (value === null) return;
                if (value === "custom") setCustomScopes(selectedScopes);
                setPreset(value);
              }}
            >
              <SelectTrigger id={permissionsId} size="comfortable">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {presets.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <p className="min-h-10 text-xs leading-5 text-muted-foreground">
              {presets.find((item) => item.value === preset)?.description}
            </p>
          </div>
          {preset === "custom" ? (
            <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-input">
              {AUTH_SCOPE_OPTIONS.filter(({ scope }) => delegatableScopes.includes(scope)).map(
                ({ scope, title, description }) => (
                  <label
                    key={scope}
                    className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-3 transition-colors duration-150 hover:bg-muted/40 has-disabled:cursor-default"
                  >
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
                      {scope === AuthTerminalOperateScope && selectedScopes.includes(scope) ? (
                        <span className="block text-xs text-warning">
                          <T>
                            Terminal commands can read or change files within the server account’s
                            permissions.
                          </T>
                        </span>
                      ) : null}
                    </span>
                  </label>
                ),
              )}
            </div>
          ) : null}
          <div className="min-h-10 text-xs leading-5" aria-live="polite">
            {selectedScopes.length === 0 ? (
              <p className="text-destructive">
                <T>Select at least one permission to continue.</T>
              </p>
            ) : selectedScopes.includes(AuthAccessWriteScope) ? (
              <p className="text-warning">
                <T>This device can also give or revoke access to other devices.</T>
              </p>
            ) : (
              <p className="text-muted-foreground">
                <T>You can revoke this device’s access anytime in Authorized clients.</T>
              </p>
            )}
            {supportsPush && selectedScopes.includes(AuthOrchestrationReadScope) ? (
              <a
                href={`${WEBSITE_URL}/docs/mobile-notifications`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                <T>How to set up mobile notifications</T>
              </a>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button size="comfortable" variant="outline" onClick={close}>
            <T>Cancel</T>
          </Button>
          <Button
            ref={createButtonRef}
            size="comfortable"
            className="w-full sm:w-52"
            disabled={pending || !canCreate}
            aria-busy={pending}
            onClick={() => void createInvitation()}
          >
            {pending ? <Spinner /> : <QrCodeIcon aria-hidden />}
            <span aria-live="polite">
              {pending ? gt`Creating invitation…` : gt`Create invitation`}
            </span>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
