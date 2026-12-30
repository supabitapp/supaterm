import { useSyncExternalStore } from "react";
import { useOwnerWindow } from "./ownerWindow";

export const readPixelRatio = (view: Window): number => view.devicePixelRatio || 1;

export function observePixelRatio(view: Window, onChange: () => void): () => void {
  let query: MediaQueryList;
  const observe = () => {
    query = view.matchMedia(`(resolution: ${readPixelRatio(view)}dppx)`);
    query.addEventListener("change", change);
  };
  const change = () => {
    query.removeEventListener("change", change);
    observe();
    onChange();
  };
  observe();
  return () => query.removeEventListener("change", change);
}

export function useOwnerPixelRatio(): number {
  const view = useOwnerWindow();
  return useSyncExternalStore(
    (onChange) => observePixelRatio(view, onChange),
    () => readPixelRatio(view),
  );
}
