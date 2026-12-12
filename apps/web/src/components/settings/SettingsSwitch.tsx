import type { ComponentProps } from "react";
import { Switch } from "../ui/switch";

export function SettingsSwitch(props: Omit<ComponentProps<typeof Switch>, "hitArea">) {
  return <Switch {...props} hitArea="comfortable" />;
}
