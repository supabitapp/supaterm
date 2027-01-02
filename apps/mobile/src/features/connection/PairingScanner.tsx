import { useIsFocused } from "@react-navigation/native";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Linking, StyleSheet, View } from "react-native";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FrostedCutout } from "../../components/ui/FrostedCutout";
import { cn } from "../../lib/cn";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { extractPairingUrlFromQrPayload } from "./pairing";

const SCAN_CARD_HEIGHT = 192;
const SCAN_RETICLE_SIZE = 150;
const SCAN_RETICLE_TOP = (SCAN_CARD_HEIGHT - SCAN_RETICLE_SIZE) / 2;
const SCAN_RETICLE_RADIUS = 28;

/** Scans a pairing link from a QR code, asking for the camera when it is first needed. */
export function PairingScanner(props: {
  /** Keeps the camera off while the last link is in use. */
  readonly paused: boolean;
  readonly onScan: (pairingUrl: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { paused } = props;
  const [permission, requestPermission] = useCameraPermissions();
  const focused = useIsFocused();
  const [scanned, setScanned] = useState(false);
  const locked = useRef(false);

  const start = async () => {
    if (paused) return;
    const answer = await requestPermission();
    if (answer.granted) {
      locked.current = false;
      setScanned(false);
      return;
    }
    if (answer.canAskAgain) return;
    Dialog.alert(
      gt`Camera access needed`,
      gt`Camera access was denied for this app. Open Settings to enable it.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
    );
  };

  const read = ({ data }: { readonly data: string }) => {
    if (locked.current || paused) return;
    locked.current = true;
    try {
      const pairingUrl = extractPairingUrlFromQrPayload(data);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setScanned(true);
      props.onScan(pairingUrl);
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Dialog.alert(
        gt`Invalid QR code`,
        error instanceof Error
          ? (errorDisplayMessage(error, m) ?? error.message)
          : gt`Scanned QR code was not recognized.`,
      );
      setTimeout(() => {
        locked.current = false;
      }, 600);
    }
  };

  const light = useAppearancePreferences().themeAppearance === "light";
  if (permission?.granted !== true || !focused || scanned || paused) {
    return (
      <Button
        fullWidth
        icon="qrcode.viewfinder"
        label={gt`Scan QR code`}
        onPress={() => void start()}
      />
    );
  }

  return (
    <View
      className="items-center justify-center overflow-hidden border-continuous bg-grouped-card"
      style={{ height: SCAN_CARD_HEIGHT, borderRadius: MOBILE_SHAPE.group.compact }}
    >
      <CameraView
        active
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={read}
        style={StyleSheet.absoluteFill}
      />
      <FrostedCutout
        cutoutTop={SCAN_RETICLE_TOP}
        cutoutWidth={SCAN_RETICLE_SIZE}
        cutoutHeight={SCAN_RETICLE_SIZE}
        cutoutRadius={SCAN_RETICLE_RADIUS}
        appearance={light ? "light" : "dark"}
      />
      <View
        pointerEvents="none"
        className={cn(
          "border-continuous border-[3px]",
          light ? "border-black/70" : "border-white/80",
        )}
        style={{
          borderRadius: SCAN_RETICLE_RADIUS,
          height: SCAN_RETICLE_SIZE,
          width: SCAN_RETICLE_SIZE,
        }}
      />
    </View>
  );
}
