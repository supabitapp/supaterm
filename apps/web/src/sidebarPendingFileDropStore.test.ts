import { beforeEach, describe, expect, it } from "vite-plus/test";

import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";

import {
  useSidebarPendingFileDropStore,
  type SidebarPendingFileDrop,
} from "./sidebarPendingFileDropStore";

function makeFiles(...names: string[]): File[] {
  return names.map((name) => new File(["x"], name));
}

function makeEntry(
  environmentId: string,
  threadId: string,
  files: File[],
): Omit<SidebarPendingFileDrop, "id"> {
  return {
    target: scopeThreadRef(environmentId as EnvironmentId, ThreadId.make(threadId)),
    files,
  };
}

function fileNames(files: File[]): string[] {
  return files.map((file) => file.name);
}

function refOf(environmentId: string, threadId: string) {
  return makeEntry(environmentId, threadId, []).target;
}

beforeEach(() => {
  useSidebarPendingFileDropStore.setState({ pending: [] });
});

describe("sidebarPendingFileDropStore", () => {
  it("keeps repeat drops on the same thread but leaves out a cancelled drop", () => {
    const store = useSidebarPendingFileDropStore.getState();
    store.queuePendingFileDrop(makeEntry("env-1", "thread-1", makeFiles("a.png")));
    const cancelled = store.queuePendingFileDrop(
      makeEntry("env-1", "thread-1", makeFiles("cancelled.txt")),
    );
    store.queuePendingFileDrop(makeEntry("env-1", "thread-1", makeFiles("b.png")));
    store.clearPendingFileDrop(cancelled);

    expect(
      fileNames(
        useSidebarPendingFileDropStore
          .getState()
          .consumePendingFileDrop(refOf("env-1", "thread-1")) ?? [],
      ),
    ).toEqual(["a.png", "b.png"]);
    expect(useSidebarPendingFileDropStore.getState().pending).toEqual([]);
  });
});
