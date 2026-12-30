import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { hideCodexCliNotice, showsCodexCliNotice } from "@supaterm/client-runtime/codex-cli-switch";
import { CODEX_CLI_SWITCH } from "@supaterm/client-runtime/codex-cli-switch-copy";
import { AuthProvidersManageScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerConfig, ServerProvider } from "@supaterm/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { openSettings } from "../settings/settings-navigation";

export function CodexCliNotice({
  environmentId,
  provider,
  config,
}: {
  environmentId: EnvironmentId;
  provider: ServerProvider;
  config: ServerConfig;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [now] = useState(() => Date.now());
  if (
    !canManage ||
    !AsyncResult.isSuccess(preferences) ||
    !showsCodexCliNotice({
      environmentId,
      provider,
      config,
      now,
      dismissals: preferences.value.codexCliNoticeDismissals ?? {},
    })
  )
    return null;
  const { instanceId } = provider;
  const dismiss = () =>
    void savePreferences({
      transform: (current) => ({
        codexCliNoticeDismissals: hideCodexCliNotice(
          current.codexCliNoticeDismissals ?? {},
          environmentId,
          instanceId,
          Date.now(),
        ),
      }),
    });
  return (
    <View className="gap-2 px-4 pb-3">
      <Notice
        floating
        message={m(CODEX_CLI_SWITCH.body)}
        onDismiss={dismiss}
        dismissLabel={m(CODEX_CLI_SWITCH.dismiss)}
      />
      <Button
        label={m(CODEX_CLI_SWITCH.title)}
        onPress={() => openSettings(navigation, "SettingsProvider", { environmentId, instanceId })}
      />
    </View>
  );
}
