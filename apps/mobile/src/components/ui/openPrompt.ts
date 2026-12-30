let open = false;

export const isPromptOpen = () => open;

export function setPromptOpen(next: boolean) {
  open = next;
}
