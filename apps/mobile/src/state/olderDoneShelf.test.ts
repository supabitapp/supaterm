import { describe, expect, it, vi } from "vite-plus/test";

import { showMoreOlderDone } from "./olderDoneShelf";

vi.mock("./threads", () => ({}));
vi.mock("./atom-registry", () => ({ appAtomRegistry: undefined }));

describe("showMoreOlderDone", () => {
  it("retries a failed page without revealing another one", () => {
    let visibleCount = 10;
    let retries = 0;
    const showMore = () => {
      visibleCount += 25;
    };
    const retry = () => {
      retries += 1;
    };

    showMoreOlderDone({ failed: false, retry }, showMore);
    expect(visibleCount).toBe(35);

    showMoreOlderDone({ failed: true, retry }, showMore);
    expect(visibleCount).toBe(35);
    expect(retries).toBe(2);
  });
});
