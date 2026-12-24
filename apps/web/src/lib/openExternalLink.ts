import { getMessages, msg } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { readLocalApi } from "../localApi";

export function openExternalLink(url: string) {
  void readLocalApi()
    ?.shell.openExternal(url)
    .catch(async () => {
      const m = await getMessages();
      toastManager.add({ type: "error", title: m(msg("Unable to open the link")) });
    });
}
