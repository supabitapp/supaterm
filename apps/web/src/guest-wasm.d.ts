declare module "*supaterm_guest.js" {
  export default function init(): Promise<unknown>;
  export interface Guest {
    request(data: Uint8Array): Promise<{
      cancellation(): { abort(): void; free(): void };
      read(): Promise<Uint8Array | undefined>;
      free(): void;
    }>;
    close(): Promise<void>;
  }
  export function connect(relay: string, host: string, key: Uint8Array): Promise<Guest>;
}
