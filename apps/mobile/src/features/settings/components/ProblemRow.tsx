import { firstSentence } from "@supaterm/client-runtime/provider-page-text";
import { splitMoreInfoLink } from "@supaterm/client-runtime/state/server";
import { useGT } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { ListRow } from "../../../components/ui/ListRow";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";

/** Shows all of a message that its row has only one line for, and what can be tried again. */
export function useReasonAlert() {
  const gt = useGT();
  return (title: string, reason: string, retry?: () => void) => {
    const { text, moreInfoUrl } = splitMoreInfoLink(reason);
    Dialog.alert(title, text, [
      { text: gt`Close`, style: "cancel" },
      ...(moreInfoUrl
        ? [{ text: gt`More info`, onPress: () => void tryOpenExternalUrl(moreInfoUrl) }]
        : []),
      ...(retry === undefined ? [] : [{ text: gt`Try again`, onPress: retry }]),
    ]);
  };
}

/** What went wrong in a section, in one line. Tapping it shows the rest. */
export function ProblemRow({
  title,
  reason,
  retry,
}: {
  readonly title: string;
  readonly reason: string;
  readonly retry?: () => void;
}) {
  const showReason = useReasonAlert();
  return (
    <ListRow
      label={title}
      tone="danger"
      description={firstSentence(reason)}
      oneLine
      onPress={() => showReason(title, reason, retry)}
    />
  );
}
