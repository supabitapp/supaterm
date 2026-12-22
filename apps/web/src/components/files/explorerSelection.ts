import { createContext } from "react";

export interface ExplorerSelection {
  path: string;
  query: string;
}

export const ExplorerSelectionContext = createContext<Map<string, ExplorerSelection> | null>(null);
