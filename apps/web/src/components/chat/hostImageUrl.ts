import { createContext } from "react";

/**
 * Where markdown loads an image file on the host by its absolute path, when the page has no
 * environment to ask. The guest page loads it over its own connection; undefined until it has.
 */
export const HostImageUrlContext = createContext<((path: string) => string | undefined) | null>(
  null,
);
