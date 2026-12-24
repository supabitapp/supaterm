import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent } from "react";

import { Toast } from "../../components/ui/Toast";
import { SwipeableNotice } from "../home/SwipeableNotice";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { openStorePage, storeUpdateAtom } from "./storeUpdate";

/** Offers a newer store release until the user swipes that release away. */
export function StoreUpdateToast(props: {
  readonly onCollapsedHeightChange: (height: number | null) => void;
}) {
  const gt = useGT();
  const update = useAtomValue(storeUpdateAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const shown =
    update !== null &&
    AsyncResult.isSuccess(preferences) &&
    preferences.value.dismissedStoreUpdate !== update;
  const releaseClearance = useEffectEvent(() => props.onCollapsedHeightChange(null));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- the notice slot also empties without an event, when the machine load pill leaves and no update is offered
  useEffect(() => {
    if (!shown) releaseClearance();
  }, [shown]);
  if (!shown) return null;
  const message = gt`Update available`;
  return (
    <SwipeableNotice
      key={update}
      label={message}
      onDismiss={() => void savePreferences({ dismissedStoreUpdate: update })}
    >
      <Toast
        message={message}
        icon="arrow.down.circle"
        singleLine
        action={{ label: gt`Update`, onPress: openStorePage }}
        onCollapsedHeightChange={props.onCollapsedHeightChange}
      />
    </SwipeableNotice>
  );
}
