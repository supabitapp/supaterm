import * as Result from "effect/Result";
import {
  linkBackBlockLabel,
  linkBatchFailureLabel,
  linkWithMintedCode,
} from "@supaterm/client-runtime/link-batch";
import { Switch } from "../ui/switch";
import { Checkbox } from "../ui/checkbox";
import { LinkSeveralEnvironmentsDialog } from "./LinkSeveralEnvironments";
import { mintPairingCodeOn } from "~/state/peerPairingCode";
import { useAtomValue } from "@effect/atom-react";
import { linkFormTarget } from "@supaterm/client-runtime/link-form";
import {
  ANOTHER_ADDRESS,
  type LinkPairingInput,
  linkPairing,
  linkRequestFailureMessage,
  staleLinkChoices,
} from "@supaterm/client-runtime/link-request";
import { AuthAccessWriteScope, type AuthMcpClientAccess } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { PeerLinkSummary } from "@supaterm/contracts/peerLink";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { ArrowRightIcon, PlusIcon, UnlinkIcon } from "@supaterm/icons";
import {
  isAtomCommandInterrupted,
  atomCommandFailureMessage,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  canConfigureAutomaticMoves,
  peerLinkAddresses,
  peerLinkHealth,
  peerLinkHealthText,
} from "@supaterm/client-runtime/state/peerLinks";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { textDirection } from "../../textDirection";

import { requestConfirmDialog } from "~/confirmDialog";
import {
  peerLinkEnvironment,
  useLinkableMachines,
  usePeerLinkLists,
  usePeerLinkSources,
  useLinkBackOffers,
  useLinkThroughRoutes,
} from "~/state/peerLinks";
import {
  type EnvironmentPresentation,
  useEnvironment,
  useEnvironments,
} from "~/state/environments";
import {
  useEnvironmentScope,
  useEnvironmentScopeDenied,
  usePreparedConnection,
} from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { accessConfig } from "../auth/ConnectAgentSurface";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { HealthGlyph, healthLabel, healthTone } from "./PeerLinkStatus";
import { linkNeedsAttention } from "@supaterm/client-runtime/environments-map";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { LinkAccessPicker } from "./LinkAccessPicker";
import { LinkAddressWarning, LinkMachineSelect, LinkPairingWait } from "./LinkMachineSelect";
import { SettingsEmptyRow, SettingsRow, SettingsSection } from "./settingsLayout";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useSearchableSetting } from "./settingsSearch";
import { T, useGT, Var, useMessages, getMessages, plural, part } from "gt-react";

// Console log labels for the atom commands.
const UNLINK_COMMAND_LABEL = "unlink environment";
const LINK_COMMAND_LABEL = "link environment";

export const failureToast = (title: string, failure: unknown, fullDescription?: boolean) =>
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title,
      description: failure instanceof Error ? failure.message : String(failure),
      ...(fullDescription ? { data: { fullDescription } } : {}),
    }),
  );

// A PeerLinkError is the linking server's advice, such as how to turn linking on at the peer:
// it is shown whole, since the part a user needs to act on can come last.
const linkFailureToast = (title: string, failure: unknown, message: string) =>
  failureToast(
    title,
    message,
    typeof failure === "object" &&
      failure !== null &&
      "_tag" in failure &&
      failure._tag === "PeerLinkError",
  );

