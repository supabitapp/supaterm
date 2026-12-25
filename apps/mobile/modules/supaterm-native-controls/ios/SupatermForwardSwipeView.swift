import ExpoModulesCore
import UIKit

/// Lets a swipe from the trailing screen edge drive the next push of the navigation controller this
/// view sits in, the mirror of UIKit's back swipe. JavaScript performs the push: it hears
/// `onSwipeStart`, navigates, and the push UIKit then starts follows the finger. Cancelling removes
/// the pushed screen the way a native Back does, so the stack reports it as a native dismissal.
final class SupatermForwardSwipeView: ExpoView, UIGestureRecognizerDelegate, UINavigationControllerDelegate {
  /// How long a released swipe waits for a push that JavaScript may have decided not to make.
  private static let pushDeadline: TimeInterval = 0.3
  private static let edgeWidth: CGFloat = 24
  private static let catchUpDuration: TimeInterval = 0.25

  private enum Phase {
    case idle
    case tracking
    case released(commit: Bool)
  }

  let onSwipeStart = EventDispatcher()
  let onSwipeEnd = EventDispatcher()

  var swipeEnabled = false {
    didSet { if case .idle = phase { edgePan.isEnabled = swipeEnabled } }
  }

  /// Not a `UIScreenEdgePanGestureRecognizer`: on iOS 27 it stopped recognizing after a cancelled push
  /// until its view left the window.
  private lazy var edgePan: UIPanGestureRecognizer = {
    let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
    pan.maximumNumberOfTouches = 1
    pan.delegate = self
    return pan
  }()

  private weak var screen: UIViewController?
  private weak var navigation: UINavigationController?
  private var phase = Phase.idle
  private var push: ForwardPushTransition?
  /// The finger has already moved when JavaScript's push arrives; the page closes that gap.
  private var gap: CGFloat = 0
  private var initialGap: CGFloat = 0
  private var catchUp: CADisplayLink?
  private var catchUpStart: CFTimeInterval = 0
  private var expiry: DispatchWorkItem?

  deinit {
    MainActor.assumeIsolated {
      endWait()
      edgePan.view?.removeGestureRecognizer(edgePan)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else { return }
    var responder: UIResponder? = next
    var child: UIViewController?
    while let current = responder {
      if let navigation = current as? UINavigationController {
        self.navigation = navigation
        break
      }
      if let controller = current as? UIViewController { child = controller }
      responder = current.next
    }
    guard navigation != nil, let child else { return }
    screen = child
    if edgePan.view !== child.view { child.view.addGestureRecognizer(edgePan) }
  }

  private var isRightToLeft: Bool { effectiveUserInterfaceLayoutDirection == .rightToLeft }
  private var width: CGFloat { max(navigation?.view.bounds.width ?? 0, 1) }

  private func forward(_ value: CGFloat) -> CGFloat { isRightToLeft ? value : -value }

  private var distance: CGFloat { forward(edgePan.translation(in: navigation?.view).x) }

  @objc private func handlePan(_ pan: UIPanGestureRecognizer) {
    switch pan.state {
    case .began:
      phase = .tracking
      navigation?.delegate = self
      cancelReactTouches()
      onSwipeStart()
    case .changed:
      followFinger()
    case .ended, .cancelled, .failed:
      guard case .tracking = phase else { return }
      let velocity = forward(pan.velocity(in: navigation?.view).x)
      let commit = pan.state == .ended && (distance + velocity * 0.3) / width > 0.5
      phase = .released(commit: commit)
      stopCatchUp()
      onSwipeEnd(["committed": commit])
      if let push {
        push.release(commit: commit, velocity: velocity / width)
      } else {
        awaitLatePush(commit: commit)
      }
    default:
      break
    }
  }

  private func followFinger() {
    push?.update(max(distance - gap, 0) / width)
  }

  private func startCatchUp() {
    guard case .tracking = phase else { return }
    initialGap = distance
    gap = initialGap
    catchUpStart = CACurrentMediaTime()
    let link = CADisplayLink(target: self, selector: #selector(closeGap(_:)))
    catchUp = link
    link.add(to: .main, forMode: .common)
  }

  @objc private func closeGap(_ link: CADisplayLink) {
    let elapsed = min((link.targetTimestamp - catchUpStart) / Self.catchUpDuration, 1)
    gap = initialGap * pow(1 - elapsed, 3)
    followFinger()
    if elapsed == 1 { stopCatchUp() }
  }

  private func stopCatchUp() {
    catchUp?.invalidate()
    catchUp = nil
  }

  private func awaitLatePush(commit: Bool) {
    // A tap on a row meanwhile would start a push that this swipe would then cancel.
    if !commit { navigation?.view.isUserInteractionEnabled = false }
    let expiry = DispatchWorkItem { [weak self] in self?.finish() }
    self.expiry = expiry
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.pushDeadline, execute: expiry)
  }

  private func endWait() {
    expiry?.cancel()
    expiry = nil
    navigation?.view.isUserInteractionEnabled = true
  }

  private func finish() {
    endWait()
    stopCatchUp()
    push = nil
    phase = .idle
    if navigation?.delegate === self { navigation?.delegate = nil }
    edgePan.isEnabled = swipeEnabled
  }

  /// React Native's touch handler ignores recognizers inside its surface, so the row under the
  /// finger would still get its press.
  private func cancelReactTouches() {
    guard let handlerClass = NSClassFromString("RCTSurfaceTouchHandler") else { return }
    var ancestor: UIView? = self
    while let view = ancestor {
      if let handler = view.gestureRecognizers?.first(where: { $0.isKind(of: handlerClass) }) {
        handler.isEnabled = false
        handler.isEnabled = true
        return
      }
      ancestor = view.superview
    }
  }

  // MARK: - UIGestureRecognizerDelegate

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === edgePan else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
    guard swipeEnabled, case .idle = phase, let navigation, let screen else { return false }
    return navigation.topViewController === screen
      && navigation.transitionCoordinator == nil
      && navigation.delegate == nil
      && movesForward
  }

