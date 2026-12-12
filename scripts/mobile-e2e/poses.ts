import { type AuditPlatform, unitForPlatform } from "../mobile-audit/diff.ts";
import { density, type Snapshot } from "./checks.ts";

const sizes = [
  { id: "small", description: "portrait phone under 390" },
  { id: "phone", description: "portrait phone from 390 to under 600" },
  { id: "medium", description: "portrait tablet or foldable from 600 to under 720" },
  { id: "expanded", description: "portrait tablet or foldable from 720" },
  { id: "landscape", description: "landscape tablet or foldable with height at least 600" },
  { id: "short", description: "landscape with height under 600" },
] as const;

export interface Profile {
  readonly id: string;
  readonly platform: AuditPlatform;
  readonly device: string;
  readonly form: "phone" | "tablet";
  readonly appearance: "light" | "dark";
  readonly landscape?: boolean;
  readonly fold?: "closed" | "open";
  readonly textSize?: "accessibility-large";
  readonly pending?: string;
}

const duoPending =
  "agent-device alert accept cannot see the iOS open-link prompt on the iPhone Duo, so the app never launches";

const profiles: readonly Profile[] = [
  {
    id: "iphone-se",
    platform: "ios",
    device: "iPhone SE (3rd generation)",
    form: "phone",
    appearance: "light",
  },
  {
    id: "iphone-18-pro-dark",
    platform: "ios",
    device: "iPhone 18 Pro",
    form: "phone",
    appearance: "dark",
  },
  {
    id: "iphone-duo-folded",
    platform: "ios",
    device: "iPhone Duo",
    form: "phone",
    appearance: "light",
    fold: "closed",
    pending: duoPending,
  },
  {
    id: "iphone-duo-unfolded",
    platform: "ios",
    device: "iPhone Duo",
    form: "tablet",
    appearance: "dark",
    fold: "open",
    pending: duoPending,
  },
  {
    id: "ipad-13-portrait",
    platform: "ios",
    device: "iPad Pro 13-inch (M5)",
    form: "tablet",
    appearance: "light",
  },
  {
    id: "ipad-13-landscape-large-text",
    platform: "ios",
    device: "iPad Pro 13-inch (M5)",
    form: "tablet",
    appearance: "dark",
    landscape: true,
    textSize: "accessibility-large",
  },
  {
    id: "pixel-10-pro-large-text",
    platform: "android",
    device: "Pixel 10 Pro",
    form: "phone",
    appearance: "light",
    textSize: "accessibility-large",
  },
  {
    id: "pixel-fold-folded-dark",
    platform: "android",
    device: "Pixel 10 Pro Fold",
    form: "phone",
    appearance: "dark",
    fold: "closed",
  },
  {
    id: "pixel-fold-unfolded",
    platform: "android",
    device: "Pixel 10 Pro Fold",
    form: "tablet",
    appearance: "light",
    fold: "open",
  },
  {
    id: "pixel-fold-unfolded-landscape",
    platform: "android",
    device: "Pixel 10 Pro Fold",
    form: "tablet",
    appearance: "dark",
    fold: "open",
    landscape: true,
  },
  {
    id: "pixel-tablet-portrait",
    platform: "android",
    device: "Pixel Tablet",
    form: "tablet",
    appearance: "dark",
  },
  {
    id: "pixel-tablet-landscape",
    platform: "android",
    device: "Pixel Tablet",
    form: "tablet",
    appearance: "light",
    landscape: true,
  },
];

export function matchesDevice(name: string, expected: string) {
  const normalize = (value: string) => value.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  const model = name.replace(/(?:api[ _-]*\d+.*|\d+gb\)?)$/i, "");
  return normalize(model).endsWith(normalize(expected));
}

export interface Pose {
  readonly id: string;
  readonly platform: AuditPlatform;
  readonly description: string;
  readonly profile?: Profile;
}

const viewports = (["ios", "android"] as const).flatMap((platform) =>
  sizes.map((size) => ({
    id: `${platform}-${size.id}`,
    platform,
    description: `${size.description} ${unitForPlatform(platform)} (requires --device-target)`,
  })),
);

export const POSES: readonly Pose[] = [
  ...viewports,
  ...profiles.map((profile) => ({
    id: profile.id,
    platform: profile.platform,
    profile,
    description: [
      profile.device,
      profile.appearance,
      profile.landscape ? "landscape" : "portrait",
      profile.textSize,
      profile.fold,
      profile.pending && `(pending: ${profile.pending})`,
    ]
      .filter(Boolean)
      .join(" · "),
  })),
];

export function measure(snapshot: Snapshot, platform: AuditPlatform) {
  const scale = density(snapshot, platform);
  const width = snapshot.viewport.width / scale;
  const height = snapshot.viewport.height / scale;
  const size =
    width > height
      ? height < 600
        ? "short"
        : "landscape"
      : width < 390
        ? "small"
        : width < 600
          ? "phone"
          : width < 720
            ? "medium"
            : "expanded";
  return {
    id: `${platform}-${size}`,
    dimensions: `${Math.round(width)}×${Math.round(height)} ${unitForPlatform(platform)}`,
    compact: Math.min(width, height) < 600,
  };
}
