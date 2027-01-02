import { logDiagnostic } from "../../lib/diagnosticLog";
import {
  findPairingLink,
  PAIRING_WORDS_FAILURE_MESSAGES,
} from "@supaterm/client-runtime/pairingWords";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import * as Haptics from "expo-haptics";
import {
  StackActions,
  useNavigation,
  useRoute,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { IrohRelayUrls } from "@supaterm/contracts/relay";
import { looksLikePairingWords } from "@supaterm/shared/iroh/protocol";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { AppText as Text, AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { RowAction } from "../../components/ui/RowActions";
import { readPairingAppLink } from "@supaterm/shared/remote";
import {
  ENCRYPTED_RELAY_LABEL,
  type PairingFleetOutcome,
} from "@supaterm/client-runtime/connection";
import { isRelayAddress } from "@supaterm/shared/relay/protocol";
import { pairingUrlForFields, parsePairingUrl } from "./pairing";
import { irohClient } from "../../lib/irohClient";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { PairedFleetScreen } from "./PairedFleetScreen";
import { PairingScanner } from "./PairingScanner";
import { autoConnectReport, devAutoConnectAttemptAtom, linkedPairingUrl } from "./devAutoConnect";
import { linkedEnvironmentPrefillAtom } from "./linkedEnvironmentPrefill";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { SymbolView } from "../../components/ui/AppSymbol";
import { T, useGT, useMessages } from "gt-react-native";

type ConnectionsNewRouteParams = {
  readonly mode?: string;
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
  readonly routeFor?: EnvironmentId;
  /** A linked machine this app chose to pair with; its details come from app state, never the link. */
  readonly linked?: string;
};

export function ConnectionsNewRouteScreen({
  route,
}: StaticScreenProps<ConnectionsNewRouteParams | undefined>) {
  const params = route.params ?? {};
  const routePairingUrl = linkedPairingUrl(params.pairingUrl);
  const known = useAtomValue(linkedEnvironmentPrefillAtom);
  const linked = known !== null && known.environmentId === params.linked ? known : null;
  // A fresh pairing link replaces the form, including the previous attempt's error and progress.
  return (
    <PairingForm
      key={`${routePairingUrl}:${linked?.environmentId ?? ""}`}
      routePairingUrl={routePairingUrl}
      routeFor={params.routeFor ?? linked?.environmentId}
      linked={linked}
    />
  );
}

function pairingAddress(url: string) {
  const { host, code } = parsePairingUrl(url);
  return code && isRelayAddress(host)
    ? { kind: "relay" as const, url }
    : { kind: "manual" as const, host, code, url };
}

function PairingForm({
  routePairingUrl,
  routeFor,
  linked,
}: {
  readonly routePairingUrl: string;
  readonly routeFor: EnvironmentId | undefined;
  readonly linked: {
    readonly label: string;
    readonly host: string | null;
    readonly irohRelayUrls?: IrohRelayUrls;
  } | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const { connectionPairingUrl, onChangeConnectionPairingUrl, onConnectPress } =
    useRemoteConnections();
  const navigation = useNavigation();
  const inSheet = useRoute().name === "ConnectionsNew";
  const insets = useSafeAreaInsets();
  const emptyAddress = { kind: "manual" as const, host: linked?.host ?? "", code: "", url: "" };
  const [address, setAddress] = useState(() =>
    linked ? emptyAddress : pairingAddress(routePairingUrl || connectionPairingUrl),
  );
  const [wordsInput, setWordsInput] = useState("");
  // Only a binary with the transport built in can find a host from its words.
  const wordsOffered = irohClient !== undefined && linked === null;
  const [entry, setEntry] = useState<"words" | "address">(() =>
    wordsOffered && !routeFor && !address.url ? "words" : "address",
  );
  const usingWords = wordsOffered && entry === "words";
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The user's own edit or submit dismisses the dev auto-connect report.
  const [ownAttempt, setOwnAttempt] = useState(false);
  const autoConnect = autoConnectReport(
    useAtomValue(devAutoConnectAttemptAtom),
    routePairingUrl,
    ownAttempt,
  );
  const connecting = isSubmitting || autoConnect.connecting;
  const pairingConnectionError = submitError ?? autoConnect.error;

  const [pairedFleet, setPairedFleet] = useState<PairingFleetOutcome | null>(null);

  const headerIconColor = useUniwindTheme()["--color-icon"];

  const connectDisabled =
    connecting ||
    (usingWords ? !wordsInput.trim() : address.kind === "manual" && !address.host.trim());

  const currentAttemptRef = useRef<object | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- disowns the pairing still in flight when the form goes away
  useEffect(
    () => () => {
      currentAttemptRef.current = null;
    },
    [],
  );

  const clearError = () => {
    setSubmitError(null);
    setOwnAttempt(true);
  };

  /** Leaving the entry an attempt was made from disowns it: its result neither pairs nor reports. */
  const changeEntry = (next: typeof entry) => {
    if (next !== entry) {
      currentAttemptRef.current = null;
      setIsSubmitting(false);
    }
    setEntry(next);
    clearError();
  };

  const handlePairingChange = (value: string, field: "host" | "code" = "host") => {
    const next = pairingAddress(readPairingAppLink(value.trim()) ?? value.trim());
    if (next.kind === "relay" || next.code) {
      setAddress(next);
      changeEntry("address");
      return;
    }
    if (usingWords) setWordsInput(value);
    else if (address.kind === "manual") setAddress({ ...address, [field]: value, url: "" });
    clearError();
  };

  const leave = () => {
    // Return to whatever opened the sheet. Replacing it with Home would
    // nest Home inside any sheet still below it.
    if (!navigation.canGoBack()) {
      navigation.dispatch(StackActions.replace("Home"));
    } else {
      // Added from the Settings list, the new environment shows on Environments.
      leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
    }
  };

  const connectAndClose = async (pairingUrl: string) => {
    const attempt = {};
    currentAttemptRef.current = attempt;
    setOwnAttempt(true);
    setSubmitError(null);
    setIsSubmitting(true);
    onChangeConnectionPairingUrl(pairingUrl);
    const connect = async () => {
      const outcome = await onConnectPress(pairingUrl, routeFor);
      if (currentAttemptRef.current !== attempt) return;
      setSubmitError(outcome.error);
      if (outcome.fleet !== undefined) setPairedFleet(outcome.fleet);
      if (!navigation.isFocused()) return;
      void Haptics.notificationAsync(
        outcome.ok
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error,
      );
      if (outcome.ok && outcome.fleet === undefined) leave();
    };
    await connect().finally(() => setIsSubmitting(false));
  };

  const joinWithWords = async (client: NonNullable<typeof irohClient>, words: string) => {
    const attempt = {};
    currentAttemptRef.current = attempt;
    setOwnAttempt(true);
    setSubmitError(null);
    setIsSubmitting(true);
    const joined = await findPairingLink(client(), words);
    if (currentAttemptRef.current !== attempt) return;
    if (joined._tag === "Joined") {
      await connectAndClose(joined.pairingUrl);
      return;
    }
    setIsSubmitting(false);
    logDiagnostic("pairing.failed");
    setSubmitError(m(PAIRING_WORDS_FAILURE_MESSAGES[joined.reason]));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  };

  const handleSubmit = async () => {
    if (usingWords && irohClient !== undefined) {
      const words = wordsInput.trim();
      if (looksLikePairingWords(words)) return joinWithWords(irohClient, words);
      setOwnAttempt(true);
      setSubmitError(m(PAIRING_WORDS_FAILURE_MESSAGES["invalid-words"]));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    await connectAndClose(
      address.kind === "relay"
        ? address.url
        : pairingUrlForFields(
            address.host,
            address.code,
            address.url,
            linked?.host === address.host.trim() ? linked.irohRelayUrls : undefined,
          ),
    );
  };

  const submitFromKeyboard = () => {
    if (!connectDisabled) void handleSubmit();
  };

  if (pairedFleet !== null) {
    return <PairedFleetScreen outcome={pairedFleet} inSheet={inSheet} onDone={leave} />;
  }

  return (
    <SettingsScreen
      title={
        linked
          ? gt`Connect to ${{ environment: linked.label }}`
          : routeFor
            ? gt`Add route`
            : gt`Add environment`
      }
      onClose={inSheet ? () => navigation.goBack() : undefined}
      actions={[
        {
          accessibilityLabel: connecting
            ? gt({ context: "connection status" })`Connecting`
            : routeFor && !linked
              ? gt`Add route`
              : gt`Add environment`,
          loading: connecting,
          icon: "checkmark",
          tintColor: headerIconColor,
          disabled: connectDisabled,
          onPress: () => {
            void handleSubmit();
          },
        },
      ]}
    >
      <ScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <View collapsable={false} className="gap-4">
          <View collapsable={false} className="gap-2">
            <View
              collapsable={false}
              className={cn(
                "overflow-hidden border-continuous border bg-grouped-card",
                pairingConnectionError ? "border-danger-foreground" : "border-transparent",
              )}
              style={{ borderRadius: MOBILE_SHAPE.group.compact }}
            >
              {address.kind === "relay" ? (
                <View className="min-h-[50px] flex-row items-center gap-3 px-4">
                  <Text textRole="body" className="min-w-0 flex-1">
                    {ENCRYPTED_RELAY_LABEL}
                  </Text>
                  <RowAction
                    label={gt`Clear`}
                    disabled={connecting}
                    onPress={() => {
                      onChangeConnectionPairingUrl("");
                      setAddress(emptyAddress);
                      setWordsInput("");
                      changeEntry(wordsOffered && !routeFor ? "words" : "address");
                    }}
                  />
                </View>
              ) : usingWords ? (
                <PairingInputRow
                  label={gt({ context: "pairing words field" })`Words`}
                  placeholder={gt`Enter four words or paste an invitation`}
                  hideLabel
                  returnKeyType="go"
                  value={wordsInput}
                  onChangeText={handlePairingChange}
                  onSubmitEditing={submitFromKeyboard}
                />
              ) : (
                <>
                  <PairingInputRow
                    label={gt`Address`}
                    keyboardType="url"
                    placeholder="192.168.1.100:7007"
                    value={address.host}
                    onChangeText={handlePairingChange}
                  />
                  <ListRowSeparator />
                  <PairingInputRow
                    label={gt({ context: "pairing code field" })`Code`}
                    placeholder={gt`Pairing code`}
                    returnKeyType="go"
                    value={address.code}
                    onChangeText={(code) => handlePairingChange(code, "code")}
                    onSubmitEditing={submitFromKeyboard}
                  />
                </>
              )}
            </View>
            {pairingConnectionError ||
            (address.kind === "manual" && (usingWords || !wordsOffered)) ? (
              <Text
                accessibilityLiveRegion="polite"
                textRole="footnote"
                className={cn(
                  "px-4",
                  pairingConnectionError ? "text-danger-foreground" : "text-foreground-muted",
                )}
              >
                {pairingConnectionError ??
                  (linked
                    ? gt`Create a pairing code on ${{ environment: linked.label }}, in its Settings → Sharing & access or with \`supaterm auth pairing create\`, and enter it here.`
                    : usingWords
                      ? gt`On the other computer, open Settings → Sharing & access → Pair a device.`
                      : gt`For machines on your local network or tailnet. The machine keeps its own provider credentials.`)}
              </Text>
            ) : null}
          </View>

          <View className="gap-2">
            <PairingScanner
              paused={connecting}
              onScan={(pairingUrl) => {
                setAddress(pairingAddress(pairingUrl));
                setEntry("address");
                void connectAndClose(pairingUrl);
              }}
            />
            {wordsOffered && address.kind === "manual" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Advanced`}
                accessibilityState={{ expanded: !usingWords }}
                className="min-h-[48px] flex-row items-center justify-center gap-1.5 active:opacity-60"
                onPress={() => changeEntry(usingWords ? "address" : "words")}
              >
                <Text
                  textRole="footnote"
                  className="shrink font-supaterm-medium text-foreground-secondary"
                >
                  <T>Advanced</T>
                </Text>
                <SymbolView
                  name={usingWords ? "chevron.down" : "chevron.up"}
                  size={13}
                  tintColorClassName="accent-foreground-secondary"
                  weight="medium"
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

function PairingInputRow({
  label,
  hideLabel,
  ...inputProps
}: Omit<AppTextInputProps, "accessibilityLabel" | "className"> & {
  readonly label: string;
  readonly hideLabel?: boolean;
}) {
  return (
    <View collapsable={false} className="min-h-[48px] flex-row items-center gap-3 px-4">
      {hideLabel ? null : (
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="w-20 text-base leading-[23px] text-foreground-muted"
        >
          {label}
        </Text>
      )}
      <AppTextInput
        {...inputProps}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        lineBreakModeIOS="middle"
        textAlignVertical="center"
        className="min-h-[50px] flex-1 self-stretch rounded-none border-0 bg-transparent p-0 text-base leading-[23px]"
      />
    </View>
  );
}
