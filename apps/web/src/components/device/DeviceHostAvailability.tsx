import type { DevicePlatformAvailability } from "@supaterm/contracts/device";
import { CheckIcon, MinusIcon } from "@supaterm/icons";
import { useGT } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function DeviceHostAvailability({
  platforms,
}: {
  platforms: ReadonlyArray<DevicePlatformAvailability>;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {platforms.map((platform) => (
        <SharedTooltipTrigger
          key={platform.platform}
          render={<span tabIndex={0} className="inline-flex items-center gap-1" />}
          label={
            platform.reason ??
            gt`${{ platform: platform.platform === "ios" ? "iOS" : "Android" }} available`
          }
        >
          {platform.available ? <CheckIcon className="size-3" /> : <MinusIcon className="size-3" />}
          {platform.available
            ? gt`${{ platform: platform.platform === "ios" ? "iOS" : "Android" }} available`
            : gt`${{ platform: platform.platform === "ios" ? "iOS" : "Android" }} unavailable`}
        </SharedTooltipTrigger>
      ))}
    </div>
  );
}
