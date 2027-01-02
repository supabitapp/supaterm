import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect, type StaticScreenProps } from "@react-navigation/native";
import {
  fleetConsentText,
  fleetInvitationUrl,
  fleetJoinCommand,
} from "@supaterm/client-runtime/state/fleet";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetInvitation } from "@supaterm/contracts/fleet";
import * as DateTime from "effect/DateTime";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react-native";
import { useCallback, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { fleetEnvironment, fleetHostsAtom, readInviter } from "../../../state/fleet";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  type CreatedLink,
  PairingWordsRow,
  readAccessBeforeLink,
  shareLink,
  useCreatedLink,
} from "../access/SettingsPairingLinkRouteScreen";
import { useEnvironmentAccess } from "../access/useEnvironmentAccess";
import { SettingsNote } from "../components/SettingsNote";
import { SettingsScreen } from "../components/SettingsScreen";
import { SettingsSection } from "../components/SettingsSection";
import { useComputerSymbols } from "./FleetMemberRow";

const QUIET = { reportFailure: false, reportDefect: false } as const;

/** Adds computers to the fleet `environmentId` is in: connected ones here, others by invitation. */
export function SettingsFleetAddComputerRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const { environmentId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen title={gt`Add computer`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text textRole="body" className="px-4 text-foreground-muted">
          {fleetConsentText("computer", m)}
        </Text>
        <ConnectedComputers environmentId={environmentId} />
        <AnotherComputer environmentId={environmentId} />
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function useInvite(environmentId: EnvironmentId) {
  const invite = useAtomCommand(fleetEnvironment.invite, QUIET);
  return () => invite({ environmentId, input: { kind: "computer", words: true } });
}

/** What went wrong, for the row or section it went wrong in. */
function useProblem() {
  const gt = useGT();
  const m = useMessages();
  return (result: AsyncResult.Failure<unknown, unknown>) =>
    isAtomCommandInterrupted(result)
      ? gt`The connection dropped before this finished.`
      : atomCommandFailureMessage(result, m);
}

function ConnectedComputers({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const hosts = useAtomValue(fleetHostsAtom);
  const symbolOf = useComputerSymbols();
  const invite = useInvite(environmentId);
  const join = useAtomCommand(fleetEnvironment.join, QUIET);
  const problemOf = useProblem();
  const allowed = useAtomValue(fleetEnvironment.invite.permissionAtom(environmentId));
  const inFlight = useRef(false);
  const [adding, setAdding] = useState<EnvironmentId | null>(null);
  const [added, setAdded] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const [problems, setProblems] = useState<ReadonlyMap<EnvironmentId, string>>(new Map());

  const addOne = async (target: EnvironmentId): Promise<string | null> => {
    const invited = await invite();
    if (invited._tag === "Failure") return problemOf(invited);
    const inviter = readInviter(environmentId);
    const invitation = inviter === null ? null : fleetInvitationUrl(invited.value, inviter);
    if (invitation === null) {
      return gt`The computer in the fleet has no address this one can use. Turn on Encrypted Relay there, or use its HTTPS or Tailscale address.`;
    }
    const joined = await join({ environmentId: target, input: { invitation } });
    return joined._tag === "Success" ? null : problemOf(joined);
  };
  const add = async (target: EnvironmentId) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setAdding(target);
    setProblems((current) => new Map([...current].filter(([id]) => id !== target)));
    const problem = await addOne(target);
    inFlight.current = false;
    setAdding(null);
    if (problem === null) setAdded((current) => new Set(current).add(target));
    else setProblems((current) => new Map(current).set(target, problem));
  };

  const listed = hosts.filter(
    (host) =>
      host.environmentId !== environmentId &&
      (added.has(host.environmentId) || (host.snapshot !== null && host.snapshot.fleet === null)),
  );
  if (listed.length === 0) return null;
  return (
    <SettingsSection title={gt`Connected to this app`} separated separatorInset="text">
      {listed.map((host) => {
        const icon = symbolOf(host.environmentId, undefined);
        if (added.has(host.environmentId)) {
          return (
            <ListRowLayout
              key={host.environmentId}
              icon={icon}
              label={host.label}
              detail={gt({ context: "status, a computer was put in the fleet" })`Added`}
              detailTone="good"
            />
          );
        }
        if (host.snapshot?.disabled !== undefined) {
          return (
            <ListRowLayout
              key={host.environmentId}
              icon={icon}
              label={host.label}
              description={host.snapshot.disabled}
              disabled
            />
          );
        }
        const busy = adding === host.environmentId;
        return (
          <ListActionRow
            key={host.environmentId}
            icon={icon}
            label={host.label}
            labelLines={2}
            accessibilityLabel={gt`Add ${{ computer: host.label }}`}
            description={busy ? gt`Adding…` : undefined}
            problem={problems.get(host.environmentId)}
            actionLabel={gt({ context: "verb, puts a computer in the fleet" })`Add`}
            loading={busy}
            disabled={adding !== null || !allowed}
            onPress={() => void add(host.environmentId)}
          />
        );
      })}
    </SettingsSection>
  );
}

/** An invitation to open on a computer this app is not connected to. Gone once the page is left. */
function AnotherComputer({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const invite = useInvite(environmentId);
  const problemOf = useProblem();
  const { canRead } = useEnvironmentAccess(environmentId);
  const allowed = useAtomValue(fleetEnvironment.invite.permissionAtom(environmentId));
  const [created, setCreated] = useState<{
    readonly link: CreatedLink;
    readonly invitation: FleetInvitation;
  } | null>(null);
  const [ended, setEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const visit = useRef(0);
  useFocusEffect(
    useCallback(
      () => () => {
        visit.current += 1;
        setCreated(null);
      },
      [],
    ),
  );
  const create = async () => {
    if (busy) return;
    const startedOn = visit.current;
    setBusy(true);
    setProblem(null);
    setEnded(false);
    const result = await invite();
    setBusy(false);
    if (result._tag === "Failure") {
      setProblem(problemOf(result));
      return;
    }
    if (startedOn !== visit.current) return;
    const { id, credential, expiresAt } = result.value;
    setCreated({
      invitation: result.value,
      link: {
        id,
        credential,
        expiresAt: DateTime.formatIso(expiresAt),
        relay: null,
        staleSnapshot: readAccessBeforeLink(environmentId, canRead),
      },
    });
  };
  if (created !== null) {
    return (
      <ShareInvitation
        key={created.link.id}
        environmentId={environmentId}
        created={created.link}
        invitation={created.invitation}
        onEnded={() => {
          setCreated(null);
          setEnded(true);
        }}
      />
    );
  }
  return (
    <>
      {ended ? (
        <SettingsNote live>
          <T>That invitation was used, revoked or has expired.</T>
        </SettingsNote>
      ) : null}
      <SettingsSection
        title={gt`Another computer`}
        problem={problem ?? undefined}
        footer={gt`Use the invitation in Supaterm on that computer. It works once.`}
      >
        <ListActionRow
          icon="plus"
          label={gt`Create invitation`}
          loading={busy}
          disabled={!allowed}
          onPress={() => void create()}
        />
      </SettingsSection>
    </>
  );
}

function ShareInvitation(props: {
  readonly environmentId: EnvironmentId;
  readonly created: CreatedLink;
  readonly invitation: FleetInvitation;
  readonly onEnded: () => void;
}) {
  const gt = useGT();
  const { environmentId, created, invitation, onEnded } = props;
  const { hasEnded, expiry } = useCreatedLink(environmentId, created, onEnded);
  const [link] = useState(() => {
    const inviter = readInviter(environmentId);
    return inviter === null ? null : fleetInvitationUrl(invitation, inviter);
  });
  if (hasEnded) return null;
  const words = invitation.relay?.words;
  if (link === null) {
    return (
      <SettingsNote tone="danger">
        {gt`This computer has no address another one can use. Turn on Encrypted Relay there, or use its HTTPS or Tailscale address.`}
      </SettingsNote>
    );
  }
  const command = fleetJoinCommand(invitation, link);
  return (
    <>
      <SettingsSection
        title={expiry}
        separated
        separatorInset="text"
        footer={gt`On the other computer, open Settings → Environments → Fleet → Join a fleet.`}
      >
        {words === undefined ? null : <PairingWordsRow words={words} />}
        <ListActionRow
          icon="doc.on.doc"
          label={gt`Copy link`}
          onPress={() => copyTextWithHaptic(link, { target: "fleet invitation" })}
        />
        <ListActionRow
          icon="square.and.arrow.up"
          label={gt({ context: "verb, opens the system share sheet" })`Share link`}
          onPress={() => shareLink(link)}
        />
      </SettingsSection>
      <SettingsSection
        footer={gt`Or run this in its terminal. Anyone with this invitation can add a computer to the fleet.`}
      >
        <ListActionRow
          icon="terminal"
          label={gt`Copy command`}
          description={command}
          descriptionLines={1}
          onPress={() => copyTextWithHaptic(command, { target: "fleet join command" })}
        />
      </SettingsSection>
    </>
  );
}
