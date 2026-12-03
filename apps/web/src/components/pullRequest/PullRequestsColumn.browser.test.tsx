import { createRef, type RefObject, useState } from "react";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { observeKeyDown } from "../../shortcuts/dispatcher";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { PullRequestFiltersMenu, PullRequestSearchInput } from "./PullRequestListFilters";
import { PullRequestsColumn } from "./PullRequestsColumn";

import "~/index.css";

function createColumn(maximizedAway: boolean, scrollRef: RefObject<HTMLDivElement | null>) {
  return (
    <PullRequestsColumn
      refreshing={false}
      onRefresh={() => {}}
      searchValue=""
      involvement="all"
      state="open"
      host={undefined}
      hostMenuOptions={[]}
      onInvolvement={() => {}}
      onState={() => {}}
      onHost={() => {}}
      searchInput={<input aria-label="Search pull requests" />}
      sortMenu={null}
      filtersMenu={null}
      savedViewsMenu={null}
      rightPanelControl={null}
      titlebarControls={null}
      rightPanelOpen={maximizedAway}
      maximizedAway={maximizedAway}
      listBody={null}
      scrollRef={scrollRef}
    />
  );
}

function dispatchFindShortcut(target: EventTarget = window) {
  const event = new KeyboardEvent("keydown", {
    key: "f",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe("PullRequestsColumn find shortcut", () => {
  it("leaves Cmd/Ctrl+F to the browser while the detail panel is maximized", async () => {
    const scrollRef = createRef<HTMLDivElement>();
    await using screen = await render(createColumn(false, scrollRef));

    await screen.rerender(createColumn(true, scrollRef));
    expect(dispatchFindShortcut().defaultPrevented).toBe(false);

    await screen.rerender(createColumn(false, scrollRef));
    expect(dispatchFindShortcut().defaultPrevented).toBe(true);
    await expect
      .element(screen.getByRole("textbox", { name: "Search pull requests" }))
      .toHaveFocus();
  });

  it("ignores Cmd/Ctrl+F while a dialog is open", async () => {
    const scrollRef = createRef<HTMLDivElement>();
    await using screen = await render(
      <>
        {createColumn(false, scrollRef)}
        <div role="dialog">
          <input aria-label="View name" />
        </div>
      </>,
    );
    const dialogInput = screen.getByRole("textbox", { name: "View name" });
    await userEvent.click(dialogInput);
    expect(dispatchFindShortcut(dialogInput.element()).defaultPrevented).toBe(false);
    await expect.element(dialogInput).toHaveFocus();
  });

  it("ignores Cmd/Ctrl+F while a menu is open", async () => {
    const scrollRef = createRef<HTMLDivElement>();
    await using screen = await render(
      <>
        {createColumn(false, scrollRef)}
        <Menu>
          <MenuTrigger>Sort</MenuTrigger>
          <MenuPopup>
            <MenuItem>Newest</MenuItem>
          </MenuPopup>
        </Menu>
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Sort" }));
    const menu = page.getByRole("menu");
    await expect.element(menu).toHaveFocus();

    expect(dispatchFindShortcut(menu.element()).defaultPrevented).toBe(false);
    await expect.element(menu).toHaveFocus();
    await expect
      .element(screen.getByRole("textbox", { name: "Search pull requests" }))
      .not.toHaveFocus();
  });
});

function CondensedSearchColumn({
  scrollRef,
  onSubmit,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  onSubmit: (value: string) => void;
}) {
  const [query, setQuery] = useState("label:bug");
  return (
    <div style={{ display: "flex", height: 400 }}>
      <PullRequestsColumn
        refreshing={false}
        onRefresh={() => {}}
        searchValue={query}
        involvement="all"
        state="open"
        host={undefined}
        hostMenuOptions={[]}
        onInvolvement={() => {}}
        onState={() => {}}
        onHost={() => {}}
        searchInput={
          <PullRequestSearchInput
            value={query}
            label="Search pull requests"
            placeholder="Search pull requests, or label:bug"
            onChange={setQuery}
            onSubmit={onSubmit}
          />
        }
        sortMenu={null}
        filtersMenu={null}
        savedViewsMenu={null}
        rightPanelControl={null}
        titlebarControls={null}
        rightPanelOpen={false}
        maximizedAway={false}
        listBody={<div style={{ height: 2000 }} />}
        scrollRef={scrollRef}
      />
      <button type="button">Elsewhere</button>
    </div>
  );
}

describe("PullRequestsColumn condensed search", () => {
  it("Escape clears the topbar search before the page's Escape leaves", async () => {
    const onSubmit = vi.fn();
    const scrollRef = createRef<HTMLDivElement>();
    await using _screen = await render(
      <CondensedSearchColumn scrollRef={scrollRef} onSubmit={onSubmit} />,
    );
    // Mirrors the /pull-requests observer, which leaves on an unclaimed Escape.
    const leave = vi.fn();
    using stack = new DisposableStack();
    stack.defer(
      observeKeyDown((event, consumed) => {
        if (!consumed && !event.repeat && !event.isComposing && event.key === "Escape") leave();
      }),
    );
    scrollRef.current?.scrollTo({ top: 1000 });
    const searches = page.getByRole("searchbox", { name: "Search pull requests" });
    // The topbar copy comes first and mounts once the header condenses.
    await expect.element(searches.nth(1)).toBeInTheDocument();
    const search = searches.nth(0);
    // Safari ends the composition just before the confirming keydown, reporting only keyCode 229.
    const pressDuringComposition = (key: string) =>
      act(() => {
        for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
          search.element().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
          search
            .element()
            .dispatchEvent(new KeyboardEvent("keydown", { key, ...composition, bubbles: true }));
        }
      });

    await act(() => (search.element() as HTMLInputElement).focus());
    await pressDuringComposition("Enter");
    await pressDuringComposition("Escape");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
    await expect.element(search).toHaveValue("label:bug");

    await userEvent.keyboard("{Escape}");
    await expect.element(search).toHaveValue("");
    await expect.element(search).toHaveFocus();
    expect(leave).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    expect(leave).toHaveBeenCalledOnce();

    await userEvent.click(page.getByRole("button", { name: "Elsewhere" }));
    await expect
      .element(page.getByRole("button", { name: "Search pull requests" }))
      .toBeInTheDocument();
  });
});

describe("PullRequestFiltersMenu keyboard focus", () => {
  it("focuses Author and Labels search inputs when opened from the keyboard", async () => {
    const onFilters = vi.fn();
    const Icon = () => null;
    await using screen = await render(
      <PullRequestFiltersMenu
        state="open"
        stateOptions={[{ value: "open", label: "Open", Icon }]}
        onState={() => {}}
        involvement="all"
        involvementOptions={[{ value: "all", label: "All", Icon }]}
        onInvolvement={() => {}}
        filters={{}}
        onFilters={onFilters}
        authorOptions={[
          { actor: { login: "alice", name: null, avatarUrl: null }, count: 1, mergedCount: 0 },
          { actor: { login: "julius", name: null, avatarUrl: null }, count: 2, mergedCount: 2 },
        ]}
        labelOptions={[
          { name: "bug", color: "d73a4a", count: 3 },
          { name: "docs", color: "0075ca", count: 1 },
        ]}
        optionScope={[]}
        host={undefined}
        hostOptions={[]}
        onHost={() => {}}
        server={undefined}
        serverOptions={[]}
        onServer={() => {}}
        projects={[]}
        projectId={undefined}
        projectEnvironmentId={undefined}
        unavailable={new Map()}
        onProject={() => {}}
      />,
      { router: false },
    );

    const filtersButton = screen.getByRole("button", { name: "Filters" });
    filtersButton.element().focus();
    await expect.element(filtersButton).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    const authorTrigger = page.getByRole("menuitem", { name: /Author/ });
    const labelsTrigger = page.getByRole("menuitem", { name: /Labels/ });
    await expect.element(authorTrigger).toBeVisible();

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(authorTrigger).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");

    const authorSearch = page.getByPlaceholder("Search authors");
    await expect.element(authorSearch).toHaveFocus();

    await userEvent.keyboard("{ArrowLeft}");
    await expect.element(authorSearch).not.toBeInTheDocument();
    await expect.element(authorTrigger).toHaveFocus();

    await userEvent.keyboard("{ArrowRight}");
    await expect.element(authorSearch).toHaveFocus();
    await userEvent.keyboard("jul");
    await expect.element(page.getByRole("menuitemradio", { name: /julius/ })).toBeVisible();
    await expect
      .element(page.getByRole("menuitemradio", { name: /alice/ }))
      .not.toBeInTheDocument();

    await userEvent.keyboard("{ArrowLeft}");
    await vi.waitFor(() => {
      expect((authorSearch.element() as HTMLInputElement).selectionStart).toBe(2);
    });

    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await vi.waitFor(() => {
      expect(onFilters).toHaveBeenLastCalledWith({ author: "julius" });
    });

    await userEvent.keyboard("{Escape}");
    await expect.element(authorTrigger).toHaveFocus();

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(labelsTrigger).toHaveFocus();
    await userEvent.keyboard("{Enter}");

    const labelsSearch = page.getByPlaceholder("Search labels");
    await expect.element(labelsSearch).toHaveFocus();
    await userEvent.keyboard("docs");
    await expect.element(page.getByRole("menuitemcheckbox", { name: /docs/ })).toBeVisible();
    await expect
      .element(page.getByRole("menuitemcheckbox", { name: /bug/ }))
      .not.toBeInTheDocument();

    await userEvent.keyboard("{ArrowDown}{Enter}");
    await vi.waitFor(() => {
      expect(onFilters).toHaveBeenLastCalledWith({ labels: [["docs"]] });
    });

    await userEvent.keyboard("{Escape}");
    await expect.element(labelsTrigger).toHaveFocus();
  });
});
