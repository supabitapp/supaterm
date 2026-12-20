import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "./ui/empty";
import { ChatPanePageHeader } from "./chatPanes/ChatPanePageHeader";
import { T } from "gt-react";

export function NoActiveThreadState() {
  return (
    <>
      <ChatPanePageHeader>
        <span className="truncate text-sm font-medium text-muted-foreground">
          <T>No active thread</T>
        </span>
      </ChatPanePageHeader>
      <Empty className="flex-1">
        <div className="w-full max-w-lg px-8 py-12">
          <EmptyHeader className="max-w-none">
            <EmptyTitle>
              <T>Pick a thread to continue</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Select an existing thread or create a new one to get started.</T>
            </EmptyDescription>
          </EmptyHeader>
        </div>
      </Empty>
    </>
  );
}