export function LinkedEnvironmentsSections() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const search = searchableSetting("linked-environments");
  const { hosts, listByHost } = usePeerLinkLists();
  const sources = usePeerLinkSources(hosts);
  const { presentationById } = useEnvironments();
  const [request, setRequest] = useState<LinkRequest | null>(null);
  if (request && !sources.some((source) => source.environmentId === request.environmentId)) {
    setRequest(null);
  }
  if (hosts.length === 0) return null;
  const LinkDialog =
    request?.kind === "several" ? LinkSeveralEnvironmentsDialog : LinkEnvironmentDialog;
  const groups = hosts.flatMap((source) => {
    const list = listByHost.get(source.environmentId);
    if (list?.state !== "loaded" || list.links.length === 0) return [];
    return (
      <LinkedEnvironmentGroup key={source.environmentId} source={source} links={list.links}>
        {(link) => (
          <LinkedEnvironmentRow
            key={link.environmentId}
            source={source}
            link={link}
            target={presentationById.get(link.environmentId)?.entry.target.label ?? link.label}
          />
        )}
      </LinkedEnvironmentGroup>
    );
  });
  const pending = hosts.some((host) => listByHost.get(host.environmentId)?.state === "loading");
  const notices = hosts.flatMap(({ environmentId, label }) => {
    const list = listByHost.get(environmentId);
    if (list?.state === "unknown")
      return (
        <SettingsRow
          key={environmentId}
          title={gt`This app may not read the links ${{ label }} holds.`}
        />
      );
    return list?.state === "error" ? (
      <SettingsRow
        key={environmentId}
        title={gt`Could not load links from ${{ source: label }}`}
        description={list.message}
      />
    ) : (
      []
    );
  });
  const empty = !pending && groups.length === 0 && notices.length === 0;
  const actions =
    sources.length > 0 ? (
      <LinkActions
        sources={sources}
        showSeveral={presentationById.size > 2}
        onPick={(kind, environmentId) => setRequest({ kind, environmentId, open: true })}
      />
    ) : null;
  return (
    <SettingsSection id={search.id} title={search.title} headerAction={empty ? null : actions}>
      {empty ? (
        <SettingsEmptyRow
          title={gt`No linked environments`}
          description={gt`Link two machines so agents on one can work on the other.`}
          action={actions}
        />
      ) : null}
      {groups.length > 0 ? <LinkedEnvironmentsTable>{groups}</LinkedEnvironmentsTable> : null}
      {notices}
      {pending ? <SettingsRow title={gt`Loading linked environments…`} role="status" /> : null}
      {request ? (
        <LinkDialog
          key={request.environmentId}
          environmentId={request.environmentId}
          open={request.open}
          onOpenChange={(open) => setRequest({ ...request, open })}
        />
      ) : null}
    </SettingsSection>
  );
}

function LinkedEnvironmentsTable({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <div className="@container/links group/links">
      <div className="grid grid-cols-1 divide-y divide-border/60 px-3 @2xl/links:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1.1fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_auto_auto] @2xl/links:gap-x-2 @2xl/links:px-4">
        <div className="col-span-full hidden grid-cols-subgrid items-center py-2 text-xs font-medium text-muted-foreground @2xl/links:grid">
          <span>
            <T>Agents on</T>
          </span>
          <span className="col-start-3">
            <T>Can work on</T>
          </span>
          <span>{gt({ context: "access level" })`Access`}</span>
          <span>{gt({ context: "state of a link between two machines" })`Status`}</span>
          <span className="hidden w-24 text-center text-balance wrap-anywhere group-has-[[data-slot=switch]]/links:block">{gt`Automatic thread moves`}</span>
        </div>
        {children}
      </div>
    </div>
  );
}

const LINKS_PER_PAGE = 100;

