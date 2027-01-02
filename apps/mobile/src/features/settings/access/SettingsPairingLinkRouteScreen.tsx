import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect, type StaticScreenProps } from "@react-navigation/native";
import { toServerClock } from "@supaterm/client-runtime/clock";
import {
  createdPairingLinkEnded,
  delegatableScopes,
  matchingPairingScopePreset,
  pairingLinkUnavailableMessage,
  pairingScopePreset,
  pairingScopeWarning,
  selectedPairingScopes,
  selectPairingShareOption,
  togglePairingScopeSelection,
} from "@supaterm/client-runtime/environment-access";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { qrCodePath } from "@supaterm/client-runtime/qr-code-path";
import { formatExpiresInLabel } from "@supaterm/client-runtime/relative-time";
import { rereadAuthAccess } from "@supaterm/client-runtime/state/auth";
import { fleetConsentText } from "@supaterm/client-runtime/state/fleet";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  type AuthAccessSnapshot,
  AuthAccessWriteScope,
  type AuthGrantScope,
} from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { FleetInvitation } from "@supaterm/contracts/fleet";
import type { RelayConnectionInfo } from "@supaterm/contracts/relay";
import { AUTH_SCOPE_OPTIONS } from "@supaterm/shared/authScopeOptions";
import { displayPairingWords } from "@supaterm/shared/iroh/protocol";
import * as DateTime from "effect/DateTime";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, type ScrollViewInstance, Share, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../../components/ui/ListInputRow";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { useContentTopInset } from "../../../components/ui/useBarInset";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../../state/atom-registry";
import { authEnvironment } from "../../../state/auth";
import { fleetEnvironment } from "../../../state/fleet";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { readEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useVisibleSecondClock } from "../../threads/use-visible-second-clock";
import { SettingsScreen } from "../components/SettingsScreen";
import { SettingsNote } from "../components/SettingsNote";
import { SettingsSection } from "../components/SettingsSection";
import { useEnvironmentAccess, usePairingShareOptions } from "./useEnvironmentAccess";

/** Lives only in a page's state: the credential is gone once the page loses focus. */
export interface CreatedLink {
  readonly id: string;
  readonly credential: string;
  readonly expiresAt: string;
  /** The environment's Encrypted Relay address; null where the relay is off or did not come up. */
  readonly relay: RelayConnectionInfo | null;
  /** See `createdPairingLinkEnded`. */
  readonly staleSnapshot: AuthAccessSnapshot | null;
  /** Set when the link pairs an app with every computer of a fleet. */
  readonly fleet?: FleetInvitation;
}

/** What a new link's end is told by, read again now because a cached list can predate the link. */
export const readAccessBeforeLink = (environmentId: EnvironmentId, canRead: boolean) =>
  canRead
    ? rereadAuthAccess(
        appAtomRegistry,
        authEnvironment.accessChanges({ environmentId, input: null }),
      )
    : null;

