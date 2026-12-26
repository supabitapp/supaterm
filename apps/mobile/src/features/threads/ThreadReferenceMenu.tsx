import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ReactNode } from "react";
import { useGT } from "gt-react-native";
import { Menu } from "../../components/ui/Menu";
import { addMessageReference } from "../../state/messageReference";

export function ThreadReferenceMenu(props: {
  readonly draftKey: string | null | undefined;
  readonly target: ScopedThreadRef | null;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const { draftKey, target, title } = props;
  if (!draftKey || !target) return props.children;
  return (
    <Menu
      shouldOpenOnLongPress
      title={title}
      actions={[{ id: "add-to-message", title: gt`Add to message`, image: "plus.bubble" }]}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "add-to-message")
          addMessageReference(draftKey, { type: "thread", ref: target, title });
      }}
    >
      {props.children}
    </Menu>
  );
}
