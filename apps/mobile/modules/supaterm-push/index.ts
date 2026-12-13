import { requireOptionalNativeModule, type NativeModule } from "expo";

type PushEvents = {
  onActivityToken: (data: { keyId: string }) => void;
  onTap: () => void;
  onChallenge: (data: { challenge: string }) => void;
  onToken: (data: { token: string }) => void;
};
interface MobilePush extends NativeModule<PushEvents> {
  addListener<K extends keyof PushEvents>(event: K, listener: PushEvents[K]): { remove(): void };
  startActivity(
    id: string,
    channel: string,
  ): Promise<{ channel: string; token: string | null } | null>;
  setActivity(id: string, channel: string | null): Promise<void>;
  takeTap(): Promise<{ environmentId: string; threadId: string } | null>;
  activitiesAllowed(): Promise<boolean>;
  openLiveUpdateSettings(): Promise<void>;
  notificationsAllowed(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  setThreadVisible(environmentId: string, threadId: string, visible: boolean): void;
  isConfigured(): boolean;
  token(): Promise<string>;
  saveKey(id: string, key: string, metadata: string): Promise<void>;
  forgetKey(id: string): Promise<void>;
}

export default requireOptionalNativeModule<MobilePush>("SupatermPush");
