import type { ReactNode } from "react";

export function SettingsStatusPanel({ children }: { readonly children: ReactNode }) {
  return (
    <div
      data-slot="settings-status-panel"
      className="px-3 pt-1.5 pb-4 sm:ps-11 sm:pe-4 [&_[data-slot=settings-row]]:px-0 [&_[data-slot=settings-row]:first-child]:pt-0 [&_[data-slot=settings-row]:last-child]:pb-0"
    >
      {children}
    </div>
  );
}
