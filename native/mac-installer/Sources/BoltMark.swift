import AppKit
import SwiftUI

// B's frames as the build renders them from @supaterm/brand
// (scripts/lib/mac-installer-bolt.ts), in the website hero's 1000-unit frame.
struct BoltArt: Decodable {
  struct Bloom: Decodable {
    enum Layer: String, Decodable {
      case hot
      case warm
    }

    let radius: Double
    let strength: Double
    let layer: Layer
  }

  struct Stop: Decodable {
    let at: Double
    let colour: String
  }

  struct Gradient: Decodable {
    let x0: Double
    let y0: Double
    let x1: Double
    let y1: Double
    let stops: [Stop]
  }

  struct Aura: Decodable {
    let hot: String
    let warm: String
  }

  struct Frame: Decodable {
    let gain: Double
    let squares: [Double]
  }

  struct Animation: Decodable {
    let seconds: Double
    let colours: [String]
    let gradient: Gradient?
    let aura: Aura
    let frames: [Frame]
  }

  let height: Double
  let bloom: [Bloom]
  let rest: [Double]
  let thinking: Animation
  let error: Animation

  static let bundled: BoltArt? = Bundle.main.url(forResource: "bolt", withExtension: "json")
    .flatMap { try? Data(contentsOf: $0) }
    .flatMap { try? JSONDecoder().decode(BoltArt.self, from: $0) }
}

struct BoltMark: View {
  enum Mood {
    case thinking
    case idle
    case error
  }

  private static let errorLoops = 3.0
  private static let floatSeconds = 5.2

  let mood: Mood
  let height: CGFloat
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.displayScale) private var displayScale
  @State private var moodStart = Date.now
  @State private var errorSettled = false
  @State private var bloom: [CGImage] = []

  var body: some View {
    if let art = BoltArt.bundled {
      live(art)
    } else {
      Image(nsImage: NSApp.applicationIconImage)
        .resizable()
        .frame(width: height, height: height)
    }
  }

  private var moving: Bool {
    switch mood {
    case .thinking: !reduceMotion
    case .error: !reduceMotion && !errorSettled
    case .idle: false
    }
  }

  private func live(_ art: BoltArt) -> some View {
    let animation = mood == .error ? art.error : art.thinking
    let scale = height / art.height
    return TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !moving)) { context in
      let elapsed = context.date.timeIntervalSince(moodStart)
      let frame = moving ? animation.frames[frameIndex(elapsed, animation)] : nil
      let gain = frame?.gain ?? 1
      ZStack {
        ForEach(Array(bloom.enumerated()), id: \.offset) { index, image in
          Image(decorative: image, scale: displayScale)
            .blendMode(.plusLighter)
            .opacity(min(1, art.bloom[index].strength * gain))
        }
        Canvas { context, size in
          paint(frame?.squares ?? art.rest, animation, scale: scale, in: &context, size: size)
        }
        .frame(width: 1000 * scale, height: 1000 * scale)
      }
      .offset(y: moving ? floatOffset(elapsed) : 0)
    }
    .frame(width: height, height: height)
    .accessibilityHidden(true)
    .task(id: mood) {
      moodStart = .now
      errorSettled = false
      bloom = renderBloom(art, animation)
      guard mood == .error else { return }
      try? await Task.sleep(for: .seconds(art.error.seconds * Self.errorLoops))
      errorSettled = !Task.isCancelled
    }
  }

  private func frameIndex(_ elapsed: TimeInterval, _ animation: BoltArt.Animation) -> Int {
    let phase = (elapsed / animation.seconds).truncatingRemainder(dividingBy: 1)
    return min(animation.frames.count - 1, Int(phase * Double(animation.frames.count)))
  }

  private func floatOffset(_ elapsed: TimeInterval) -> CGFloat {
    -cos(elapsed / Self.floatSeconds * 2 * .pi) * height * 0.035
  }

  private func paint(
    _ squares: [Double],
    _ animation: BoltArt.Animation,
    scale: CGFloat,
    in context: inout GraphicsContext,
    size: CGSize
  ) {
    var steps = Array(repeating: Path(), count: animation.colours.count)
    for start in stride(from: 0, to: squares.count - 3, by: 4) {
      let rect = CGRect(x: squares[start], y: squares[start + 1], width: squares[start + 2], height: squares[start + 2])
      steps[min(Int(squares[start + 3]), steps.count - 1)].addRect(rect)
    }
    context.scaleBy(x: scale, y: scale)
    for (step, path) in steps.enumerated() where !path.isEmpty {
      if step == 0, let gradient = animation.gradient {
        context.fill(
          path,
          with: .linearGradient(
            Gradient(stops: gradient.stops.map { .init(color: Color(hex: $0.colour), location: $0.at) }),
            startPoint: CGPoint(x: gradient.x0, y: gradient.y0),
            endPoint: CGPoint(x: gradient.x1, y: gradient.y1)
          )
        )
      } else {
        context.fill(path, with: .color(Color(hex: animation.colours[step])))
      }
    }
  }

  // The aura only swells with the strike, so its blurred layers are drawn once
  // and each frame just sets how strongly they show.
  private func renderBloom(_ art: BoltArt, _ animation: BoltArt.Animation) -> [CGImage] {
    let scale = height / art.height
    let side = height * 4
    return art.bloom.compactMap { layer -> CGImage? in
      let colour = Color(hex: layer.layer == .hot ? animation.aura.hot : animation.aura.warm)
      let renderer = ImageRenderer(
        content: Canvas { context, size in
          context.translateBy(x: size.width / 2, y: size.height / 2)
          context.scaleBy(x: scale, y: scale)
          context.translateBy(x: -500, y: -500)
          var path = Path()
          for start in stride(from: 0, to: art.rest.count - 3, by: 4) {
            path.addRect(
              CGRect(x: art.rest[start], y: art.rest[start + 1], width: art.rest[start + 2], height: art.rest[start + 2])
                .insetBy(dx: -0.7, dy: -0.7)
            )
          }
          context.fill(path, with: .color(colour))
        }
        .frame(width: side, height: side)
        .blur(radius: layer.radius * height)
      )
      renderer.scale = displayScale
      return renderer.cgImage
    }
  }
}

extension Color {
  init(hex: String) {
    let value = UInt32(hex.dropFirst(), radix: 16) ?? 0
    self.init(
      .sRGB,
      red: Double((value >> 16) & 0xFF) / 255,
      green: Double((value >> 8) & 0xFF) / 255,
      blue: Double(value & 0xFF) / 255
    )
  }
}
