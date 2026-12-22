import { createContext } from "react";

/**
 * Where markdown loads an image file on the host by its absolute path, when the page has no
 * environment to ask. A timeline row sets it for the reply it shows; undefined until loaded.
 */
export const HostImageUrlContext = createContext<((path: string) => string | undefined) | null>(
  null,
);
