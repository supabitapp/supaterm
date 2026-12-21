import "./i18n/initializeI18n";
import {
  createRootRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
} from "@tanstack/react-router";
import ReactDOM from "react-dom/client";

import "allo-font/allo-friendly.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
import "@fontsource/jetbrains-mono/400-italic.css";
import "@fontsource/jetbrains-mono/700-italic.css";
import "./index.css";
import { GuestPage } from "./components/guest/GuestPage";
import { openGuestRelay } from "./components/guest/guestRelayClient";
import { installGuestTransport } from "./components/guest/guestTransport";
import { I18nProvider } from "./i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "./i18n/runtime";
import { AppAtomRegistryProvider } from "./rpc/atomRegistry";
import { SharedTooltipProvider } from "./components/ui/shared-tooltip";
import { ToastProvider, AnchoredToastProvider } from "./components/ui/toast";
import { T } from "gt-react";

async function startGuest() {
  const opening = openGuestRelay().catch(() => null);
  startI18n();
  const [transport] = await Promise.all([opening, whenLocaleReady()]);
  if (transport && transport !== "occupied") installGuestTransport(transport);
  const router = createRouter({
    history: createMemoryHistory(),
    routeTree: createRootRoute({
      component: () => (
        <ToastProvider>
          <AnchoredToastProvider>
            <SharedTooltipProvider>
              {transport === "occupied" ? (
                <main className="grid min-h-dvh place-content-center p-6 text-center text-sm">
                  <T>This guest link is already open in another tab.</T>
                </main>
              ) : transport ? (
                <GuestPage />
              ) : (
                <main className="grid min-h-dvh place-content-center gap-1 p-6 text-center text-sm">
                  <h1 className="font-medium">
                    <T>Could not open the guest link</T>
                  </h1>
                  <p className="text-muted-foreground">
                    <T>Open the original link in a browser with site storage enabled.</T>
                  </p>
                </main>
              )}
            </SharedTooltipProvider>
          </AnchoredToastProvider>
        </ToastProvider>
      ),
    }),
  });
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <I18nProvider>
      <AppAtomRegistryProvider>
        <RouterProvider router={router} />
      </AppAtomRegistryProvider>
    </I18nProvider>,
  );
}
void startGuest();
