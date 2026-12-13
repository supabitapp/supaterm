import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { useDeadlinePassed } from "../lib/clock";
import { deriveDeviceType } from "../lib/device-type";
import type { NativeLayoutMetrics } from "../lib/reserved-regions";
import { useNativeLayoutMetrics, useNativeLayoutMetricsDeadline } from "./native-layout-metrics";

export { NATIVE_METRICS_TIMEOUT_MS } from "./native-layout-metrics";

const nativeControls = requireOptionalNativeModule<{
  readonly supportsWorkspaceColumns?: boolean;
  readonly ViewPrototypes?: { readonly SupatermNativeControls_LayoutMetrics?: unknown };
}>("SupatermNativeControls");
const isPad = Platform.OS === "ios" && Platform.isPad;
export const NATIVE_WORKSPACE_COLUMNS_SUPPORTED =
  isPad && nativeControls?.supportsWorkspaceColumns === true;

/** Whether a window with these metrics lays the workspace out in UIKit columns. */
export function nativeWorkspaceColumnsSupportedFor(metrics: NativeLayoutMetrics | null) {
  return (
    NATIVE_WORKSPACE_COLUMNS_SUPPORTED ||
    (nativeControls?.supportsWorkspaceColumns === true &&
      deriveDeviceType({ isPad, metrics }) === "duo-unfolded")
  );
}

export function useNativeWorkspaceColumnsReady() {
  const metrics = useNativeLayoutMetrics();
  const metricsDeadline = useNativeLayoutMetricsDeadline();
  const waiting =
    !isPad &&
    !!nativeControls?.ViewPrototypes?.SupatermNativeControls_LayoutMetrics &&
    metrics === null;
  // Without metrics by the deadline, use the compact navigator rather than staying blank.
  const timedOut = useDeadlinePassed(waiting ? metricsDeadline : null);
  return !waiting || timedOut;
}

export function useNativeWorkspaceColumnsSupported() {
  return nativeWorkspaceColumnsSupportedFor(useNativeLayoutMetrics());
}
