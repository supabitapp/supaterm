import { requireOptionalNativeModule, type NativeModule } from "expo";

type PushEvents = {
  onActivityToken: () => void;
  onChallenge: (data: { challenge: string }) => void;
};
type AlertRoute = { environmentId: string; threadId: string; visible: boolean };

interface MobilePush extends NativeModule<PushEvents> {
  readonly supportsCompletionSummaries?: boolean;
  addListener<K extends keyof PushEvents>(event: K, listener: PushEvents[K]): { remove(): void };
  configurePushDiagnostics?(enabled: boolean): Promise<void>;
  clearPushDiagnostics?(): Promise<void>;
  pushDiagnostics?(): Promise<readonly { at: number; reason: string }[]>;
  setActivityPreview?(id: string, preview: string | null): Promise<void>;
  startActivity(
    id: string,
    channel: string,
  ): Promise<{ channel: string; token: string | null } | null>;
  setActivity(id: string, channel: string | null): Promise<void>;
  activityBound?(channel: string): Promise<void>;
  alertRoute(payload: Record<string, unknown>): Promise<AlertRoute | { keyId: string } | null>;
  alertRoute(
    payload: Record<string, unknown>,
    recipient: { key: string; environmentId: string },
  ): Promise<AlertRoute | null>;
  activitiesAllowed(): Promise<boolean>;
  openLiveUpdateSettings(): Promise<void>;
  setThreadVisible(environmentId: string, threadId: string, visible: boolean): void;
  isConfigured(): boolean;
  saveKey(id: string, key: string, metadata: string): Promise<void>;
  forgetKey(id: string): Promise<void>;
  clearAlerts(environmentId: string): Promise<void>;
  dismissAlerts?(environmentId: string, eventIds: readonly string[]): Promise<void>;
}

export default requireOptionalNativeModule<MobilePush>("SupatermPush");
