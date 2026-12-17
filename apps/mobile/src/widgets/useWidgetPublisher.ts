import { useAtomValue } from "@effect/atom-react";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { environmentCatalog } from "../connection/catalog";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { createWidgetTheme, type WidgetTheme } from "./widgetTheme";

export function useWidgetPublisher<Props extends object>(
  snapshot: Props | null,
  publish: (props: Props & { theme: WidgetTheme }, now: number) => Promise<void>,
  republishOnBackground = false,
) {
  const { themeMode, themeAppearance, themeVariablesByAppearance, isReady } =
    useAppearancePreferences();
  const ready = useAtomValue(environmentCatalog.catalogValueAtom).isReady && isReady;
  const androidAppearance = Platform.OS === "android" ? themeAppearance : null;
  const serialized = snapshot === null ? null : JSON.stringify(snapshot);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- native timelines outlive the React tree
  useEffect(() => {
    if (!ready || serialized === null) return;
    const props = JSON.parse(serialized) as Props;
    const theme = createWidgetTheme(themeMode, themeVariablesByAppearance);
    const send = () =>
      void publish({ ...props, theme }, Date.now()).catch((error: unknown) =>
        console.warn("Could not update Home Screen widget", error),
      );
    send();
    if (!republishOnBackground) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") send();
    });
    return () => subscription.remove();
  }, [
    ready,
    serialized,
    publish,
    republishOnBackground,
    themeMode,
    themeVariablesByAppearance,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Android stores resolved colors
    androidAppearance,
  ]);
}
