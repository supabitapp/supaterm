# Web UI

## Primitives

Use [shared controls](../../apps/web/src/components/ui) through their `variant` and `size` props
(e.g. `<Button variant="destructive">` for a delete action).
Put layout classes on the parent. Never restyle a primitive or imitate it with a raw control.
`shadcn/no-restyle` enforces this. Add reusable variants to the primitive and keep feature-specific
treatments in the feature. Raw elements suit distinct behavior or geometry such as tabs, semantic
rows, swatches, resize handles and editor surfaces.

Build tables from [`ui/table`](../../apps/web/src/components/ui/table.tsx), which owns their look. Give
a column that matters less `showFrom`, on its header and its cells, so a narrow table hides it
instead of cutting it off. Diagnostics tables declare each column once through
[`DiagnosticsTable`](../../apps/web/src/components/settings/DiagnosticsTable.tsx). Chat Markdown tables and
spreadsheet-like file previews keep their own markup.

Icons come from `@supaterm/icons` ([`packages/icons`](../../packages/icons)), the catalog
every client shares. Use Phosphor by default. Never add another icon library or hand-draw a glyph.
[Icons](../operations/00_development.md#icons) says how to add one.

## Styles

Use Tailwind on the owning component. Reserve inline styles for runtime values and
[global CSS](../../apps/web/src/index.css) for what classes cannot reach, such as generated Markdown,
imperative DOM, custom elements, shadow roots, animation definitions, theme variables and browser
or Electron integration. Use `@variant dark` and `@variant light` for theme-only rules.

## Color jobs

Each hue in the app already means something, so a new chart or badge borrows a meaning when it
borrows a color:

- Strong blue is what you can act on, red is an error, amber a warning, emerald a success, yellow fast
  mode, and fuchsia a guest.
- Charts color a bar by who it belongs to. Agents take theirs from
  [`usageProviderColors.ts`](../../packages/shared/src/usageProviderColors.ts), shared with mobile.
  Eight hues cannot dodge every meaning: Muse Code sits next to the action blue.
- Gray is every agent together, or none in particular. That is why Codex, whose logo is black or
  white, is a soft blue in charts: drawn in text color it looked like the total.

## Text direction

Names, titles and comments can be right to left in any interface language. `truncate`,
`line-clamp-*`, tooltips, `Input` and `Textarea` already follow the first letter of their text, so a
call site is readable without a `dir`. Code and monospace text stay left to right.

- Set `dir="ltr"` on a path, file name, command or branch that is not monospace, in a field (a
  search over them too) or cut off on screen. Otherwise a right-to-left folder name moves the file
  name in front of it. `MiddleTruncate` goes by most of the words, so it needs the same `dir="ltr"`.
- Set `dir="auto"` on cut-off text that people or agents write. The default is only a fallback
  there: on right-to-left text Safari draws its ellipsis over the first letters. A file name alone in
  a narrow spot, such as a tab, also uses `auto`, or its first word is what gets cut. A wrapped
  tooltip has no ellipsis and needs nothing, nor do `Input` and `Textarea`.

Set `dir={textDirection(text)}` where the first letter is a poor guide or the default does not reach:

- Thread, issue and pull request titles, which often open with an English term. `textDirection` goes
  by most of the words.
- A name inside a longer line, as in "project · machine". Wrap it in `<bdi>` so it cannot reorder
  the text around it.
- Prose that wraps without a clamp.

A `dir` on the element or an ancestor below `<body>` turns the default off; `Input`, `Textarea` and
`TooltipPopup` only look at their own. A field's own side padding flips with its text, so space
reserved for an icon beside it uses `pl`/`pr`, not `ps`/`pe`.

## Composition

Compose existing controls. Turn repeated markup and styling into shared variants or slots.
For composer notices use [ComposerBanner](../../apps/web/src/components/chat/ComposerBanner.tsx).
Its slots own styles, merge `className` with `cn` and spread remaining props. `Root` takes variant
and density. Slots that need a control render `Button`.

[ComposerBannerStack](../../apps/web/src/components/chat/ComposerBannerStack.tsx) owns priority,
expansion and dismissal transitions. Put buttons like Retry in the stack item's `actions`.
Pass `onDismiss` and `dismissLabel` for a labeled `ComposerBanner.Dismiss` button.

## Workspace card

From `md` up, every route's `SidebarInset` sits in the rounded card that
[`SidebarInsetPanel`](../../apps/web/src/components/ui/sidebar.tsx) draws, not at the window's
edges. Inside it:

- Size with `h-full` and position with `absolute`. A `fixed` element measures from the window, so
  its offsets miss the card's inset and header height.
- A sheet that belongs to the workspace mounts in `useWorkspaceOverlayContainer()`, or it covers the
  card's edge.
- Desktop web pages draw above the card, so `BrowserSurfaceSlot` rounds the corners they cover.
- The card's header is shorter than the top bar by the card's inset and border at both ends. That
  keeps its controls centred on the sidebar's and on the native window buttons, which are placed for
  the full top bar.

## Chat panes

The chat area is a [workspace of panes](../../apps/web/src/components/chatPanes/ChatPaneWorkspace.tsx)
on one `react-resizable-panels` `Grid`, even for a single thread. Every pane is a `Cell` keyed by a
stable pane id, so splitting, moving, or closing a pane never changes another pane's React parent
and never remounts its `ChatView`. Layout changes go through the pure functions in
[`chatPanes/layout.ts`](../../apps/web/src/chatPanes/layout.ts).

`ChatView` and its children register window and document listeners. With several mounted, each
listener that acts on keyboard, paste, menu, or bus input checks `usePaneInputOwner` from
[`chatPanes/paneScope.tsx`](../../apps/web/src/chatPanes/paneScope.tsx), so only the focused pane
responds. A new window-level listener inside the chat view needs the same check.

## Handlers in large components

V8 gives every closure created in one render a single shared scope. A memoized handler keeps
the scope of the render that created it, and that scope holds the other memoized values of that
render. When handlers in one component change at different times, each keeps an older scope that
holds older handlers, and old renders, with their server config and thread data, stay in memory
for as long as the component is mounted. React Compiler's memoized closures do the same.

In large, long-lived components such as `ChatView` and `ChatComposer`, write handlers as plain
functions and wrap them with [`useStableCallback`](../../apps/web/src/hooks/useStableCallback.ts)
only where they leave the component: props, hook dependency arrays, and effect or memo bodies.
Calls inside the component keep the plain function, so work that resumes after an `await` still
acts on the render it started in. A function that a child calls during render, or after an
`await`, comes from a module-level factory memoized on its inputs, so its closure keeps only
those inputs.

## Thread pop-out windows

[ThreadPopoutHost](../../apps/web/src/components/ThreadPopoutHost.tsx) draws each thread in an
empty desktop window through a [portal](../../apps/web/src/components/ThreadPopoutWindow.tsx).
Keep one React tree so connections, atoms, drafts and pending sends stay shared. Leave a placeholder
in the main window. Each thread gets one editor, terminal view and panel.

Keep main-window background throttling off while a pop-out is open. Otherwise Chromium can freeze
frames, timers and resize observers in every pop-out when the main page is covered. Browsers offer
no equivalent control.

- Pin each pop-out to one thread and pane. It shows the header, terminal and right panel but
  starts no side chats. Hide and retain tabs for other conversations. Check
  [`isThreadPoppedOut()`](../../apps/web/src/threadPopoutStore.ts) before opening such a tab and
  open the conversation's own page when hidden.
- Take the click origin from `useOwnerWindow()`. Focus can change. The URL belongs to the main
  window. A pop-out's router raises the destination window, falling back to the main one.
- Keep local quotes in `threadPopoutStore`. From either origin, `openAssistantCitation` sends a
  quote to its thread's window without navigating the source.

The code runs in one window and the nodes live in another, so:

- The pop-out's document makes its nodes with the main document's `createElement` and similar
  methods, so nodes that React or a library makes stay instances of the main window's `Element`, and
  `instanceof` checks keep working. Markup parsed from `innerHTML` and events do not: a key pressed
  in a pop-out is a `KeyboardEvent` of that window. Key routing uses `isElementOfAnyWindow()`.
  A shadow root can lose its class too: Chromium may collect its JavaScript object and recreate it
  as the pop-out's `ShadowRoot`. Check roots with `isShadowRootOfAnyWindow()`.
- Use `observeResize()` so the element’s own window reports its size. An observer created in the main window only reports a pop-out’s resize when the main window next draws, which can take indefinitely while it sits idle.
- A plain `requestAnimationFrame` waits for the main window too, and a Wayland compositor sends a
  hidden window no frames, even with throttling off. Request frames from the owner window, and
  cancel them there: handles are per window.
- The globals `window` and `document` are the main window's. Code a pop-out can show reads sizes,
  selection, focus and listeners from `useOwnerWindow()` or from an element's `ownerDocument`.
  A shortcut scope a pop-out registers passes its window as `view`.
- Two chats are mounted at once, each for a different checkout. A listener on the global `window`
  in code both can show makes a key in the main window act on the pop-out's thread. Listen on the
  owner window. A pop-out is not a background thread (`BackgroundThreadContext`): it is in the
  front of its own window.
- State that was one-per-app is one-per-window where a window acts on it: thread find, area focus
  (`workspaceFocus`) and the preview action bus.
- Every portal mounts in `usePortalContainer()`. The `components/ui` popups already do. A bare
  `createPortal(…, document.body)` opens in the main window.
- Toasts draw in the last active window if that window also holds any anchor. Root dialogs
  use `DialogWindow` to stay in the window that opened them and cancel when it closes.
  Each window hosts its own confirmation queue. A terminal close passes its window explicitly
  because focus can move while the app reads settings.
- `openThreadPopout` loads `ChatView` before it lists the window, and the host mounts it without
  `Suspense`. React can delay committing a suspended tree, and
  Tiptap destroys an editor that is not committed right after its first render. A lazy chat
  crashed the composer on the first pop-out of each launch.
- A desktop-hosted browser page is a webview in the main document, and Electron destroys a
  webview that moves. `BrowserSurfaceSlot` does not present it in a pop-out; it offers the way
  back instead.

## React Compiler

Every component and hook in `apps/web/src` must compile. Reading refs during render or setting
state in an effect can silently disable optimization for the whole function. Suppressing a lint
error leaves the skip in place. [The coverage test](../../apps/web/src/reactCompilerCoverage.test.ts)
catches skips lint misses and checks that shared timeline and pull request diff values stay cached.
Add shared values for new lists there.

- `supaterm/no-manual-memo` rejects `useMemo`, `useCallback` and `"use memo"`. If plain calls use a
  value on both sides of a hook, the compiler can withhold its cache. Move plain uses before the
  hook or inline the helper.
- Calling a function defined in the component during render (e.g. `{rowControls(id)}`) uncaches
  everything it captures. Make it a component.
- A method call on a value the compiler cannot type, such as state, props or a reassigned `let`,
  can prevent caching even a boolean. Pass that flag to a method on a ref and closures
  using the ref may lose their cache too. Prefer operators such as `items.length > 0`.
- A `use*` function without a hook caches nothing. Have a derived-value hook read its source
  hook directly. `supaterm/no-hookless-use-function` rejects hookless `use*` functions.
- `try` with `finally` and `throw` inside `try` can cause bailouts. Atom commands resolve to results,
  so cleanup can usually follow the `await`. Use `settlePromise` for a promise that may reject.
- Keep [large-component handlers](#handlers-in-large-components) stable where they leave the component.
