# Mobile navigation

Home and thread routes share the [root native stack](../../apps/mobile/src/Stack.tsx) so UIKit
animates headers within one navigation controller. The iPad sidebar has its own stack. See
[Mobile layout](./11_mobile-layout.md) for how the stack maps to columns, sheets, and panes.

A new thread's draft is the same `Thread` route with `draft` params.
[`ThreadScreenHost`](../../apps/mobile/src/features/threads/ThreadScreenHost.tsx) keeps one detail
screen mounted, and sending the first message swaps the params in place
([`submittedThreadParams`](../../apps/mobile/src/features/threads/thread-route-state.ts)). Pushing or
replacing the route on submit flashes between two surfaces.

## Selecting versus drilling in

- **Select** replaces the workspace's detail page via
  [`selectWorkspaceDetail`](../../apps/mobile/src/features/layout/workspace/workspace-detail-selection.ts),
  which keeps route keys when updating in place.
- **Drill in** pushes a page with `StackActions.push` so Back returns.

Lint rejects `navigate` to `Thread` or `PullRequest` because its behavior depends on what happens to
be on top. Never infer intent from transition events, which UIKit also emits for sidebar appearances
and layout changes. Settings pages beside the list share one native screen whose content swaps, so
moving between them never pops the column or unmounts its header.

## UIKit and `react-native-screens` fork constraints

The [react-native-screens fork](../../apps/mobile/deps/README.md#react-native-screens) preserves
native header behavior that is easy to break:

- Keep the brand in `headerTitle`, or UIKit on iOS 26.5 morphs it into the next screen's Back button.
- Keep the empty native label that supplies custom title geometry, so UIKit's scroll-edge fade
  recognizes Fabric text views.
- Keep independent caches for leading, trailing and center item groups and header config. Rebuilding
  an unchanged group pulls buttons out of an active UIKit animation.
- A horizontal `ScrollView` at its leading edge yields to the full-screen back gesture.
- Register header scroll views only through
  [`NativeScrollViewMarker`](../../apps/mobile/src/native/NativeScrollViewMarker.tsx) or
  `NativeScrollView` (lint enforces this). Shifting the bounds origin rather than the content offset
  stops React Native layout passes from resetting scroll position under the sidebar.

## Native media presentations

- iOS uses AVKit for full-screen video, Quick Look for documents, and our own
  [image viewer](../../apps/mobile/modules/supaterm-native-controls/ios/SupatermNativeImageViewer.swift)
  for images, because Quick Look drags images during swipe and dismiss. A custom zoom transition over
  AVKit or Quick Look breaks Close and interactive dismissal.
- Hold local file leases until UIKit finishes dismissing. Video cleanup restores the prior audio
  configuration without deactivating the shared audio session.
- Pin a video preview's signed URL for its lifetime, because reacting to token refreshes restarts
  playback. Give Quick Look temporary copies so previewing cannot change workspace files.
