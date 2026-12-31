import { DESKTOP_SHOW_UPDATE_STATUS } from "@supaterm/contracts/ipc";
import { managedUpdatesDenial } from "@supaterm/client-runtime/contract-labels";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { revealDesktopUpdate } from "../../state/desktopUpdate";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import {
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateDisabledReason,
  getDesktopUpdateDownloadedVersion,
  resolveDesktopUpdateButtonAction,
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

  const showUpdateStatus = useEffectEvent(async (): Promise<boolean> => {
    const state = await window.desktopBridge?.getUpdateState();
    if (!state) return false;

    const version = getDesktopUpdateDownloadedVersion(state);
    const isOffered =
      resolveDesktopUpdateButtonAction(state) !== "none" ||
      state.status === "downloading" ||
      state.status === "manual";
    if (denial === undefined && isOffered && version !== null) {
      toastManager.close(UPDATE_STATUS_TOAST_ID);
      if (isMobile) setOpenMobile(true);
      else setOpen(true);
      if (run === null) revealDesktopUpdate(version);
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
      value: () => showUpdateStatus(),
    });
    return () => {
      Reflect.deleteProperty(globalThis, DESKTOP_SHOW_UPDATE_STATUS);
    };
  }, []);

  return null;
}
