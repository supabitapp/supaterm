import { Image } from "expo-image";
import { Defs, LinearGradient, Path, Stop, Svg } from "react-native-svg";
import { type ColorValue, View } from "react-native";
import {
  normalizeProviderAccentColor,
  providerAccentForegroundColor,
  providerInstanceInitials,
  providerInstanceTabMetrics,
} from "@supaterm/client-runtime/state/provider-instance-display";
import { useId, useState } from "react";
import { resolveOfficialAcpRegistryIconUrl } from "@supaterm/contracts";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { AppText as Text } from "./ui/AppText";
import { cn } from "../lib/cn";
import {
  claudeIcon,
  getProviderClient,
  openAIIcon,
  elevenLabsIcon,
  openRouterIcon,
} from "@supaterm/client-runtime/provider-clients";

type ProviderIconProps = {
  readonly provider: string | null | undefined;
  readonly iconUrl?: string | null | undefined;
  readonly size?: number;
  readonly color?: ColorValue;
};

function AcpRegistryFallbackIcon(props: { readonly color: ColorValue; readonly size: number }) {
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 576 220" fill="none">
      <Path
        fill={props.color}
        d="M568.003 115.821 517.278 27.966C507.183 10.482 489.084.023 468.894.023c-20.167 0-38.22 10.413-48.338 27.852L343.251 161.75H242.755c-6.525 0-12.369-3.365-15.62-9.004-3.274-5.639-3.274-12.369 0-18.03l50.726-87.855c3.251-5.639 9.094-9.027 15.62-9.027 6.525 0 12.346 3.365 15.62 9.027l3.024 5.229a6.81 6.81 0 0 0 5.911 3.411c2.433 0 4.707-1.319 5.912-3.433l13.437-23.555c1.41-2.479 1.137-5.571-.682-7.753C325.699 7.57 309.874 0 293.322 0c-.66 0-1.319 0-2.001.045-19.281.705-36.561 11.141-46.247 27.898l-44.859 77.714-44.405-76.509C145.465 11.209 126.594.023 106.608.023c-.659 0-1.319 0-2.001.045-19.28.705-36.56 11.141-46.246 27.898L7.658 115.821c-13.915 24.078-8.526 52.999 13.392 71.938 8.844 7.663 20.554 11.869 32.968 11.869h94.63c2.433 0 4.684-1.296 5.912-3.411l13.96-24.191a6.81 6.81 0 0 0 0-6.821c-1.228-2.115-3.479-3.411-5.912-3.411H56.042c-6.526 0-12.369-3.365-15.62-9.004-3.275-5.638-3.275-12.368 0-18.03l50.725-87.854c3.252-5.639 9.095-9.027 15.62-9.027 6.526 0 12.346 3.365 15.62 9.027l72.439 125.62c.205.364.432.682.705 1 3.229 5.139 7.299 9.959 12.255 14.256 8.845 7.662 20.554 11.869 32.968 11.869h80.67l-5.843 10.118a6.81 6.81 0 0 0 0 6.821c1.228 2.114 3.478 3.41 5.911 3.41h27.944c2.432 0 4.683-1.296 5.911-3.41l9.049-15.689 2.774-4.433.114-.205 85.99-149.334c3.251-5.639 9.095-9.027 15.62-9.027 6.526 0 12.369 3.365 15.62 9.027l50.726 87.855c3.251 5.639 3.274 12.391 0 18.03-3.252 5.639-9.095 9.027-15.62 9.027H418.669c-2.433 0-4.684 1.296-5.912 3.41l-13.983 24.192a6.81 6.81 0 0 0 0 6.821c1.228 2.114 3.479 3.41 5.912 3.41H518.21c21.6 0 41.085-11.436 50.816-29.83 9.027-17.053 8.64-37.22-1.045-54Z"
      />
    </Svg>
  );
}

function AcpRegistryProviderIcon(props: {
  readonly color: ColorValue;
  readonly iconUrl: string | null | undefined;
  readonly size: number;
}) {
  const iconUrl = resolveOfficialAcpRegistryIconUrl(props.iconUrl);
  const [image, setImage] = useState<{
    readonly iconUrl: string;
    readonly status: "loaded" | "failed";
  } | null>(null);
  const currentImage = image?.iconUrl === iconUrl ? image : null;
  const loaded = currentImage?.status === "loaded";

  return (
    <View style={{ width: props.size, height: props.size }}>
      {!loaded ? <AcpRegistryFallbackIcon color={props.color} size={props.size} /> : null}
      {iconUrl !== null && currentImage?.status !== "failed" ? (
        <Image
          accessibilityIgnoresInvertColors
          cachePolicy="memory-disk"
          contentFit="contain"
          recyclingKey={iconUrl}
          source={{ uri: iconUrl }}
          style={{
            position: "absolute",
            width: props.size,
            height: props.size,
            opacity: loaded ? 1 : 0,
            tintColor: props.color,
          }}
          onError={() => setImage({ iconUrl, status: "failed" })}
          onLoad={() => setImage({ iconUrl, status: "loaded" })}
        />
      ) : null}
    </View>
  );
}

