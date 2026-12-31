import { useIsFocused, useNavigation } from "@react-navigation/native";
import {
  findPairingLink,
  PAIRING_WORDS_FAILURE_MESSAGES,
} from "@supaterm/client-runtime/pairingWords";
import { readFleetInvitationUrl } from "@supaterm/shared/fleet";
import { looksLikePairingWords } from "@supaterm/shared/iroh/protocol";
import { useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { cn } from "../../lib/cn";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { irohClient } from "../../lib/irohClient";
import { PairingInputRow, PairingScanCard } from "../connection/ConnectionsNewRouteScreen";
import { extractPairingUrlFromQrPayload } from "../connection/pairing";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useJoinFleet } from "./useJoinFleet";

export function FleetJoinRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const joinFleet = useJoinFleet();
  const [entered, setEntered] = useState("");
  const [joining, setJoining] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const screenFocused = useIsFocused();
  const [scanned, setScanned] = useState(false);
  const scannerLockedRef = useRef(false);
  const currentAttemptRef = useRef<object | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- disowns the join still in flight when the sheet goes away
  useEffect(
    () => () => {
      currentAttemptRef.current = null;
    },
    [],
  );

  const fail = (message: string) => {
    setProblem(message);
    setJoining(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  };

  /** Resolves four words or a pasted link to the invitation link they stand for. */
  const invitationLink = async (value: string) => {
    if (readFleetInvitationUrl(value) !== null) return { _tag: "Link", link: value } as const;
    if (!looksLikePairingWords(value)) {
      return {
        _tag: "Problem",
        problem: m(PAIRING_WORDS_FAILURE_MESSAGES["invalid-words"]),
      } as const;
    }
    if (irohClient === undefined) {
      return { _tag: "Problem", problem: m(PAIRING_WORDS_FAILURE_MESSAGES.unavailable) } as const;
    }
    const found = await findPairingLink(irohClient(), value);
    if (found._tag === "Failed") {
      return { _tag: "Problem", problem: m(PAIRING_WORDS_FAILURE_MESSAGES[found.reason]) } as const;
    }
    return readFleetInvitationUrl(found.pairingUrl) === null
      ? ({
          _tag: "Problem",
          problem: gt`Those words are for pairing, not for a Fleet. Ask for a Fleet invitation.`,
        } as const)
      : ({ _tag: "Link", link: found.pairingUrl } as const);
  };

  const join = async (value: string) => {
    const attempt = {};
    currentAttemptRef.current = attempt;
    setProblem(null);
    setJoining(true);
    const resolved = await invitationLink(value.trim());
    if (currentAttemptRef.current !== attempt) return;
    if (resolved._tag === "Problem") return fail(resolved.problem);
    const failure = await joinFleet(resolved.link);
    if (currentAttemptRef.current !== attempt) return;
    if (failure !== null) return fail(failure);
    setJoining(false);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (navigation.isFocused()) navigation.goBack();
  };

  const submit = () => {
    if (!joining && entered.trim() !== "") void join(entered);
  };

  const handleScanPress = async () => {
    if (joining) return;
    const permission = await requestCameraPermission();
    if (permission.granted) {
      scannerLockedRef.current = false;
      setScanned(false);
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

  const handleQrScan = ({ data }: { readonly data: string }) => {
    if (scannerLockedRef.current || joining) return;
    scannerLockedRef.current = true;
    const link = data.trim() === "" ? "" : extractPairingUrlFromQrPayload(data);
    if (readFleetInvitationUrl(link) === null) {
      fail(gt`That QR code is not a Fleet invitation.`);
      setTimeout(() => {
        scannerLockedRef.current = false;
      }, 600);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setScanned(true);
    void join(link);
  };

  return (
    <SettingsScreen
      title={gt`Join a Fleet`}
      onClose={() => navigation.goBack()}
      actions={[
        {
          accessibilityLabel: joining ? gt`Joining` : gt`Join Fleet`,
          loading: joining,
          icon: "checkmark",
          disabled: joining || entered.trim() === "",
          onPress: submit,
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
                problem === null ? "border-transparent" : "border-danger-foreground",
              )}
              style={{ borderRadius: MOBILE_SHAPE.group.compact }}
            >
              <PairingInputRow
                label={gt`Fleet invitation`}
                placeholder={gt`Enter four words or paste an invitation`}
                hideLabel
                returnKeyType="go"
                editable={!joining}
                value={entered}
                onChangeText={(value) => {
                  setEntered(value);
                  setProblem(null);
                }}
                onSubmitEditing={submit}
              />
            </View>
            <Text
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className={cn(
                "px-4",
                problem === null ? "text-foreground-muted" : "text-danger-foreground",
              )}
            >
              {problem ??
                (joining
                  ? gt`Joining the Fleet and opening its computers…`
                  : gt`On a computer in your Fleet, open Settings → Fleet → Add device.`)}
            </Text>
          </View>
          <PairingScanCard
            cameraActive={
              cameraPermission?.granted === true && screenFocused && !scanned && !joining
            }
            onScan={handleQrScan}
            onScanPress={() => {
              void handleScanPress();
            }}
          />
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}
