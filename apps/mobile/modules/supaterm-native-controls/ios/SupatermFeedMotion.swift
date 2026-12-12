#if targetEnvironment(simulator)
import UIKit

final class SupatermFeedMotion: NSObject {
  private var frames: [[String: Int]] = []
  private weak var window: UIWindow?
  private var prefix = ""
  private var displayLink: CADisplayLink?

  func start(window: UIWindow, threadId: String) {
    stop()
    self.window = window
    prefix = "feed-motion:\(threadId):"
    frames.removeAll()
    let link = CADisplayLink(target: self, selector: #selector(sample))
    displayLink = link
    link.add(to: .main, forMode: .common)
  }

  func stop() {
    displayLink?.invalidate()
    displayLink = nil
  }

  func takeFrames() -> [[String: Int]] {
    stop()
    return frames
  }

  @objc private func sample() {
    guard let window else { return stop() }
    var rows: [String: Int] = [:]
    func visit(_ view: UIView) {
      guard !view.isHidden, view.alpha > 0 else { return }
      if let id = view.accessibilityIdentifier, id.hasPrefix(prefix) {
        let rect = view.convert(view.bounds, to: window)
        if rect.intersects(window.bounds) {
          rows[String(id.dropFirst(prefix.count))] = Int(rect.minY.rounded())
        }
        return
      }
      for child in view.subviews { visit(child) }
    }
    visit(window)
    frames.append(rows)
    if frames.count >= 3600 { stop() }
  }
}
#endif