export function ProviderIcon(props: ProviderIconProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";
  const gradientId = useId();
  const size = props.size ?? 16;
  const mono = props.color ?? (isDarkMode ? "#e5e5e5" : "#171717");

  if (props.provider?.trim().toLowerCase() === "antigravity") {
    return (
      <Image
        source={require("../../assets/antigravity.png")}
        style={{ width: size, height: size, tintColor: props.color }}
        contentFit="contain"
      />
    );
  }
  if (props.provider === "acpRegistry") {
    return <AcpRegistryProviderIcon color={mono} iconUrl={props.iconUrl} size={size} />;
  }

  const packageIcon =
    props.provider === "elevenlabs"
      ? elevenLabsIcon
      : props.provider === "openrouter"
        ? openRouterIcon
        : props.provider === "claudeAgent"
          ? claudeIcon
          : getProviderClient(props.provider)?.icon;
  if (packageIcon) {
    const tint = props.color;
    const paths =
      tint === undefined ? packageIcon.paths : packageIcon.paths.filter((path) => !path.fill);
    const themeFill = (fill: { readonly light: string; readonly dark: string }) =>
      isDarkMode ? fill.dark : fill.light;
    return (
      <Svg width={size} height={size} viewBox={packageIcon.viewBox} fill="none">
        {tint === undefined ? (
          <Defs>
            {paths.map((path, index) =>
              path.gradient ? (
                <LinearGradient
                  key={path.d}
                  id={`${gradientId}-${index}`}
                  x1={path.gradient.x1}
                  y1={path.gradient.y1}
                  x2={path.gradient.x2}
                  y2={path.gradient.y2}
                  gradientUnits="userSpaceOnUse"
                >
                  {path.gradient.stops.map((stop) => (
                    <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
                  ))}
                </LinearGradient>
              ) : null,
            )}
          </Defs>
        ) : null}
        {paths.map((path, index) => (
          <Path
            key={path.d}
            d={path.d}
            fillRule={path.fillRule}
            fill={
              tint ??
              (path.gradient
                ? `url(#${gradientId}-${index})`
                : themeFill(path.fill ?? packageIcon.fill))
            }
          />
        ))}
      </Svg>
    );
  }

  return (
    <Svg width={size} height={size} viewBox={openAIIcon.viewBox} fill="none">
      {openAIIcon.paths.map((path) => (
        <Path
          key={path.d}
          fill={mono}
          fillRule={path.fillRule}
          clipRule={path.fillRule}
          d={path.d}
        />
      ))}
    </Svg>
  );
}

/** Local ACP agents share one fallback glyph, so a badge alone cannot tell instances apart. */
export function providerInstanceNameLabel(props: {
  readonly provider: string | null | undefined;
  readonly iconUrl?: string | null | undefined;
  readonly displayName: string;
  readonly showBadge: boolean;
}): string | null {
  return props.showBadge &&
    props.provider === "acpRegistry" &&
    resolveOfficialAcpRegistryIconUrl(props.iconUrl) === null
    ? props.displayName
    : null;
}

export function ProviderInstanceIcon(props: {
  readonly iconUrl?: string | null;
  readonly provider: string | null | undefined;
  readonly size?: number;
  readonly displayName: string;
  readonly accentColor?: string;
  readonly showBadge?: boolean;
  readonly badgeText?: string;
  readonly surfaceColor?: string;
  /** "corner" keeps the logo centered in a fixed slot; the tab then hangs outside it. */
  readonly badgePlacement?: "inline" | "corner";
  readonly surfaceClassName?: string;
  readonly color?: ColorValue;
  readonly handoffCount?: number;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";
  const size = props.size ?? 16;
  const accentColor = normalizeProviderAccentColor(props.accentColor);
  const tab = providerInstanceTabMetrics(size);
  const corner = props.badgePlacement === "corner";
  const badge = props.showBadge ? (
    <View
      className={props.surfaceColor ? undefined : (props.surfaceClassName ?? "border-screen")}
      style={{
        height: tab.height + tab.ring * 2,
        ...(corner
          ? { width: tab.cornerWidth + tab.ring * 2 }
          : { paddingHorizontal: tab.paddingHorizontal }),
        borderRadius: tab.borderRadius + tab.ring,
        borderWidth: tab.ring,
        ...(props.surfaceColor ? { borderColor: props.surfaceColor } : {}),
        backgroundColor: accentColor ?? (isDarkMode ? "#454545" : "#e4e4e7"),
        alignItems: "center",
        justifyContent: "center",
        ...(corner ? {} : { marginLeft: -tab.overlap, marginBottom: -tab.drop }),
      }}
    >
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={{
          fontSize: tab.fontSize,
          fontWeight: "700",
          lineHeight: tab.height,
          letterSpacing: 0.3,
          color: accentColor
            ? providerAccentForegroundColor(accentColor)
            : isDarkMode
              ? "#ffffff"
              : "#171717",
        }}
      >
        {props.badgeText ?? providerInstanceInitials(props.displayName)}
      </Text>
    </View>
  ) : null;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end" }}>
      <ProviderIcon
        iconUrl={props.iconUrl}
        provider={props.provider}
        size={size}
        color={props.color}
      />
      {corner && badge ? (
        // An absolute view is capped at the logo width, so a wider anchor holds the tab.
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: size - tab.overlap,
            bottom: -tab.drop,
            width: 40,
            alignItems: "flex-start",
          }}
        >
          {badge}
        </View>
      ) : (
        badge
      )}
      {props.handoffCount ? (
        <View
          pointerEvents="none"
          style={{ position: "absolute", right: -5, top: -4, width: 32, alignItems: "flex-end" }}
        >
          <View
            className={cn(
              "bg-card",
              !props.surfaceColor && (props.surfaceClassName ?? "border-screen"),
            )}
            style={{
              height: 10,
              minWidth: 10,
              paddingHorizontal: 2,
              borderRadius: 999,
              borderWidth: 1,
              // An undefined style value still overrides the className's color.
              ...(props.surfaceColor ? { borderColor: props.surfaceColor } : {}),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              allowFontScaling={false}
              className="text-foreground-muted"
              style={{ fontSize: 7, fontWeight: "600", lineHeight: 7 }}
            >
              +{props.handoffCount}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
