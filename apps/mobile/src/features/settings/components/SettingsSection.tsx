import { createContext, use, type ComponentProps } from "react";
import { ListSection } from "../../../components/ui/ListSection";

/**
 * Set while the Settings list is a split view's sidebar, naming the page open beside it. Like the
 * system Settings app, the sidebar lists plain rows and highlights that page instead of cards.
 */
export const SettingsSidebarContext = createContext<{ readonly selected: string | null } | null>(
  null,
);

export function SettingsSection(props: Omit<ComponentProps<typeof ListSection>, "variant">) {
  const sidebar = use(SettingsSidebarContext);
  return <ListSection {...props} variant={sidebar ? "sidebar" : "compact"} />;
}
