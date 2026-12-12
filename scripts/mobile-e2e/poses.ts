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

export const POSES = (["ios", "android"] as const).flatMap((platform) =>
  sizes.map((size) => ({
    id: `${platform}-${size.id}`,
    platform,
    description: `${size.description} ${unitForPlatform(platform)}`,
  })),
);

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
