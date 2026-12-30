import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { sessionGrantsScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  AUTH_SCOPE_OPTIONS,
  sessionPermissionsUnavailableMessage,
} from "@supaterm/shared/authScopeOptions";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { environmentPresentations } from "../../../state/presentation";
import { environmentSession } from "../../../state/session";
import { SettingsNote } from "../components/SettingsNote";
import { SettingsScreen } from "../components/SettingsScreen";
import { SettingsSection } from "../components/SettingsSection";

export function SessionPermissions({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <ListRow
      icon={{ ios: "lock.shield", android: "lock" }}
      label={gt`Your permissions`}
      onPress={() => navigation.navigate("SettingsAccessPermissions", { environmentId })}
    />
  );
}

export function SettingsAccessPermissionsRouteScreen({
  route: {
    params: { environmentId },
  },
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const connected =
    presentation?.entry.enabled === true && presentation.connection.phase === "connected";
  const result = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const session = AsyncResult.getOrElse(result, () => null);
  const failed = AsyncResult.isFailure(result);
  return (
    <SettingsScreen title={gt`Your permissions`} subtitle={presentation?.entry.target.label}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {connected && !failed && !result.waiting && session?.authenticated ? (
          <>
            <SettingsNote>
              {gt`Permissions apply to this connection. Other routes may have different access.`}
            </SettingsNote>
            {[false, true].map((granted) => {
              const scopes = AUTH_SCOPE_OPTIONS.filter(
                ({ scope }) => sessionGrantsScope(session, scope) === granted,
              );
              if (scopes.length === 0) return null;
              const status = granted ? gt`Allowed` : gt`Not granted`;
              return (
                <SettingsSection key={status} separated title={`${status} · ${scopes.length}`}>
                  {scopes.map(({ scope, title, description }) => (
                    <ListRowLayout
                      key={scope}
                      label={messages(title)}
                      description={messages(description)}
                    />
                  ))}
                </SettingsSection>
              );
            })}
          </>
        ) : (
          <SettingsNote>
            {sessionPermissionsUnavailableMessage(
              {
                connected,
                failed,
                rejected: !failed && !result.waiting && session?.authenticated === false,
              },
              messages,
            )}
          </SettingsNote>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
