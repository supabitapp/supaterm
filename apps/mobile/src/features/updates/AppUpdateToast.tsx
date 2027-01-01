import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";

import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { Toast } from "../../components/ui/Toast";
import { SwipeableNotice } from "../home/SwipeableNotice";
import { appUpdateOfferedAtom, runAppUpdateCheck, setAppUpdateOffered } from "./app-updates";

/** Offers to restart into a downloaded update. Swiped away, it still installs in the background. */
export function AppUpdateToast(props: {
  readonly onCollapsedHeightChange: (height: number | null) => void;
  /** Shown while no update is offered. It reports a null height when it shows nothing. */
  readonly fallback: ReactNode;
}) {
  const gt = useGT();
  const offered = useAtomValue(appUpdateOfferedAtom);
  if (!offered) return props.fallback;
  const message = gt`OTA updates installed`;
  return (
    <SwipeableNotice
      label={message}
      wide
      swipeDirection="horizontal"
      onDismiss={() => setAppUpdateOffered(false)}
    >
      <Toast
        singleLine
        message={message}
        icon="arrow.down.circle"
        action={
          <Button
            label={gt({ context: "verb, restarts the app to install an update" })`Restart`}
            onPress={() => {
              setAppUpdateOffered(false);
              void runAppUpdateCheck({
                applyMode: "immediate",
                onFailure: (failure) => Dialog.alert(gt`Update failed`, failure),
              });
            }}
          />
        }
        onCollapsedHeightChange={props.onCollapsedHeightChange}
      />
    </SwipeableNotice>
  );
}
