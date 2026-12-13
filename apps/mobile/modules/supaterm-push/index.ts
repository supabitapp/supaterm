import { requireOptionalNativeModule, type NativeModule } from "expo";

type PushEvents = {
  onChallenge: (data: { challenge: string }) => void;
  onToken: (data: { token: string }) => void;
};
interface MobilePush extends NativeModule<PushEvents> {
  addListener<K extends keyof PushEvents>(event: K, listener: PushEvents[K]): { remove(): void };
  token(): Promise<string>;
  saveKey(id: string, key: string, metadata: string): Promise<void>;
  forgetKey(id: string): Promise<void>;
}

export default requireOptionalNativeModule<MobilePush>("SupatermPush");
