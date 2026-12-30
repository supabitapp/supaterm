import { useAtomValue } from "@effect/atom-react";
import type { AccessEnvironment } from "@supaterm/client-runtime/access-matrix";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  createSharedThreadsAtom,
  type SharedThread,
  sharedThreadDetails,
  sharedThreadLine,
  type UnreadSharedThreads,
} from "@supaterm/client-runtime/shared-threads";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { environmentSession } from "../../state/session";
import { useStopGuestSharing } from "../threads/ThreadGuestShareBar";
import { MatrixListRow } from "./components/EnvironmentMatrix";
import { SettingsSection } from "./components/SettingsSection";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

const sharedThreadsAtom = createSharedThreadsAtom({
  presentationsAtom: environmentPresentations.presentationsAtom,
  sessionStateAtom: environmentSession.sessionStateAtom,
  guestShares: serverEnvironment.guestShares,
});

const readAgain = (environmentId: EnvironmentId) =>
  appAtomRegistry.refresh(serverEnvironment.guestShares({ environmentId, input: {} }));

const RowIcon = (props: { readonly name: AppSymbolName }) => (
  <SymbolView
    name={props.name}
    size={22}
    tintColorClassName="accent-icon-muted"
    type="monochrome"
  />
);

/** The threads with a guest link that still works, on every environment in view. */
export function SharedThreadsSection(props: {
  readonly environments: ReadonlyArray<AccessEnvironment>;
}) {
  const gt = useGT();
  const m = useMessages();
  const selectDetail = useSelectWorkspaceDetail();
  const nowMs = useNowMinuteMs();
  const { environments } = props;
  const { threads, unread } = useAtomValue(
    sharedThreadsAtom(environments.map(({ environmentId }) => environmentId)),
  );
  const { stopSharing, busy } = useStopGuestSharing(({ environmentId }) =>
    readAgain(environmentId),
  );
  if (threads.length === 0 && unread.length === 0) return null;

  const open = (thread: SharedThread) => {
    const { environmentId, threadId, shareId } = thread;
    Dialog.alert(thread.title, sharedThreadDetails(thread, Date.now(), m), [
      { text: gt`Close`, style: "cancel" },
      {
        text: gt`Open thread`,
        onPress: () =>
          selectDetail({
            name: "Thread",
            params: { environmentId: String(environmentId), threadId: String(threadId) },
          }),
      },
      ...(thread.canStop
        ? [
            {
              text: gt`Stop sharing`,
              style: "destructive" as const,
              onPress: () => stopSharing({ environmentId, threadId }, shareId),
            },
          ]
        : []),
    ]);
  };
  const failed = gt`Couldn't load shared threads`;
  const explain = ({ environmentId, error }: UnreadSharedThreads) =>
    Dialog.alert(failed, errorDisplayMessage(error, m) ?? gt`The environment request failed.`, [
      { text: gt`Close`, style: "cancel" },
      { text: gt`Try again`, onPress: () => readAgain(environmentId) },
    ]);

  return (
    <SettingsSection title={gt`Shared threads`}>
      {error === null ? null : <Text className="p-4 text-sm text-danger-foreground">{error}</Text>}
      {(error === null ? data?.shares : null)?.map(({ threadId, shareId, title }) => (
        <View key={threadId} className="flex-row items-center gap-3 p-4">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text numberOfLines={1} className="text-base text-foreground">
              {title}
            </Text>
            <Text numberOfLines={1} className="text-sm text-foreground-muted">
              {gt`Share link active`}
            </Text>
          </View>
          <Button
            label={gt`Stop sharing`}
            tone="text"
            disabled={busy || !canOperate}
            onPress={() => stopSharing(scopeThreadRef(environmentId, threadId), shareId)}
          />
        </View>
      ))}
    </SettingsSection>
  );
}
