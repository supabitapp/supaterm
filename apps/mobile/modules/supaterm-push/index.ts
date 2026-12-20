import { requireOptionalNativeModule, type NativeModule } from "expo";

type PushEvents = {
  onActivityToken: () => void;
  onChallenge: (data: { challenge: string }) => void;
};
interface MobilePush extends NativeModule<PushEvents> {
  addListener<K extends keyof PushEvents>(event: K, listener: PushEvents[K]): { remove(): void };
  setActivityPreview?(id: string, preview: string | null): Promise<void>;
  startActivity(
    id: string,
    channel: string,
  ): Promise<{ channel: string; token: string | null } | null>;
  setActivity(id: string, channel: string | null): Promise<void>;
  activityBound?(channel: string): Promise<void>;
  alertRoute(
    payload: Record<string, unknown>,
  ): Promise<{ environmentId: string; threadId: string; visible: boolean } | null>;
  activitiesAllowed(): Promise<boolean>;
  openLiveUpdateSettings(): Promise<void>;
  setThreadVisible(environmentId: string, threadId: string, visible: boolean): void;
  isConfigured(): boolean;
  saveKey(id: string, key: string, metadata: string): Promise<void>;
  forgetKey(id: string): Promise<void>;
  clearAlerts(environmentId: string): Promise<void>;
}

export default requireOptionalNativeModule<MobilePush>("SupatermPush");
