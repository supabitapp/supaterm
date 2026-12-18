import AppKit
import SwiftUI

// B's strike as the build renders it from @supaterm/brand
// (scripts/lib/mac-installer-bolt.ts): the lit pixels only, in the 1000-unit
// frame, with where that frame lands in the icon tile.
struct BoltStrike: Decodable {
  struct Tile: Decodable {
    let originX: Double
    let originY: Double
    let scale: Double
  }

  let seconds: Double
  let pulse: String
  let tile: Tile
  let frames: [[[Double]]]

  static let bundled: BoltStrike? = Bundle.main.url(forResource: "bolt", withExtension: "json")
    .flatMap { try? Data(contentsOf: $0) }
    .flatMap { try? JSONDecoder().decode(BoltStrike.self, from: $0) }

  func paint(at date: Date, in context: inout GraphicsContext, side: CGFloat) {
    let cycles = date.timeIntervalSinceReferenceDate / seconds
    let loop = cycles - cycles.rounded(.down)
    let steps = frames[Int(loop * Double(frames.count)) % frames.count]
    let colour = Color(hex: pulse)
    context.translateBy(x: tile.originX * side, y: tile.originY * side)
    context.scaleBy(x: tile.scale * side, y: tile.scale * side)
    for (step, coordinates) in steps.enumerated() where !coordinates.isEmpty {
      var layer = context
      layer.opacity = Double(step + 1) / Double(steps.count)
      var path = Path()
      for start in stride(from: 0, to: coordinates.count, by: 3) {
        let size = coordinates[start + 2]
        path.addRect(CGRect(x: coordinates[start], y: coordinates[start + 1], width: size, height: size))
      }
      layer.fill(path, with: .color(colour))
    }
  }
}

struct StrikingIcon: View {
  let striking: Bool
  let side: CGFloat
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  var body: some View {
    Image(nsImage: NSApp.applicationIconImage)
      .resizable()
      .frame(width: side, height: side)
      .overlay {
        if striking, !reduceMotion, let strike = BoltStrike.bundled {
          TimelineView(.animation(minimumInterval: 1.0 / 30)) { timeline in
            Canvas { context, size in
              strike.paint(at: timeline.date, in: &context, side: size.width)
            }
          }
          .transition(.opacity)
        }
      }
      .animation(.easeOut(duration: 0.4), value: striking)
      .accessibilityHidden(true)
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
