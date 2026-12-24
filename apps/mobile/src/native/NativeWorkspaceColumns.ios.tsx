import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { useDeadlinePassed } from "../lib/clock";
import type { NativeLayoutMetrics } from "../lib/reserved-regions";
import { knownWithoutHinge } from "./layout-hinge-hint";
import { useNativeLayoutMetrics, useNativeLayoutMetricsDeadline } from "./native-layout-metrics";

export { NATIVE_METRICS_TIMEOUT_MS } from "./native-layout-metrics";

const nativeControls = requireOptionalNativeModule<{
  readonly supportsWorkspaceColumns?: boolean;
  readonly ViewPrototypes?: { readonly SupatermNativeControls_LayoutMetrics?: unknown };
}>("SupatermNativeControls");
export const NATIVE_WORKSPACE_COLUMNS_SUPPORTED =
  Platform.OS === "ios" && Platform.isPad && nativeControls?.supportsWorkspaceColumns === true;

/** Whether a window with these metrics lays the workspace out in UIKit columns. */
export function nativeWorkspaceColumnsSupportedFor(metrics: NativeLayoutMetrics | null) {
  return (
    NATIVE_WORKSPACE_COLUMNS_SUPPORTED ||
    (nativeControls?.supportsWorkspaceColumns === true && metrics?.hasHinge === true)
  );
}

export function useNativeWorkspaceColumnsReady() {
  const metrics = useNativeLayoutMetrics();
  const metricsDeadline = useNativeLayoutMetricsDeadline();
  // UIKit only reports a known hinge status on devices that have a hinge, so a phone without one
  // waits out a native timer for every launch. An earlier launch's answer skips that wait.
  const waiting =
    !(Platform.OS === "ios" && Platform.isPad) &&
    !!nativeControls?.ViewPrototypes?.SupatermNativeControls_LayoutMetrics &&
    metrics === null &&
    !knownWithoutHinge();
  // Without metrics by the deadline, use the compact navigator rather than staying blank.
  const timedOut = useDeadlinePassed(waiting ? metricsDeadline : null);
  return !waiting || timedOut;
}

export function useNativeWorkspaceColumnsSupported() {
  return nativeWorkspaceColumnsSupportedFor(useNativeLayoutMetrics());
}
