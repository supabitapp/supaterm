import {
  DESKTOP_SHOW_UPDATE_STATUS,
  type DesktopShowUpdateStatus,
  type DesktopUpdateState,
} from "@supaterm/contracts/ipc";
import { managedUpdatesDenial } from "@supaterm/client-runtime/contract-labels";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { revealDesktopUpdate } from "../../state/desktopUpdate";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import {
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateCardTitle,
  getDesktopUpdateDisabledReason,
  getOfferedDesktopUpdateVersion,
} from "../desktopUpdate.logic";
import { useUpdateEverythingRun } from "../sidebar/updateEverythingRun";
import { useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";

const UPDATE_STATUS_TOAST_ID = "desktop-update-status";

/** Answers the desktop menu's update check in the sidebar, or in a toast with nothing to install. */
export function DesktopUpdateStatusPresenter() {
  const gt = useGT();
  const messages = useMessages();
  const { isMobile, setOpen, setOpenMobile } = useSidebar();
  const denial = managedUpdatesDenial(usePrimaryManagedPolicy(), messages);
  const run = useUpdateEverythingRun();

  const showUpdateStatus = useEffectEvent((state: DesktopUpdateState): boolean => {
    const version = denial === undefined ? getOfferedDesktopUpdateVersion(state) : null;
    if (version !== null) {
      if (isMobile) setOpenMobile(true);
      else setOpen(true);
      if (run === null) {
        toastManager.close(UPDATE_STATUS_TOAST_ID);
        revealDesktopUpdate(version);
        return true;
      }
      // The run takes the update button's place in the sidebar, so there is no card to open.
      toastManager.add({
        ...stackedThreadToast({
          type: "info",
          title: getDesktopUpdateCardTitle(state, messages),
          description: gt`Finish or dismiss the updates in the sidebar first.`,
        }),
        id: UPDATE_STATUS_TOAST_ID,
      });
      return true;
    }
    if (denial === undefined && state.status === "up-to-date") {
      toastManager.add({
        ...stackedThreadToast({
          type: "success",
          title: gt`You're up to date!`,
          description: gt`Supaterm ${{ version: state.currentVersion }} is currently the newest version available.`,
        }),
        id: UPDATE_STATUS_TOAST_ID,
      });
      return true;
    }
    const problem =
      denial ??
      getDesktopUpdateDisabledReason(state, messages) ??
      (state.status === "error" ? getDesktopUpdateButtonTooltip(state, messages) : null);
    if (problem === null) return false;
    toastManager.add({
      ...stackedThreadToast({
        type: "error",
        title: gt`Could not check for updates`,
        description: problem,
      }),
      id: UPDATE_STATUS_TOAST_ID,
    });
    return true;
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Electron's menu calls this global while the sidebar is mounted
  useEffect(() => {
    Object.defineProperty(globalThis, DESKTOP_SHOW_UPDATE_STATUS, {
      configurable: true,
      value: ((state) => showUpdateStatus(state)) satisfies DesktopShowUpdateStatus,
    });
    return () => {
      Reflect.deleteProperty(globalThis, DESKTOP_SHOW_UPDATE_STATUS);
    };
  }, []);

  return null;
}