function LinkedEnvironmentGroup({
  source,
  links,
  children,
}: {
  readonly source: EnvironmentPresentation;
  readonly links: ReadonlyArray<PeerLinkSummary>;
  readonly children: (link: PeerLinkSummary) => ReactNode;
}) {
  const gt = useGT();
  const [shown, setShown] = useState(LINKS_PER_PAGE);
  const remaining = links.length - shown;
  return (
    <div className="group/source col-span-full grid grid-cols-subgrid py-2 @2xl/links:py-1.5">
      <h3 className="flex min-w-0 items-center gap-2 self-start py-1 text-sm font-medium @2xl/links:min-h-11 @2xl/links:pointer-fine:min-h-10">
        <EnvironmentMachineIcon
          aria-hidden
          kind={resolveEnvironmentMachineKind(source.serverConfig)}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 wrap-anywhere">
          <span className="@2xl/links:hidden">
            <T>
              Agents on <Var>{source.label}</Var>
            </T>
          </span>
          <span className="hidden @2xl/links:inline" dir={textDirection(source.label)}>
            {source.label}
          </span>
        </span>
        <span className="ml-auto hidden w-28 shrink-0 text-center text-xs text-balance wrap-anywhere text-muted-foreground @max-2xl/links:group-has-[[data-slot=switch]]/source:block">{gt`Automatic thread moves`}</span>
      </h3>
      <ul
        aria-label={source.label}
        className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-2 @2xl/links:col-span-6 @2xl/links:grid-cols-subgrid @2xl/links:gap-x-2"
      >
        {links.slice(0, shown).map(children)}
        {remaining > 0 ? (
          <li className="col-span-full py-2">
            <Button
              variant="outline"
              size="sm"
              onClick={(event) => {
                const lastRow = event.currentTarget.parentElement?.previousElementSibling;
                flushSync(() => setShown(shown + LINKS_PER_PAGE));
                const firstNewRow = lastRow?.nextElementSibling;
                if (firstNewRow instanceof HTMLElement) firstNewRow.focus();
              }}
            >
              {gt`${plural(
                { count: remaining },
                {
                  one: part`Show more (${{ count: remaining }} left)`,
                  other: part`Show more (${{ count: remaining }} left)`,
                },
              )}`}
            </Button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export function AutomaticMovesSetting({
  source,
  link,
  target,
  inGrid = false,
}: {
  readonly inGrid?: boolean;
  readonly source: EnvironmentPresentation;
  readonly link: PeerLinkSummary;
  readonly target: string;
}) {
  const gt = useGT();
  const command = peerLinkEnvironment.setAutomaticMoves;
  const canChange = useAtomValue(command.permissionAtom(source.environmentId));
  const update = useAtomCommand(command);
  const [saving, setSaving] = useState(false);
  if (!canChange || link.fleet || !canConfigureAutomaticMoves(link)) return null;
  const change = async (enabled: boolean) => {
    setSaving(true);
    const result = await update({
      environmentId: source.environmentId,
      input: { environmentId: link.environmentId, linkedAt: link.linkedAt, enabled },
    });
    setSaving(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      failureToast(gt`Could not update automatic thread moves`, squashAtomCommandFailure(result));
    }
  };
  const toggle = (
    <Switch
      aria-label={gt`Allow automatic thread moves from ${{ from: source.label }} to ${{ to: target }}`}
      hitArea="comfortable"
      checked={link.automaticThreadMoves === true}
      disabled={saving}
      onCheckedChange={change}
    />
  );
  if (inGrid) return toggle;
  return (
    <label className="flex min-h-10 w-full cursor-pointer touch-manipulation items-center justify-between gap-3 text-xs has-disabled:cursor-default pointer-coarse:min-h-11">
      <span className="min-w-0 text-foreground">{gt`Automatic thread moves`}</span>
      {toggle}
    </label>
  );
}

function LinkedEnvironmentRow({
  source,
  link,
  target,
}: {
  readonly source: EnvironmentPresentation;
  readonly link: PeerLinkSummary;
  readonly target: string;
}) {
  const messages = useMessages();
  const gt = useGT();
  const nowMinute = useNowMinute();
  const health = peerLinkHealth(link, DateTime.makeUnsafe(nowMinute));
  const canUnlink = useAtomValue(peerLinkEnvironment.unlink.permissionAtom(source.environmentId));
  const { busy, forget } = useForgetPeerLink(source, {
    environmentId: link.environmentId,
    label: target,
  });
  const attention = linkNeedsAttention(health);
  const forgetLabel = gt`Forget link from ${{ source: source.label }} to ${{ target }}`;
  return (
    <li
      tabIndex={-1}
      className="col-span-full -mx-2 grid min-h-11 grid-cols-subgrid items-center gap-y-1 rounded-lg p-2 text-xs wrap-anywhere hover:bg-foreground/[0.035] @2xl/links:pointer-fine:min-h-10 @2xl/links:py-1"
    >
      <ArrowRightIcon
        role="img"
        aria-label={gt({ context: "between two machine names: A links to B" })`links to`}
        className="size-3.5 text-muted-foreground"
      />
      <span className="text-sm" dir={textDirection(target)}>
        {target}
      </span>
      <div className="col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground @2xl/links:col-span-2 @2xl/links:col-start-3 @2xl/links:grid @2xl/links:grid-cols-subgrid">
        <span>
          {link.fleet ? gt`Through the fleet` : messages(accessConfig[link.access].label)}
        </span>
        <span
          className={cn(
            "grid grid-cols-[auto_1fr] items-center gap-1.5",
            attention && healthTone(health),
          )}
        >
          <HealthGlyph health={health} />
          {healthLabel(health, gt)}
        </span>
      </div>
      <div className="col-start-3 row-span-2 row-start-1 flex justify-center @2xl/links:col-start-5 @2xl/links:row-span-1">
        <AutomaticMovesSetting inGrid source={source} link={link} target={target} />
      </div>
      {canUnlink && !link.fleet ? (
        <div className="col-start-4 row-span-2 row-start-1 justify-self-end @2xl/links:col-start-6 @2xl/links:row-span-1">
          <SharedTooltipTrigger
            label={forgetLabel}
            render={
              <Button
                size="xs"
                variant="ghost-destructive"
                aria-label={forgetLabel}
                aria-busy={busy}
                disabled={busy}
                onClick={() => void forget()}
              >
                {busy ? <Spinner aria-hidden /> : <UnlinkIcon aria-hidden className="size-4" />}
              </Button>
            }
          />
        </div>
      ) : null}
      {attention ? (
        <div className="col-[2/-1] min-w-0 pb-1 text-muted-foreground">
          <p>{peerLinkHealthText(health, messages)}</p>
          <p>{peerLinkAddresses(link).join(", ")}</p>
        </div>
      ) : null}
    </li>
  );
}

interface LinkRequest {
  readonly kind: "single" | "several";
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
}

function LinkActions({
  sources,
  showSeveral,
  onPick,
}: {
  readonly sources: ReadonlyArray<EnvironmentPresentation>;
  readonly showSeveral: boolean;
  readonly onPick: (kind: LinkRequest["kind"], environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-2">
      {showSeveral ? (
        <LinkFromButton
          sources={sources}
          variant="ghost-muted"
          onPick={(environmentId) => onPick("several", environmentId)}
        >
          {gt`Link several…`}
        </LinkFromButton>
      ) : null}
      <LinkFromButton sources={sources} onPick={(environmentId) => onPick("single", environmentId)}>
        <PlusIcon aria-hidden />
        {gt({ context: "verb, links an environment" })`Link`}
      </LinkFromButton>
    </div>
  );
}

function LinkFromButton({
  sources,
  variant = "outline",
  onPick,
  children,
}: {
  readonly sources: ReadonlyArray<EnvironmentPresentation>;
  readonly variant?: "outline" | "ghost-muted";
  readonly onPick: (environmentId: EnvironmentId) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const only = sources.length === 1 ? sources[0] : undefined;
  const button = (
    <Button
      size="sm"
      variant={variant}
      onClick={only ? () => onPick(only.environmentId) : undefined}
    >
      {children}
    </Button>
  );
  if (only) return button;
  return (
    <Menu>
      <MenuTrigger render={button} />
      <MenuPopup align="end">
        {sources.map((source) => (
          <MenuItem key={source.environmentId} onClick={() => onPick(source.environmentId)}>
            {gt({
              context: "menu item: choose the source of an environment link",
            })`From ${{ source: source.label }}`}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

export interface LinkEnvironmentPrefill {
  readonly choice: string | null;
  /** The access picked at first, for a flow that needs more than the default. */
  readonly access?: AuthMcpClientAccess;
  readonly address?: string;
  /** With `address`: more addresses for the same machine, used while `address` is left as is. */
  readonly alternateAddresses?: ReadonlyArray<string>;
  /** The addresses are the linking machine's own saved ones: a code got through a link uses them. */
  readonly saved?: boolean;
  /** With `address`: the machine that must answer there, while the address is left as is. */
  readonly expected?: { readonly environmentId: EnvironmentId; readonly label: string };
  readonly through?: {
    readonly viaEnvironmentId: EnvironmentId;
    readonly environmentId: EnvironmentId;
    readonly label: string;
  };
}

export function LinkEnvironmentDialog({
  environmentId,
  open,
  onOpenChange,
  onLinked,
  prefill,
}: {
  readonly environmentId: EnvironmentId;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Runs once a link is made, before the dialog closes. */
  readonly onLinked?: () => void;
  readonly prefill?: LinkEnvironmentPrefill;
}) {
  const gt = useGT();
  const m = useMessages();
  const setOpen = onOpenChange;
  const source = useEnvironment(environmentId);
  const saved = useLinkableMachines(environmentId, open);
  const routes = useLinkThroughRoutes(environmentId, open);
  const machines = [
    ...saved,
    ...[...routes.values()].flatMap((route) =>
      saved.some((machine) => machine.environmentId === route.environmentId)
        ? []
        : [
            {
              environmentId: route.environmentId,
              label: route.label,
              machine: "server" as const,
              connected: false,
              ...(route.irohRelayUrls === undefined ? {} : { irohRelayUrls: route.irohRelayUrls }),
              linked: false,
              saved: null,
              urls: route.urls,
            },
          ],
    ),
  ];
  const [choice, setChoice] = useState<string | null>(prefill?.choice ?? null);
  const [address, setAddress] = useState(prefill?.address ?? "");
  // Kept with the target it was pasted for, so it never goes to another machine or address.
  const [pasted, setPasted] = useState({ key: "", code: "" });
  // The target the user chose to paste a code for while this app could not create one.
  const [manualFor, setManualFor] = useState<string | null>(null);
  const [access, setAccess] = useState<AuthMcpClientAccess>(prefill?.access ?? "approval-required");
  const [busy, setBusy] = useState(false);
  const [mintFailed, setMintFailed] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const inFlight = useRef(false);
  const formId = useId();
  const link = useAtomCommand(peerLinkEnvironment.link, { label: LINK_COMMAND_LABEL });
  const linkOnTarget = useAtomCommand(peerLinkEnvironment.link, {
    label: "link environment back",
    reportFailure: false,
    reportDefect: false,
  });
  const pairThrough = useAtomCommand(peerLinkEnvironment.pairLink, {
    label: "pair link through a linked environment",
    reportFailure: false,
    reportDefect: false,
  });
  const [throughFailed, setThroughFailed] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const [alsoLinkBack, setAlsoLinkBack] = useState(false);
  const {
    selected,
    machine,
    needsAddress,
    key: targetKey,
  } = linkFormTarget(machines, { choice, address });
  const prefilledAddress =
    selected === ANOTHER_ADDRESS && address.trim() === (prefill?.address ?? "").trim();
  const prefilledThrough = prefilledAddress ? (prefill?.through ?? null) : null;
  const prefilledExpected = prefilledAddress ? (prefill?.expected ?? null) : null;
  const targetId = machine?.environmentId ?? null;
  const prepared = usePreparedConnection(targetId);
  const mayMint = useEnvironmentScope(targetId, AuthAccessWriteScope);
  const mintDenied = useEnvironmentScopeDenied(targetId, AuthAccessWriteScope);
  const pairingCode = pasted.key === targetKey ? pasted.code : "";
  const failedHere = targetId !== null && mintFailed.has(targetId);
  const pairingInput = {
    machine: machine ?? undefined,
    needsAddress,
    prepared: Option.isSome(prepared),
    access: mayMint ? "granted" : mintDenied ? "denied" : "pending",
    mintFailed: failedHere,
    pasted: pairingCode.trim().length > 0,
    pasteChosen: manualFor === targetKey,
  } satisfies LinkPairingInput;
  const pairing = linkPairing(pairingInput);
  // Dropped during render, keyed off the machine's own state rather than the form shown.
  const stale = staleLinkChoices(pairingInput);
  if (stale.mintFailed) {
    setMintFailed((failed) => new Set([...failed].filter((id) => id !== targetId)));
  }
  if (stale.pasteChosen) setManualFor(null);
  const canMint = pairing.kind === "mint";
  // Minting with this client's own session there comes first: it needs no third machine. A pasted
  // code wins over a route, even one that shows up after the paste.
  const throughCandidate = pairingInput.pasted
    ? null
    : (prefilledThrough ?? (targetId === null || canMint ? null : (routes.get(targetId) ?? null)));
  const via = useEnvironment(throughCandidate?.viaEnvironmentId ?? null);
  const mayPairThrough = useAtomValue(
    peerLinkEnvironment.pairLink.permissionAtom(
      throughCandidate?.viaEnvironmentId ?? null,
      throughCandidate === null
        ? undefined
        : { environmentId: throughCandidate.environmentId, access },
    ),
  );
  const through =
    throughCandidate !== null &&
    via !== null &&
    mayPairThrough &&
    !throughFailed.has(throughCandidate.environmentId)
      ? throughCandidate
      : null;
  const waiting =
    through === null && (pairing.kind === "checking" || pairing.kind === "unavailable")
      ? pairing
      : null;
  const linkBack = useLinkBackOffers(environmentId, targetId === null ? [] : [targetId], open);
  const backOffer = linkBack.offerFor(targetId);
  const ready =
    through !== null ||
    (selected !== null &&
      (!needsAddress || address.trim().length > 0) &&
      (canMint || pairingCode.trim().length > 0));
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setChoice(prefill?.choice ?? null);
      setAddress(prefill?.address ?? "");
      setPasted({ key: "", code: "" });
      setManualFor(null);
      setAccess(prefill?.access ?? "approval-required");
      setMintFailed(new Set());
      setThroughFailed(new Set());
      setAlsoLinkBack(false);
    }
  };
  const resolveThrough = async (
    target: NonNullable<typeof through>,
    saved: ReadonlyArray<string> | null,
  ) => {
    const asked = await pairThrough({
      environmentId: target.viaEnvironmentId,
      input: { environmentId: target.environmentId, access },
    });
    if (asked._tag === "Success" && asked.value.type === "credential") {
      // A link the source has stays at its own addresses, not the other machine's.
      const [url, ...alternateUrls] = saved ?? asked.value.urls;
      if (url !== undefined) {
        return {
          url,
          ...(asked.value.irohRelayUrls === undefined
            ? {}
            : { irohRelayUrls: asked.value.irohRelayUrls }),
          ...(alternateUrls.length > 0 ? { alternateUrls } : {}),
          expectedEnvironmentId: asked.value.environmentId,
          expectedLabel: asked.value.label,
          pairingCode: asked.value.credential,
        };
      }
    }
    if (asked._tag === "Failure" && isAtomCommandInterrupted(asked)) return null;
    setThroughFailed((failed) => new Set(failed).add(target.environmentId));
    failureToast(
      gt`${{ via: via?.label ?? "" }} could not get a pairing code from ${{ target: target.label }}`,
      gt`Enter its address and a pairing code from it instead.`,
    );
    return null;
  };
  const resolvePairingCode = async () => {
    if (!canMint || targetId === null) return pairingCode.trim();
    const minted = await mintPairingCodeOn(targetId, access);
    if (Result.isSuccess(minted)) return minted.success;
    setMintFailed((failed) => new Set(failed).add(targetId));
    failureToast(gt`Could not link the environment`, linkRequestFailureMessage(minted.failure, m));
    return null;
  };
  const submit = async () => {
    const [url, ...alternateUrls] =
      machine !== null && !needsAddress
        ? machine.urls
        : prefilledAddress
          ? [address.trim(), ...(prefill?.alternateAddresses ?? [])]
          : [address.trim()];
    if (inFlight.current || !ready || url === undefined) return;
    inFlight.current = true;
    setBusy(true);
    const throughInput =
      through === null
        ? null
        : await resolveThrough(
            through,
            prefilledAddress && prefill?.saved ? [url, ...alternateUrls] : null,
          );
    const code = through === null ? await resolvePairingCode() : null;
    const result =
      through !== null
        ? throughInput === null
          ? null
          : await link({ environmentId, input: { ...throughInput, access } })
        : code === null
          ? null
          : await link({
              environmentId,
              input: {
                url,
                ...(alternateUrls.length > 0 ? { alternateUrls } : {}),
                ...(machine !== null && !needsAddress
                  ? {
                      expectedEnvironmentId: machine.environmentId,
                      expectedLabel: machine.label,
                      ...(machine.irohRelayUrls === undefined
                        ? {}
                        : { irohRelayUrls: machine.irohRelayUrls }),
                    }
                  : prefilledExpected !== null
                    ? {
                        expectedEnvironmentId: prefilledExpected.environmentId,
                        expectedLabel: prefilledExpected.label,
                      }
                    : {}),
                pairingCode: code,
                access,
              },
            });
    const back =
      result?._tag === "Success" &&
      alsoLinkBack &&
      backOffer.kind === "offered" &&
      linkBack.source !== null &&
      targetId !== null &&
      result.value.environmentId === targetId
        ? await linkWithMintedCode({
            machine: linkBack.source,
            access,
            mint: mintPairingCodeOn,
            link: async (input) => {
              const reverse = await linkOnTarget({ environmentId: targetId, input });
              return reverse._tag === "Success"
                ? Result.succeed(reverse.value)
                : Result.fail(squashAtomCommandFailure(reverse));
            },
          })
        : null;
    inFlight.current = false;
    setBusy(false);
    if (result === null) return;
    if (result._tag === "Success") {
      const names = { source: source?.label ?? "", target: result.value.label };
      toastManager.add({
        type: "success",
        title:
          back?.kind === "linked"
            ? gt`Linked ${{ source: names.source }} and ${{ target: names.target }} both ways`
            : gt`Linked ${{ label: result.value.label }}`,
      });
      if (back?.kind === "failed") {
        failureToast(
          gt`Could not link ${{ target: names.target }} back to ${{ source: names.source }}`,
          back.detail ?? linkBatchFailureLabel(back.failure, await getMessages()),
        );
      }
      onLinked?.();
      handleOpenChange(false);
    } else if (!isAtomCommandInterrupted(result)) {
      linkFailureToast(
        gt`Could not link the environment`,
        squashAtomCommandFailure(result),
        atomCommandFailureMessage(result, await getMessages()),
      );
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return;
        handleOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {source === null ? (
              <T>Link an environment</T>
            ) : through !== null ? (
              gt`Link ${{ source: source.label }} to ${{ target: through.label }}`
            ) : machine === null ? (
              gt`Link ${{ label: source.label }} to another machine`
            ) : (
              gt`Link ${{ source: source.label }} to ${{ target: machine.label }}`
            )}
          </DialogTitle>
          <DialogDescription>
            <T>
              Agents here can then launch, message and wait on threads there. It appears under
              Authorized clients in that environment's Sharing & access, where it can be revoked.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="space-y-4"
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {machines.length > 0 && (through === null || through !== prefilledThrough) ? (
              <LinkMachineSelect
                machines={machines}
                value={selected}
                disabled={busy}
                onChange={(next) => {
                  if (next !== selected) setAlsoLinkBack(false);
                  setChoice(next);
                }}
              />
            ) : null}
            {machine?.linked ? (
              <p className="text-xs text-muted-foreground">
                <T>Already linked. Linking again renews it with the access you pick.</T>
              </p>
            ) : null}
            {through !== null ? (
              <p className="text-xs text-muted-foreground">
                {gt`${{ via: via?.label ?? "" }} links to ${{ target: through.label }} at full access, so it gets the pairing code. No code to paste.`}
              </p>
            ) : null}
            {needsAddress && through === null ? (
              <label className="grid gap-1.5">
                <Label render={<span />}>
                  <T>Address</T>
                </Label>
                <Input
                  value={address}
                  onChange={(event) => {
                    setAddress(event.target.value);
                    if (choice === null) setChoice(ANOTHER_ADDRESS);
                  }}
                  placeholder="https://box.example.ts.net"
                  disabled={busy}
                  autoFocus={machines.length === 0}
                  nativeInput
                  spellCheck={false}
                />
                {machine !== null ? (
                  <span className="block text-xs text-muted-foreground">
                    <T>
                      This app has no address for <Var>{machine.label}</Var> that another machine
                      can reach. Enter its https or Tailscale address.
                    </T>
                  </span>
                ) : null}
              </label>
            ) : null}
            {needsAddress && through === null && address.trim() ? (
              <LinkAddressWarning address={address} />
            ) : null}
            {selected === null || canMint || through !== null ? null : waiting !== null &&
              machine !== null ? (
              <LinkPairingWait
                machine={machine}
                pairing={waiting}
                disabled={busy}
                onUseCode={() => setManualFor(targetKey)}
              />
            ) : (
              <label className="grid gap-1.5">
                <Label render={<span />}>
                  <T>Pairing code</T>
                </Label>
                <Input
                  data-broadcast-field
                  value={pairingCode}
                  onChange={(event) => setPasted({ key: targetKey, code: event.target.value })}
                  placeholder={
                    machine === null
                      ? gt`From Sharing & access there, or supaterm pair`
                      : gt`Paste the code`
                  }
                  disabled={busy}
                  autoComplete="one-time-code"
                  nativeInput
                  spellCheck={false}
                />
                {machine !== null && pairing.kind === "manual" && pairing.denied ? (
                  <span className="block text-xs text-muted-foreground">
                    <T>
                      Your session on <Var>{machine.label}</Var> cannot create pairing codes.
                    </T>
                  </span>
                ) : null}
                {machine !== null ? (
                  <span className="block text-xs text-muted-foreground">
                    <T>
                      On <Var>{machine.label}</Var>, open Settings → Sharing & access → Pair a
                      device. Create an invitation, then copy its code from Authorized clients.
                    </T>
                  </span>
                ) : null}
              </label>
            )}
            <LinkAccessPicker value={access} onChange={setAccess} disabled={busy} />
            {machine === null || source === null ? null : backOffer.kind === "offered" ? (
              <label className="flex cursor-pointer items-start gap-2.5 text-sm has-data-disabled:cursor-default">
                <Checkbox
                  checked={alsoLinkBack}
                  disabled={busy}
                  onCheckedChange={setAlsoLinkBack}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-medium text-foreground">
                    {gt`Also link ${{ target: machine.label }} back to ${{ source: source.label }}`}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {gt`Agents on ${{ target: machine.label }} can then work on ${{ source: source.label }} too.`}
                  </span>
                </span>
              </label>
            ) : backOffer.kind === "blocked" ? (
              <p className="text-xs text-muted-foreground">
                {linkBackBlockLabel(
                  backOffer.reason,
                  { source: source.label, target: machine.label },
                  m,
                )}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <DialogClose disabled={busy} render={<Button variant="outline" type="button" />}>
            <T>Cancel</T>
          </DialogClose>
          <Button form={formId} type="submit" disabled={busy || !ready}>
            {busy ? gt`Linking…` : gt({ context: "verb, links an environment" })`Link`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

type LinkEndpoint = Pick<EnvironmentPresentation, "environmentId" | "label">;

export function useForgetPeerLink(source: LinkEndpoint, target: LinkEndpoint) {
  const gt = useGT();
  const unlink = useAtomCommand(peerLinkEnvironment.unlink, { label: UNLINK_COMMAND_LABEL });
  const [busy, setBusy] = useState(false);
  const unlinkTarget = async () => {
    setBusy(true);
    const result = await unlink({
      environmentId: source.environmentId,
      input: { environmentId: target.environmentId },
    });
    setBusy(false);
    if (result._tag === "Success") {
      if (result.value.removed && result.value.endedThere !== true) {
        toastManager.add({
          type: "warning",
          title: gt`${{ label: target.label }} did not answer`,
          description: gt`Revoke "Supaterm · …" in ${{ label: target.label }}'s Sharing & access to end the session there too.`,
        });
      }
    } else if (!isAtomCommandInterrupted(result)) {
      failureToast(gt`Could not forget the link`, squashAtomCommandFailure(result));
    }
  };
  const forget = async () => {
    const confirmed = await (requestConfirmDialog(
      gt`Stop agents on ${{ source: source.label }} from working on ${{ target: target.label }}? ${{ source: source.label }} forgets the link, and its session on ${{ target: target.label }} ends too if it answers.`,
      { variant: "destructive" },
    ) ?? Promise.resolve(false));
    if (confirmed) await unlinkTarget();
  };
  return { busy, forget, forgetExpired: unlinkTarget };
}
