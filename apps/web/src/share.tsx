// The entry of the static share site: the guest page alone, with none of the app's services.
import "./i18n/initializeI18n";
import { GUEST_PAGE_PATH } from "@supaterm/contracts";
import { createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import React from "react";
import ReactDOM from "react-dom/client";

import "allo-font/allo-friendly.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "./index.css";

import { startClientAppearance } from "./clientAppearance";
import { GuestPage } from "./components/guest/GuestPage";
import { SharedTooltipProvider } from "./components/ui/shared-tooltip";
import { AnchoredToastProvider, ToastProvider } from "./components/ui/toast";
import { isGuestPage } from "./guestPage";
import { I18nProvider } from "./i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "./i18n/runtime";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";

if (!isGuestPage()) {
  window.history.replaceState(null, "", `${GUEST_PAGE_PATH}${window.location.hash}`);
}
startClientAppearance();
startI18n();

function SharePage() {
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <SharedTooltipProvider>
          <GuestPage />
        </SharedTooltipProvider>
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

// Links in the timeline need a router even though this site has one page.
const router = createRouter({
  routeTree: createRootRoute({ component: SharePage, notFoundComponent: SharePage }),
});

void whenLocaleReady().then(() =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <I18nProvider>
        <AppAtomRegistryProvider>
          <RouterProvider router={router as never} />
        </AppAtomRegistryProvider>
      </I18nProvider>
    </React.StrictMode>,
  ),
);