export function SettingsPairingLinkRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const { environmentId } = route.params;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const scroll = useRef<ScrollViewInstance | null>(null);
  const [created, setCreated] = useState<CreatedLink | null>(null);
  const [ended, setEnded] = useState(false);
  // A link that arrives after the page was left belongs to nobody on screen, so it is dropped.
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
  const form = usePairingLinkForm({
    environmentId,
    visit,
    onCreated: (link) => {
      setEnded(false);
      setCreated(link);
    },
    // The error is in the first section, which the permissions can have scrolled away.
    onFailed: () => scroll.current?.scrollTo({ y: -contentTopInset }),
  });
  return (
    <SettingsScreen
      title={gt`New pairing link`}
      confirm={
        created !== null || form.unavailable !== null
          ? undefined
          : {
              label: gt`Create link`,
              disabled: form.selected.length === 0 || form.fleetPending,
              loading: form.creating,
              onPress: () => void form.create(),
            }
      }
    >
      <ScreenScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        // Lets the first section scroll clear of the bar.
        scrollToOverflowEnabled
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {created !== null ? (
          <SharePairingLink
            key={created.id}
            environmentId={environmentId}
            created={created}
            onEnded={() => {
              setCreated(null);
              setEnded(true);
            }}
          />
        ) : (
          <>
            {ended ? (
              <SettingsNote live>
                <T>That link was used, revoked or has expired.</T>
              </SettingsNote>
            ) : null}
            <PairingLinkForm form={form} />
          </>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

/** What the new link will be, held by the page so its header can create it. */
function usePairingLinkForm({
  environmentId,
  visit,
  onCreated,
  onFailed,
}: {
  readonly environmentId: EnvironmentId;
  readonly visit: { readonly current: number };
  readonly onCreated: (link: CreatedLink) => void;
  readonly onFailed: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const access = useEnvironmentAccess(environmentId);
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const prepareRelay = useAtomCommand(serverEnvironment.prepareRelay, { reportFailure: false });
  const [label, setLabel] = useState("");
  // Null until changed, so the defaults follow the session's own grant once it is known.
  const [picked, setPicked] = useState<ReadonlyArray<AuthGrantScope> | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const delegatable = delegatableScopes(access.session);
  const selected = selectedPairingScopes(picked, delegatable);
  const invite = useAtomCommand(fleetEnvironment.invite, { reportFailure: false });
  const mayInvite = useAtomValue(fleetEnvironment.invite.permissionAtom(environmentId));
  const config = access.presentation?.serverConfig;
  const offersFleet =
    access.connected && mayInvite && config?.environment.capabilities.fleetApps === true;
  const snapshot = useEnvironmentQuery(
    offersFleet ? fleetEnvironment.fleetSnapshot(environmentId) : null,
  );
  const inFleet =
    snapshot.data?.disabled === undefined && snapshot.data?.fleet?.selfStatus === "active";
  const [onlyThisComputer, setOnlyThisComputer] = useState(false);
  const fullAccess = matchingPairingScopePreset(selected, delegatable) === "standard";
  const withFleet = inFleet && fullAccess && !onlyThisComputer;
  const unavailable = pairingLinkUnavailableMessage(access, messages);

  const create = async () => {
    if (
      creating ||
      unavailable !== null ||
      selected.length === 0 ||
      !readEnvironmentScope(environmentId, AuthAccessWriteScope) ||
      !selected.every((scope) => readEnvironmentScope(environmentId, scope))
    )
      return;
    Keyboard.dismiss();
    const startedOn = visit.current;
    setCreating(true);
    setError(null);
    const trimmed = label.trim();
    const fail = (result: AsyncResult.Failure<unknown, unknown>) => {
      if (isAtomCommandInterrupted(result)) return;
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`Failed to create pairing URL.`,
      );
      onFailed();
    };
    const finish = (
      link: Pick<CreatedLink, "id" | "credential" | "relay" | "fleet">,
      expiresAt: DateTime.Utc,
    ) => {
      if (startedOn !== visit.current) return;
      setLabel("");
      setPicked(null);
      setOnlyThisComputer(false);
      onCreated({
        ...link,
        expiresAt: DateTime.formatIso(expiresAt),
        staleSnapshot: readAccessBeforeLink(environmentId, access.canRead),
      });
    };
    if (withFleet) {
      const invited = await invite({
        environmentId,
        input: {
          kind: "app",
          words: config?.settings.publicRelayEnabled === true,
          ...(trimmed ? { label: trimmed } : {}),
        },
      });
      setCreating(false);
      if (invited._tag === "Failure") return fail(invited);
      const { id, credential, expiresAt } = invited.value;
      finish({ id, credential, relay: null, fleet: invited.value }, expiresAt);
      return;
    }
    // A link still works over the other addresses when the relay does not come up.
    const prepared =
      config?.settings.publicRelayEnabled === true &&
      appAtomRegistry.get(serverEnvironment.prepareRelay.permissionAtom(environmentId))
        ? await prepareRelay({ environmentId, input: {} })
        : null;
    const result = await createPairingCredential({
      environmentId,
      input: { ...(trimmed ? { label: trimmed } : {}), scopes: selected },
    });
    setCreating(false);
    if (result._tag === "Failure") return fail(result);
    const { id, credential, expiresAt } = result.value;
    finish(
      { id, credential, relay: prepared?._tag === "Success" ? prepared.value : null },
      expiresAt,
    );
  };
  return {
    label,
    setLabel,
    selected,
    setSelected: setPicked,
    delegatable,
    unavailable,
    creating,
    error,
    create,
    computer: access.presentation?.entry.target.label ?? "",
    inFleet,
    /** A link made now would pair one computer without having offered the fleet. */
    fleetPending: offersFleet && snapshot.data === null && snapshot.error === null,
    fullAccess,
    withFleet,
    setOnlyThisComputer,
  };
}

function PairingLinkForm({ form }: { readonly form: ReturnType<typeof usePairingLinkForm> }) {
  const gt = useGT();
  const messages = useMessages();
  const { creating, delegatable, selected, setSelected } = form;
  if (form.unavailable !== null) {
    return <SettingsNote>{form.unavailable}</SettingsNote>;
  }
  const preset = matchingPairingScopePreset(selected, delegatable);
  return (
    <>
      <SettingsSection
        problem={form.error ?? undefined}
        footer={gt`Generate a one-time link that another device can use to pair with this backend as an authorized client.`}
      >
        <ListInputRow
          label={gt`Label`}
          accessibilityLabel={gt`Client label (optional)`}
          value={form.label}
          onChangeText={form.setLabel}
          placeholder={gt`Optional`}
          disabled={creating}
        />
      </SettingsSection>
      {form.inFleet ? (
        <SettingsSection
          title={gt({
            context: "section heading, which computers a link gives access to",
          })`Computers it can use`}
          footer={
            form.fullAccess
              ? undefined
              : gt`The whole fleet is available only with Standard permissions.`
          }
          separated
        >
          <ListChoiceRow
            label={gt`Every computer in the fleet`}
            description={fleetConsentText("app", messages)}
            selected={form.withFleet}
            disabled={creating || !form.fullAccess}
            onPress={() => form.setOnlyThisComputer(false)}
          />
          <ListChoiceRow
            label={gt`Only ${{ computer: form.computer }}`}
            selected={!form.withFleet}
            disabled={creating}
            onPress={() => form.setOnlyThisComputer(true)}
          />
        </SettingsSection>
      ) : null}
      <SettingsSection
        title={gt`Permissions`}
        footer={gt`Limit what the paired client can do.`}
        separated
      >
        <ListChoiceRow
          label={gt({ context: "standard permission preset" })`Standard`}
          selected={preset === "standard"}
          disabled={creating}
          onPress={() => setSelected(pairingScopePreset("standard", delegatable))}
        />
        <ListChoiceRow
          label={gt`Read only`}
          selected={preset === "read-only"}
          disabled={creating}
          onPress={() => setSelected(pairingScopePreset("read-only", delegatable))}
        />
      </SettingsSection>
      <SettingsSection
        separated
        problem={selected.length === 0 ? gt`Select at least one permission.` : undefined}
      >
        {AUTH_SCOPE_OPTIONS.filter(({ scope }) => delegatable.includes(scope)).map(
          ({ scope, title, description }) => {
            const on = selected.includes(scope);
            const warning = on ? pairingScopeWarning(scope, messages) : null;
            return (
              <ListToggleRow
                key={scope}
                label={messages(title)}
                description={[messages(description), warning].filter(Boolean).join("\n")}
                disabled={creating}
                value={on}
                onValueChange={(checked) =>
                  setSelected(togglePairingScopeSelection(selected, scope, checked))
                }
              />
            );
          },
        )}
      </SettingsSection>
    </>
  );
}

function SharePairingLink({
  environmentId,
  created,
  onEnded,
}: {
  readonly environmentId: EnvironmentId;
  readonly created: CreatedLink;
  readonly onEnded: () => void;
}) {
  const gt = useGT();
  const options = usePairingShareOptions(
    environmentId,
    created.credential,
    created.relay,
    created.fleet,
  );
  const [optionId, setOptionId] = useState<string | null>(null);
  const option = selectPairingShareOption(options, optionId, null);
  const { hasEnded, expiry, watched } = useCreatedLink(environmentId, created, onEnded);
  const words = created.fleet?.relay?.words;
  if (hasEnded) return null;

  return (
    <>
      {option === null ? (
        <Text className="px-4 text-base text-foreground">
          <T>
            No address that another device could use is known for this environment, so there is no
            link to share. Copy the code and enter it on the other device with an address where it
            reaches this machine.
          </T>
        </Text>
      ) : (
        <>
          <PairingQrCode url={option.url} />
          {options.length > 1 ? (
            <SettingsSection title={gt`Reach this machine via`} separated>
              {options.map((candidate) => (
                <ListChoiceRow
                  key={candidate.id}
                  label={candidate.label}
                  description={candidate.detail}
                  selected={candidate.id === option.id}
                  onPress={() => setOptionId(candidate.id)}
                />
              ))}
            </SettingsSection>
          ) : (
            <Text className="px-4 text-center text-sm text-foreground-muted">{option.detail}</Text>
          )}
        </>
      )}
      {watched ? null : (
        <SettingsNote>
          {option === null
            ? gt`This connection cannot see when the code is used or revoked, so it may already have stopped working.`
            : gt`This connection cannot see when the link is used or revoked, so it may already have stopped working.`}
        </SettingsNote>
      )}
      <SettingsSection
        separated
        title={expiry}
        footer={
          option === null
            ? gt`Anyone with this code can connect. It works once and is not shown again after you leave this page.`
            : gt`Anyone with this link can connect. It works once and is not shown again after you leave this page.`
        }
      >
        {words === undefined ? null : <PairingWordsRow words={words} />}
        {option === null ? null : (
          <ListActionRow
            icon="doc.on.doc"
            label={gt`Copy link`}
            onPress={() => copyTextWithHaptic(option.url, { target: "pairing link" })}
          />
        )}
        {option === null ? null : (
          <ListActionRow
            icon="square.and.arrow.up"
            label={gt({ context: "verb, opens the system share sheet" })`Share link`}
            onPress={() => shareLink(option.url)}
          />
        )}
        <ListActionRow
          icon="doc.on.doc"
          label={option === null ? gt`Copy code` : gt`Copy code only`}
          onPress={() => copyTextWithHaptic(created.credential, { target: "pairing code" })}
        />
      </SettingsSection>
    </>
  );
}

/** Watches a link until it is used, revoked or expired, then drops it. */
export function useCreatedLink(
  environmentId: EnvironmentId,
  created: CreatedLink,
  onEnded: () => void,
) {
  const messages = useMessages();
  const { canRead, connected, snapshot, error } = useEnvironmentAccess(environmentId);
  const nowMs = toServerClock(environmentId, useVisibleSecondClock(true));
  const hasEnded = createdPairingLinkEnded(created, snapshot, nowMs);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- drops the credential when the server or the clock ends the link
  useEffect(() => {
    if (hasEnded) onEnded();
  }, [hasEnded, onEnded]);
  return {
    hasEnded,
    expiry: formatExpiresInLabel(created.expiresAt, nowMs, messages),
    /** Whether this connection can see the link being used or revoked. */
    watched: canRead && connected && error === null,
  };
}

/** Android ignores `url`. The rejection is dropped: it could repeat the link. */
export const shareLink = (url: string) =>
  void Share.share(Platform.OS === "ios" ? { url } : { message: url }).catch(() => undefined);

/** The words to type on the other device. Tapping copies them. */
export function PairingWordsRow({ words }: { readonly words: string }) {
  const gt = useGT();
  const shown = displayPairingWords(words);
  return (
    <ListActionRow
      icon="character.cursor.ibeam"
      label={shown}
      description={gt`Type these four words on the other device, or tap to copy them`}
      accessibilityLabel={gt`Copy words: ${{ words: shown }}`}
      onPress={() => copyTextWithHaptic(shown, { target: "pairing words" })}
    />
  );
}

function PairingQrCode({ url }: { readonly url: string }) {
  const gt = useGT();
  const { path, size } = qrCodePath(url, "M", 2);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={gt`Pairing link. Scan to open on another device`}
      className="self-center overflow-hidden rounded-2xl bg-white p-2"
    >
      <Svg width={232} height={232} viewBox={`0 0 ${size} ${size}`}>
        <Path d={path} fill="#000" />
      </Svg>
    </View>
  );
}