  private var movesForward: Bool {
    let velocity = edgePan.velocity(in: navigation?.view)
    return forward(velocity.x) > abs(velocity.y)
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard let area = edgePan.view else { return false }
    let x = touch.location(in: area).x
    return isRightToLeft ? x <= Self.edgeWidth : x >= area.bounds.width - Self.edgeWidth
  }

  /// A list row swipes the same way, so at the edge its pan waits for this one to fail.
  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldBeRequiredToFailBy other: UIGestureRecognizer
  ) -> Bool {
    swipeEnabled && other is UIPanGestureRecognizer && !(other.view is UIScrollView)
  }

  // MARK: - UINavigationControllerDelegate

  func navigationController(
    _ navigationController: UINavigationController,
    animationControllerFor operation: UINavigationController.Operation,
    from fromVC: UIViewController,
    to toVC: UIViewController
  ) -> UIViewControllerAnimatedTransitioning? {
    guard operation == .push, fromVC === screen, push == nil else { return nil }
    endWait()
    let push = ForwardPushTransition(rightToLeft: isRightToLeft) { [weak self] in self?.finish() }
    switch phase {
    case .released(commit: true):
      push.wantsInteractiveStart = false
    case .released(commit: false):
      push.onStart = { [weak push] in push?.release(commit: false, velocity: 0) }
    default:
      push.onStart = { [weak self] in self?.startCatchUp() }
    }
    self.push = push
    return push
  }

  func navigationController(
    _ navigationController: UINavigationController,
    interactionControllerFor animationController: UIViewControllerAnimatedTransitioning
  ) -> UIViewControllerInteractiveTransitioning? {
    animationController as? ForwardPushTransition
  }
}

/// UIKit offers its own push only without a finger on it, so this draws the same motion: the page
/// slides in over the list, which moves a third as far under a light shade.
private final class ForwardPushTransition: UIPercentDrivenInteractiveTransition, UIViewControllerAnimatedTransitioning {
  private static let duration: TimeInterval = 0.4
  private static let parallax: CGFloat = 0.3

  var onStart: (() -> Void)?
  private let rightToLeft: Bool
  private let onEnd: () -> Void
  private var animator: UIViewPropertyAnimator?
  private weak var page: UIViewController?

  init(rightToLeft: Bool, onEnd: @escaping () -> Void) {
    self.rightToLeft = rightToLeft
    self.onEnd = onEnd
    super.init()
  }

  func release(commit: Bool, velocity: CGFloat) {
    let remaining = max(commit ? 1 - percentComplete : percentComplete, 0.01)
    let speed = max(commit ? velocity : -velocity, 0) / remaining
    timingCurve = UISpringTimingParameters(dampingRatio: 1, initialVelocity: CGVector(dx: min(speed, 30), dy: 0))
    if commit { finish() } else { cancel() }
  }

  override func startInteractiveTransition(_ transitionContext: UIViewControllerContextTransitioning) {
    super.startInteractiveTransition(transitionContext)
    if let onStart { DispatchQueue.main.async(execute: onStart) }
  }

  func transitionDuration(using transitionContext: UIViewControllerContextTransitioning?) -> TimeInterval {
    Self.duration
  }

  func animateTransition(using transitionContext: UIViewControllerContextTransitioning) {
    interruptibleAnimator(using: transitionContext).startAnimation()
  }

  func interruptibleAnimator(using context: UIViewControllerContextTransitioning) -> UIViewImplicitlyAnimating {
    if let animator { return animator }
    let animator = UIViewPropertyAnimator(
      duration: Self.duration,
      timingParameters: UISpringTimingParameters(dampingRatio: 1)
    )
    self.animator = animator
    page = context.viewController(forKey: .to)
    guard let from = context.view(forKey: .from), let to = context.view(forKey: .to), let page
    else {
      animator.addAnimations {}
      animator.addCompletion { _ in context.completeTransition(!context.transitionWasCancelled) }
      return animator
    }
    let container = context.containerView
    let direction: CGFloat = rightToLeft ? -1 : 1
    let width = container.bounds.width
    let shade = UIView(frame: container.bounds)
    shade.backgroundColor = .black
    shade.alpha = 0
    shade.isUserInteractionEnabled = false
    to.frame = context.finalFrame(for: page)
    container.addSubview(shade)
    container.addSubview(to)
    to.transform = CGAffineTransform(translationX: direction * width, y: 0)
    animator.addAnimations {
      to.transform = .identity
      from.transform = CGAffineTransform(translationX: -direction * width * Self.parallax, y: 0)
      shade.alpha = 0.1
    }
    animator.addCompletion { _ in
      from.transform = .identity
      to.transform = .identity
      shade.removeFromSuperview()
      let completed = !context.transitionWasCancelled
      if !completed { to.removeFromSuperview() }
      context.completeTransition(completed)
    }
    return animator
  }

  func animationEnded(_ transitionCompleted: Bool) {
    animator = nil
    onEnd()
    guard !transitionCompleted, let page else { return }
    // UIKit takes a cancelled push off the stack without this callback, which is how
    // react-native-screens learns that a screen was dismissed natively.
    DispatchQueue.main.async {
      if page.parent == nil { page.didMove(toParent: nil) }
    }
  }
}
