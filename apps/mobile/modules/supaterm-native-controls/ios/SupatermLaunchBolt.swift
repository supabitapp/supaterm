import ExpoModulesCore
import UIKit

public final class SupatermLaunchBoltSubscriber: ExpoAppDelegateSubscriber {
  public func customizeRootView(_ rootView: UIView) {
    // expo-splash-screen installs the launch screen from its own subscriber, which can run after this one.
    DispatchQueue.main.async {
      SupatermLaunchBolt.shared.think(on: rootView)
    }
  }
}

/// The launch screen's bolt thinks like the desktop Dock icon from the first frame, before JS
/// runs, until JS settles it. Core Animation runs it in the render server, off the app's threads.
final class SupatermLaunchBolt {
  static let shared = SupatermLaunchBolt()

  private static let dimDuration = 0.6
  private static let relightDuration = 0.24

  private var layers: [CALayer] = []

  func think(on rootView: UIView) {
    guard layers.isEmpty, !UIAccessibility.isReduceMotionEnabled,
          rootView.responds(to: NSSelectorFromString("loadingView")),
          let loadingView = rootView.value(forKey: "loadingView") as? UIView
    else { return }
    loadingView.layoutIfNeeded()
    guard let icon = Self.imageView(in: loadingView), icon.bounds.width > 0 else { return }

    let art = SupatermLaunchBoltArt.self
    let size = icon.bounds.width
    let pitchX = art.pitchX * size
    let pitchY = art.pitchY * size
    let cell = { (column: Double, row: Double) in
      CGRect(
        x: art.ledX * size + (column - 0.5) * pitchX,
        y: art.ledY * size + (row - 0.5) * pitchY,
        width: pitchX,
        height: pitchY)
    }

    let columns = Double(art.cells.map(\.column).max() ?? 0) + 1
    let rows = Double(art.cells.map(\.row).max() ?? 0) + 1
    let hue = CALayer()
    hue.frame = CGRect(origin: cell(-1, -1).origin, size: CGSize(width: (columns + 2) * pitchX, height: (rows + 2) * pitchY))
    hue.masksToBounds = true
    hue.compositingFilter = "hueBlendMode"
    hue.addSublayer(Self.rainbow(step: art.hueWavelengthCells * pitchX / 2, covering: hue.bounds.size))

    let leds = CALayer()
    leds.frame = icon.bounds
    let count = art.sparkLevels.count
    let dim = art.sparkLevels.map { NSNumber(value: art.dimming * (1 - $0)) }
    let keyTimes = (0..<count).map { NSNumber(value: Double($0) / Double(count - 1)) }
    for led in art.cells {
      let layer = CALayer()
      layer.frame = cell(Double(led.column), Double(led.row))
      layer.backgroundColor = UIColor.black.cgColor
      let spark = CAKeyframeAnimation(keyPath: "opacity")
      spark.values = dim
      spark.keyTimes = keyTimes
      spark.duration = led.cycle
      spark.timeOffset = led.start * led.cycle
      spark.repeatCount = .infinity
      layer.add(spark, forKey: "spark")
      leds.addSublayer(layer)
    }

    layers = [hue, leds]
    for layer in layers {
      icon.layer.addSublayer(layer)
      Self.fade(layer, from: 0, to: 1, duration: Self.dimDuration)
    }
  }

  /// Lights the bolt back up, then calls `done`.
  func settle(_ done: @escaping () -> Void) {
    guard !layers.isEmpty else { return done() }
    let settling = layers
    layers = []
    CATransaction.begin()
    CATransaction.setCompletionBlock {
      settling.forEach { $0.removeFromSuperlayer() }
      done()
    }
    for layer in settling {
      Self.fade(layer, from: layer.presentation()?.opacity ?? layer.opacity, to: 0, duration: Self.relightDuration)
    }
    CATransaction.commit()
  }

  private static func fade(_ layer: CALayer, from: Float, to: Float, duration: CFTimeInterval) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.opacity = to
    CATransaction.commit()
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = from
    fade.toValue = to
    fade.duration = duration
    fade.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    layer.add(fade, forKey: "fade")
  }

  /// Hues that fall along the diagonal, moving one turn down it every hue period.
  private static func rainbow(step: CGFloat, covering area: CGSize) -> CALayer {
    let turns = ceil((max(area.width, area.height) + step) / step)
    let stops = Int(turns) * 6
    let gradient = CAGradientLayer()
    gradient.frame = CGRect(x: -step, y: -step, width: turns * step, height: turns * step)
    gradient.startPoint = .zero
    gradient.endPoint = CGPoint(x: 1, y: 1)
    gradient.colors = (0...stops).map {
      UIColor(hue: CGFloat(6 - $0 % 6) / 6, saturation: 1, brightness: 1, alpha: 1).cgColor
    }
    gradient.locations = (0...stops).map { NSNumber(value: Double($0) / Double(stops)) }
    let flow = CABasicAnimation(keyPath: "transform.translation")
    flow.fromValue = NSValue(cgSize: .zero)
    flow.toValue = NSValue(cgSize: CGSize(width: step, height: step))
    flow.duration = SupatermLaunchBoltArt.huePeriod
    flow.repeatCount = .infinity
    gradient.add(flow, forKey: "flow")
    return gradient
  }

  private static func imageView(in view: UIView) -> UIImageView? {
    if let image = view as? UIImageView { return image }
    return view.subviews.lazy.compactMap { imageView(in: $0) }.first
  }
}
