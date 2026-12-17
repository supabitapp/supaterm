import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useLinkTo, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { BackHandler, Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { environmentCatalog } from "../../connection/catalog";
import { useHardwareBack } from "../../lib/backHandler";
import { useLaunchSplashPhase } from "../../lib/launch-splash";
import { marketingSiteUrl } from "../../lib/marketingSite";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { WelcomeIntro } from "./WelcomeIntro";

/**
 * The first screen of a launch with no saved environment. It stays until an environment is
 * paired; Settings is the way past it.
 */
export function WelcomeRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList>>();
  const linkTo = useLinkTo();
  const focused = useIsFocused();
  const paired = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) => catalog.entries.size > 0,
  );
  // Android cannot draw, and so cannot finish presenting a screen, while the splash is held.
  const [presented, setPresented] = useState(Platform.OS === "android");
  const entered = useLaunchSplashPhase() === "hidden";

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- React mounts Welcome before iOS presents it; hiding the launch splash before then shows what is under it
  useEffect(
    () =>
      navigation.addListener("transitionEnd", (event) => {
        if (!event.data.closing) setPresented(true);
      }),
    [navigation],
  );

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Welcome opens under the launch splash with no transition of its own, and dissolves into what replaces it
  useEffect(() => {
    if (entered) navigation.setOptions({ animation: "fade" });
  }, [entered, navigation]);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pairing finishes in the sheet over this screen, or from a link: leave once this screen is back in front
  useEffect(() => {
    if (focused && paired) navigation.goBack();
  }, [focused, navigation, paired]);

  // Welcome is the root while it shows: Back leaves the app instead of uncovering an empty Home.
  useHardwareBack(true, () => {
    BackHandler.exitApp();
    return true;
  });

  return (
    <WelcomeIntro
      presented={presented}
      active={focused && !paired}
      corner={
        <IconButton
          accessibilityLabel={gt`Settings`}
          icon="gearshape"
          tintColorClassName="accent-foreground-muted"
          onPress={() => linkTo("/settings")}
        />
      }
    >
      <Text
        accessibilityRole="header"
        textRole="display"
        className="text-center font-supaterm-bold tracking-[-0.8px]"
      >
        {gt`Welcome to ${{ product: "Supaterm" }}`}
      </Text>
      <Text
        textRole="body"
        className="mt-3 max-w-[300px] text-center leading-normal text-foreground-muted"
      >
        {gt`Pair with your computer and control your coding agents from anywhere.`}
      </Text>
      <View className="mt-9 w-full gap-2">
        <Button
          tone="primary"
          fullWidth
          label={gt`Pair a computer`}
          accessibilityHint={gt`Scan a QR code or enter pairing words`}
          onPress={() => navigation.navigate("ConnectionsNew")}
        />
        <Button
          tone="text"
          fullWidth
          label={gt`Get ${{ product: "Supaterm" }} for your computer`}
          onPress={() => void tryOpenExternalUrl(marketingSiteUrl("download"))}
        />
      </View>
    </WelcomeIntro>
  );
}
