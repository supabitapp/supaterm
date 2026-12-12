import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  findPairingLink,
  PAIRING_WORDS_FAILURE_MESSAGES,
} from "@supaterm/client-runtime/pairingWords";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { EnvironmentId } from "@supaterm/contracts";
import { looksLikePairingWords } from "@supaterm/shared/iroh/protocol";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { AppText as Text, AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import { FrostedCutout } from "../../components/ui/FrostedCutout";
import { relayName } from "@supaterm/shared/relay/name";
import { pairingUrlForFields, extractPairingUrlFromQrPayload, parsePairingUrl } from "./pairing";
import { irohClient } from "../../lib/irohClient";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { autoConnectReport, devAutoConnectAttemptAtom, linkedPairingUrl } from "./devAutoConnect";
import { linkedEnvironmentPrefillAtom } from "./linkedEnvironmentPrefill";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { SymbolView } from "../../components/ui/AppSymbol";
import { T, useGT } from "gt-react-native";
import { m } from "../../i18n/messages";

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
    readonly relayUrl?: string;
  } | null;
}) {
  const gt = useGT();
  const { connectionPairingUrl, onChangeConnectionPairingUrl, onConnectPress } =
    useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [originalPairingUrl, setOriginalPairingUrl] = useState(
    () => routePairingUrl || connectionPairingUrl,
  );
  const [hostInput, setHostInput] = useState(
    () => linked?.host ?? parsePairingUrl(originalPairingUrl).host,
  );
  const [codeInput, setCodeInput] = useState(() => parsePairingUrl(originalPairingUrl).code);
  const [wordsInput, setWordsInput] = useState("");
  // Only a binary with the transport built in can find a host from its words.
  const wordsOffered = irohClient !== undefined && linked === null;
  const [entry, setEntry] = useState<"words" | "address">(() =>
    wordsOffered && !routeFor && hostInput === "" && codeInput === "" ? "words" : "address",
  );
  const usingWords = wordsOffered && entry === "words";
  const invitationName =
    !usingWords && codeInput && originalPairingUrl && !linked ? relayName(hostInput) : null;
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
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const screenFocused = useIsFocused();
  const scannerLockedRef = useRef(false);

  const [scanComplete, setScanComplete] = useState(false);

  const headerIconColor = useUniwindTheme()["--color-icon"];

  const connectDisabled = connecting || (usingWords ? wordsInput : hostInput).trim().length === 0;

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

  /** A whole pairing link pasted into a field fills the address and code it carries. */
  const fillFromLink = (value: string) => {
    const parsed = parsePairingUrl(value);
    if (!parsed.code) return false;
    setOriginalPairingUrl(value.trim());
    setHostInput(parsed.host);
    setCodeInput(parsed.code);
    changeEntry("address");
    return true;
  };

  const handleHostChange = (value: string) => {
    if (fillFromLink(value)) return;
    setOriginalPairingUrl("");
    setHostInput(value);
    clearError();
  };

  const handleWordsChange = (value: string) => {
    if (fillFromLink(value)) return;
    setWordsInput(value);
    clearError();
  };

  const handleCodeChange = (value: string) => {
    setOriginalPairingUrl("");
    setCodeInput(value);
    clearError();
  };

  const handleScanPress = async () => {
    if (connecting) return;
    const permission = await requestCameraPermission();
    if (permission.granted) {
      scannerLockedRef.current = false;
      setScanComplete(false);
      return;
    }
    if (permission.canAskAgain) return;
    Dialog.alert(
      gt`Camera access needed`,
      gt`Camera access was denied for this app. Open Settings to enable it.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
    );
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
      if (!navigation.isFocused()) return;
      void Haptics.notificationAsync(
        outcome.ok
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error,
      );
      if (outcome.ok) {
        // Return to whatever opened the sheet. Replacing it with Home would
        // nest Home inside any sheet still below it.
        if (!navigation.canGoBack()) {
          navigation.dispatch(StackActions.replace("Home"));
        } else {
          // Added from the Settings list, the new environment shows on Environments.
          leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
        }
      }
    };
    await connect().finally(() => setIsSubmitting(false));
  };

  const handleQrScan = ({ data }: { readonly data: string }) => {
    if (scannerLockedRef.current || connecting) {
      return;
    }

    scannerLockedRef.current = true;

    try {
      const pairingUrl = extractPairingUrlFromQrPayload(data);
      const { host, code } = parsePairingUrl(pairingUrl);
      setOriginalPairingUrl(pairingUrl);
      setHostInput(host);
      setCodeInput(code);
      setEntry("address");
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setScanComplete(true);
      void connectAndClose(pairingUrl);
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Dialog.alert(
        gt`Invalid QR code`,
        error instanceof Error
          ? (errorDisplayMessage(error, m) ?? error.message)
          : gt`Scanned QR code was not recognized.`,
      );
      setTimeout(() => {
        scannerLockedRef.current = false;
      }, 600);
    }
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
      pairingUrlForFields(
        hostInput,
        codeInput,
        originalPairingUrl,
        linked?.host === hostInput.trim() ? linked.relayUrl : undefined,
      ),
    );
  };

  const submitFromKeyboard = () => {
    if (!connectDisabled) void handleSubmit();
  };

  return (
    <SettingsScreen
      title={
        linked
          ? gt`Connect to ${{ environment: linked.label }}`
          : routeFor
            ? gt`Add route`
            : gt`Add environment`
      }
      actions={[
        {
          accessibilityLabel: connecting
            ? gt({ context: "connection status" })`Connecting`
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
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 4,
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <View collapsable={false} className="gap-4">
          <PairingScanCard
            cameraActive={
              cameraPermission?.granted === true && screenFocused && !scanComplete && !connecting
            }
            onScan={handleQrScan}
            onScanPress={() => {
              void handleScanPress();
            }}
          />

          <View collapsable={false} className="gap-2">
            <View
              collapsable={false}
              className={cn(
                "overflow-hidden rounded-[26px] border-continuous border bg-grouped-card",
                pairingConnectionError ? "border-danger-foreground" : "border-transparent",
              )}
            >
              {invitationName ? (
                <View className="flex-row items-center gap-3 px-4">
                  <Text className="flex-1 text-base">{invitationName}</Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={connecting}
                    className="min-h-[52px] min-w-[48px] items-center justify-center"
                    onPress={() => {
                      onChangeConnectionPairingUrl("");
                      setOriginalPairingUrl("");
                      setHostInput("");
                      setCodeInput("");
                      setWordsInput("");
                      changeEntry(wordsOffered ? "words" : "address");
                    }}
                  >
                    <Text className="text-base text-foreground-muted">
                      <T>Clear</T>
                    </Text>
                  </Pressable>
                </View>
              ) : usingWords ? (
                <PairingInputRow
                  label={gt({ context: "pairing words field" })`Words`}
                  placeholder={gt`Enter four words or paste an invitation`}
                  hideLabel
                  returnKeyType="go"
                  value={wordsInput}
                  onChangeText={handleWordsChange}
                  onSubmitEditing={submitFromKeyboard}
                />
              ) : (
                <>
                  <PairingInputRow
                    label={gt`Address`}
                    keyboardType="url"
                    placeholder="192.168.1.100:7007"
                    value={hostInput}
                    onChangeText={handleHostChange}
                  />
                  <View className="ml-4 border-t border-border-subtle" />
                  <PairingInputRow
                    label={gt({ context: "pairing code field" })`Code`}
                    placeholder={gt`Pairing code`}
                    returnKeyType="go"
                    value={codeInput}
                    onChangeText={handleCodeChange}
                    onSubmitEditing={submitFromKeyboard}
                  />
                </>
              )}
            </View>
            {pairingConnectionError || usingWords || !wordsOffered ? (
              <Text
                accessibilityLiveRegion="polite"
                className={cn(
                  "px-4 text-sm leading-normal",
                  pairingConnectionError ? "text-danger-foreground" : "text-foreground-muted",
                )}
              >
                {pairingConnectionError ??
                  (linked
                    ? gt`Create a pairing code on ${{ environment: linked.label }}, in its Settings → Sharing & access or with \`supaterm auth pairing create\`, and enter it here.`
                    : usingWords
                      ? gt`On the other computer, open Settings → Sharing & access → Add device.`
                      : gt`For machines on your local network or tailnet. The machine keeps its own provider credentials.`)}
              </Text>
            ) : null}
            {wordsOffered && !invitationName ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Advanced`}
                accessibilityState={{ expanded: !usingWords }}
                className="min-h-[52px] flex-row items-center justify-center gap-1.5"
                onPress={() => changeEntry(usingWords ? "address" : "words")}
              >
                <Text className="text-base font-supaterm-medium">
                  <T>Advanced</T>
                </Text>
                <SymbolView
                  name={usingWords ? "chevron.down" : "chevron.up"}
                  size={13}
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

const SCAN_CARD_HEIGHT = 192;
const SCAN_RETICLE_SIZE = 150;
const SCAN_RETICLE_TOP = (SCAN_CARD_HEIGHT - SCAN_RETICLE_SIZE) / 2;
const SCAN_RETICLE_RADIUS = 28;

function PairingScanCard(props: {
  readonly cameraActive: boolean;
  readonly onScan: (result: { readonly data: string }) => void;
  readonly onScanPress: () => void;
}) {
  const gt = useGT();
  const light = useAppearancePreferences().themeAppearance === "light";
  return (
    <Pressable
      accessibilityRole={props.cameraActive ? undefined : "button"}
      accessibilityLabel={props.cameraActive ? undefined : gt`Scan QR code`}
      disabled={props.cameraActive}
      onPress={props.onScanPress}
      className={cn(
        "overflow-hidden rounded-[26px] border-continuous",
        light ? "bg-white" : "bg-black",
      )}
      style={{ height: SCAN_CARD_HEIGHT }}
    >
      <Svg accessibilityElementsHidden height="100%" style={StyleSheet.absoluteFill} width="100%">
        <Defs>
          <RadialGradient id="pairing-scan-backdrop" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={light ? "#f4f4f5" : "#2e2e2e"} />
            <Stop offset="100%" stopColor={light ? "#d9d9dc" : "#0e0e0e"} />
          </RadialGradient>
        </Defs>
        <Rect fill="url(#pairing-scan-backdrop)" height="100%" width="100%" />
      </Svg>

      {props.cameraActive ? (
        <>
          <CameraView
            active
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={props.onScan}
            style={StyleSheet.absoluteFill}
          />
          <FrostedCutout
            cutoutTop={SCAN_RETICLE_TOP}
            cutoutWidth={SCAN_RETICLE_SIZE}
            cutoutHeight={SCAN_RETICLE_SIZE}
            cutoutRadius={SCAN_RETICLE_RADIUS}
            appearance={light ? "light" : "dark"}
          />
        </>
      ) : null}

      <View
        pointerEvents="none"
        className="absolute inset-x-0 items-center gap-3.5"
        style={{ top: SCAN_RETICLE_TOP }}
      >
        <View
          className={cn(
            "items-center justify-center gap-2 border-continuous border-[3px]",
            light ? "border-black/70" : "border-white/80",
          )}
          style={{
            borderRadius: SCAN_RETICLE_RADIUS,
            height: SCAN_RETICLE_SIZE,
            width: SCAN_RETICLE_SIZE,
          }}
        >
          {props.cameraActive ? null : (
            <>
              <SymbolView
                name="qrcode.viewfinder"
                size={44}
                tintColorClassName={light ? "accent-black/60" : "accent-white/70"}
                type="monochrome"
                weight="light"
              />
              <Text
                className={cn(
                  "font-supaterm-medium text-sm",
                  light ? "text-black/70" : "text-white/80",
                )}
              >
                <T>Scan QR code</T>
              </Text>
            </>
          )}
        </View>
      </View>
    </Pressable>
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
