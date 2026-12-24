import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useId, useState } from "react";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { SimlockDeviceHostConfig } from "@supaterm/contracts/device";
import {
  isSecretReference,
  type SettingsSecretValue,
} from "@supaterm/contracts/settingsSecretValue";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { CheckIcon, TriangleAlertIcon, XIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { deviceSimlockIdentityCheck } from "../../state/device";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { formatEnvironmentQueryError } from "../../state/query";

import { CommandBlock } from "../CommandBlock";
import { Button, InlineButton } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import {
  planSimlockDeviceHostSave,
  simlockTokenForGateway,
  simlockGatewayOrigin,
  type SimlockHostEnvironment,
  type SimlockHostPatch,
  type SimlockTokenEntry,
} from "./simlockDeviceHostsSettings.logic";

const machineGatewaysAtom = environmentAtomList("web-simlock-machine-gateways", (environmentId) =>
  deviceSimlockIdentityCheck({ environmentId, input: {} }),
);

const NO_CHECK = Atom.make(AsyncResult.initial()).pipe(Atom.withLabel("simlock-identity:none"));

export function SimlockDeviceHostEditor(props: {
  host: SimlockDeviceHostConfig;
  isNew: boolean;
  removed: boolean;
  environments: ReadonlyArray<SimlockHostEnvironment>;
  busy: boolean;
  onSave: (patches: ReadonlyArray<SimlockHostPatch>) => void;
  onClose: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [draft, setDraft] = useState(props.host);
  const [editedUrl, setEditedUrl] = useState<string | null>(null);
  const machineGateways = useAtomValue(
    machineGatewaysAtom(
      environmentIdsKey(
        props.isNew ? props.environments.map((environment) => environment.environmentId) : [],
      ),
    ),
  );
  const detectedUrl = machineGateways
    .map((result) => Option.getOrUndefined(AsyncResult.value(result))?.gatewayUrl)
    .find(Boolean);
  const gatewayUrl = editedUrl ?? (draft.gatewayUrl || detectedUrl || "");
  const [tokens, setTokens] = useState<ReadonlyMap<EnvironmentId, SimlockTokenEntry>>(new Map());
  const next: SimlockDeviceHostConfig = {
    ...draft,
    label: draft.label.trim(),
    gatewayUrl: gatewayUrl.trim(),
  };
  const [invalidTokens, setInvalidTokens] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const plan = planSimlockDeviceHostSave(props.environments, next, tokens, messages);
  const origin = simlockGatewayOrigin(next.gatewayUrl);
  const problem = props.removed
    ? gt`This device host no longer exists.`
    : "problem" in plan
      ? plan.problem
      : invalidTokens.size > 0
        ? gt`Enter a valid secret reference.`
        : null;
  const several = props.environments.length > 1;
  const tokensLabelId = useId();

  const limit = (
    field: "maxLeases" | "maxLeaseMinutes",
    label: string,
    min: number,
    max: number,
  ) => (
    <label className="block space-y-1.5">
      <span className="flex items-baseline justify-between gap-2">
        {label}{" "}
        <span className="text-xs text-muted-foreground tabular-nums">
          {min}–{max}
        </span>
      </span>
      <Input
        type="number"
        min={min}
        max={max}
        value={Number.isNaN(draft[field]) ? "" : draft[field]}
        disabled={props.busy}
        onChange={(event) => {
          const value = event.target.valueAsNumber;
          setDraft((current) => ({ ...current, [field]: value }));
        }}
      />
    </label>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onClose();
      }}
    >
      <DialogPopup showCloseButton={!props.busy}>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if ("patches" in plan && problem === null && !props.busy) props.onSave(plan.patches);
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.isNew ? gt`Add Simlock host` : gt`Edit Simlock host`}</DialogTitle>
            <DialogDescription>
              {several
                ? gt`Each selected environment's server leases devices from your Simlock gateway with its own agent token, and releases them when they close.`
                : gt`The environment's server leases devices from your Simlock gateway and releases them when they close.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <label className="block space-y-1.5 text-sm">
              <span>
                <T>Name</T>
              </span>
              <Input
                autoFocus
                required
                value={draft.label}
                disabled={props.busy}
                onChange={(event) => {
                  const label = event.target.value;
                  setDraft((current) => ({ ...current, label }));
                }}
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span>
                <T>Gateway URL</T>
              </span>
              <Input
                required
                type="url"
                placeholder="https://gateway.example.ts.net:4700"
                value={gatewayUrl}
                disabled={props.busy}
                onChange={(event) => {
                  setEditedUrl(event.target.value);
                  if (simlockGatewayOrigin(event.target.value.trim()) !== origin)
                    setInvalidTokens(new Set());
                }}
              />
            </label>
            <div
              className="space-y-3"
              role={several ? "group" : undefined}
              aria-labelledby={several ? tokensLabelId : undefined}
            >
              {several ? (
                <p id={tokensLabelId} className="text-sm">
                  <T>Agent tokens</T>
                </p>
              ) : null}
              {props.environments.map((environment) => (
                <SimlockTokenField
                  key={`${environment.environmentId}:${origin}`}
                  environmentId={environment.environmentId}
                  environmentLabel={several ? environment.label : null}
                  hostId={props.isNew ? null : props.host.id}
                  gatewayUrl={origin}
                  {...simlockTokenForGateway(
                    environment,
                    next.id,
                    origin,
                    tokens.get(environment.environmentId),
                  )}
                  busy={props.busy}
                  onChange={(token) =>
                    setTokens((current) => new Map(current).set(environment.environmentId, token))
                  }
                  onValidityChange={(valid) =>
                    setInvalidTokens((current) => {
                      const nextInvalid = new Set(current);
                      if (valid) nextInvalid.delete(environment.environmentId);
                      else nextInvalid.add(environment.environmentId);
                      return nextInvalid;
                    })
                  }
                />
              ))}
              <div className="space-y-2 text-xs text-muted-foreground">
                <p>
                  {several ? (
                    <T>
                      Create one per environment with this command, or leave it blank to add it
                      later.
                    </T>
                  ) : (
                    <T>Create one with this command, or leave it blank to add it later.</T>
                  )}
                </p>
                <CommandBlock
                  wrap
                  className="text-xs text-foreground"
                  command="simlock --gateway token create --role agent"
                />
                <p>
                  <T>
                    A blank token uses the machine's <code>AGENT_DEVICE_DAEMON_AUTH_TOKEN</code>{" "}
                    when its <code>AGENT_DEVICE_DAEMON_BASE_URL</code> is this gateway.
                  </T>
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-3 text-sm">
                {limit("maxLeases", gt`Devices at once`, 1, 20)}
                {limit("maxLeaseMinutes", gt`Lease minutes`, 5, 240)}
              </div>
              <p className="text-xs text-muted-foreground">
                {props.isNew
                  ? gt`A lease ends after the lease minutes even while in use.`
                  : gt`A lease ends after the lease minutes even while in use. Saving restarts this host, which releases its devices.`}
              </p>
            </div>
            {problem === null || !gatewayUrl ? null : (
              <p className="text-xs text-destructive" role="alert">
                {problem}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={props.busy} onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={props.busy || problem !== null}>
              {props.busy ? <Spinner size="xs" /> : null} <T>Save host</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function SimlockTokenField(props: {
  environmentId: EnvironmentId;
  environmentLabel: string | null;
  hostId: string | null;
  gatewayUrl: string | null;
  token: SimlockTokenEntry;
  saved: SettingsSecretValue;
  busy: boolean;
  onChange: (token: SimlockTokenEntry) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const id = useId();
  const sources = useSecretSources(props.environmentId);
  const [inputKey, setInputKey] = useState(0);
  const [checking, setChecking] = useState(props.token.kind === "saved");
  const name =
    props.environmentLabel === null
      ? gt`Agent token`
      : gt`Agent token · ${{ label: props.environmentLabel }}`;
  const savedLiteral = typeof props.saved === "string" && props.saved !== "";
  const entered =
    props.token.kind !== "new"
      ? ""
      : typeof props.token.value === "string"
        ? props.token.value.trim()
        : props.token.value;
  const change = (value: SettingsSecretValue | undefined) => {
    if (!props.gatewayUrl) return;
    setChecking(false);
    props.onChange(
      value
        ? { kind: "new", value, origin: props.gatewayUrl }
        : savedLiteral
          ? { kind: "saved" }
          : { kind: "cleared" },
    );
  };
  const identityAtom =
    !checking || props.gatewayUrl === null
      ? NO_CHECK
      : deviceSimlockIdentityCheck({
          environmentId: props.environmentId,
          input: {
            gatewayUrl: props.gatewayUrl,
            ...(entered
              ? { agentToken: entered }
              : props.token.kind === "saved" && props.hostId !== null
                ? { hostId: props.hostId }
                : {}),
          },
        });
  const check = useAtomValue(identityAtom);
  const refresh = useAtomRefresh(identityAtom);
  const result =
    !checking || props.gatewayUrl === null
      ? null
      : check._tag === "Initial" || check.waiting
        ? { tone: "text-muted-foreground", icon: <Spinner size="xs" />, text: <T>Checking…</T> }
        : check._tag === "Success"
          ? {
              tone: "text-muted-foreground",
              icon: <CheckIcon className="size-3 text-success-foreground" />,
              text:
                check.value.tokenSource === "env"
                  ? gt`Using this machine's agent-device token (${{ signedInAs: check.value.signedInAs }}).`
                  : gt`Accepted as ${{ signedInAs: check.value.signedInAs }}.`,
            }
          : {
              ...(props.token.kind === "cleared"
                ? { tone: "text-muted-foreground", icon: null }
                : { tone: "text-destructive", icon: <TriangleAlertIcon className="size-3" /> }),
              text: formatEnvironmentQueryError(check.cause, m),
            };
  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className={
          props.environmentLabel === null
            ? "block text-sm"
            : "block text-xs text-muted-foreground wrap-anywhere"
        }
      >
        {props.environmentLabel ?? name}
      </label>
      <div className="flex items-center gap-2">
        <SecretSourceInput
          key={inputKey}
          id={id}
          aria-label={name}
          environmentId={props.environmentId}
          className="min-w-0 flex-1"
          configured={props.token.kind === "saved" && typeof props.saved === "string"}
          value={
            props.token.kind === "new"
              ? props.token.value
              : props.token.kind === "saved" && isSecretReference(props.saved)
                ? props.saved
                : ""
          }
          sources={sources}
          onValidityChange={props.onValidityChange}
          onSecretChange={change}
          disabled={props.busy || !props.gatewayUrl}
          onChange={(event) => change(event.target.value)}
        />
        {props.token.kind !== "cleared" ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-destructive"
            aria-label={gt`Clear agent token`}
            disabled={props.busy}
            onClick={() => {
              setChecking(false);
              props.onChange({ kind: "cleared" });
              props.onValidityChange(true);
              setInputKey((key) => key + 1);
            }}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>
      <div className="flex items-start justify-between gap-3 text-xs pointer-coarse:items-center">
        <p role="status" className={cn("flex min-w-0 items-start gap-1.5", result?.tone)}>
          {result?.icon ? (
            <span aria-hidden className="flex h-4 shrink-0 items-center">
              {result.icon}
            </span>
          ) : null}
          {result ? (
            <span className="min-w-0 wrap-anywhere">
              {props.environmentLabel === null ? null : (
                <span className="sr-only">{props.environmentLabel}: </span>
              )}
              {result.text}
            </span>
          ) : null}
        </p>
        <InlineButton
          touchTarget="padded"
          disabled={props.busy || !props.gatewayUrl || (checking && check.waiting)}
          onClick={() => (checking ? refresh() : setChecking(true))}
        >
          <T>Test connection</T>
        </InlineButton>
      </div>
    </div>
  );
}
