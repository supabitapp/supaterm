import ActivityKit
import SwiftUI
import WidgetKit

private struct Item: Identifiable {
  let row: PushRow
  let metadata: [String: String]
  let at: Int
  let asOf: Date?
  var priority: Int {
    switch row.status {
    case "approval", "user_input": return 0
    case "failed": return 1
    case "working", "starting": return 2
    default: return 3
    }
  }
  var waits: Bool { row.status == "approval" || row.status == "user_input" }
  var outdated: Bool { asOf != nil && (row.status == "working" || row.status == "starting") }
  var id: String { (metadata["environmentId"] ?? "") + "/" + row.threadId }
  var label: String {
    if outdated { return metadata["short_stale"] ?? "Out of date" }
    return metadata["short_" + row.status] ?? metadata[row.status] ?? "Supaterm"
  }
  var url: URL? {
    guard let scheme = metadata["scheme"], let environment = metadata["environmentId"] else { return nil }
    return URL(string: "\(scheme)://threads")?.appending(path: environment).appending(path: row.threadId)
  }
  var icon: String {
    switch row.status {
    case "approval": return "exclamationmark.circle.fill"
    case "user_input": return "questionmark.circle.fill"
    case "completed": return "checkmark.circle.fill"
    case "failed": return "xmark.octagon.fill"
    case "starting": return "circle.dotted"
    default: return "circle.dashed"
    }
  }
  var tint: Color {
    Color(uiColor: UIColor { traits in
      let dark = traits.userInterfaceStyle == .dark
      switch row.status {
      case "approval": return dark ? UIColor(red: 0.99, green: 0.83, blue: 0.30, alpha: 1) : .systemOrange
      case "user_input": return dark ? UIColor(red: 0.65, green: 0.71, blue: 0.99, alpha: 1) : .systemIndigo
      case "completed": return dark ? UIColor(red: 0.43, green: 0.91, blue: 0.72, alpha: 1) : .systemGreen
      case "failed": return dark ? UIColor(red: 0.99, green: 0.65, blue: 0.65, alpha: 1) : .systemRed
      default: return dark ? UIColor(red: 0.49, green: 0.83, blue: 0.99, alpha: 1) : .systemBlue
      }
    })
  }
  @ViewBuilder var glyph: some View {
    if outdated {
      Image(systemName: "clock").foregroundStyle(Color.secondary)
    } else if row.status == "working" {
      Circle().fill(tint).frame(width: 6, height: 6)
    } else {
      Image(systemName: icon).foregroundStyle(tint)
    }
  }
}

private struct Summary {
  let items: [Item]
  let active: Int
  let waiting: Int
  let starting: Bool
  let more: Bool
  let labels: [String: String]

  init(_ pushes: [PushEnvelope], starting: Bool = false, more: Bool = false, stale: Bool = false,
       labels: [String: String] = [:], now: Date = Date()) {
    items = pushes.flatMap { push -> [Item] in
      let at = push.alert.at ?? 0
      let sealed: Date? = push.alert.at == nil ? nil : Date(timeIntervalSince1970: TimeInterval(at))
      let old: Bool = sealed.map { now.timeIntervalSince($0) > 600 } ?? stale
      let asOf: Date? = old ? (sealed ?? now) : nil
      return (push.alert.rows ?? []).map { row in
        Item(row: row, metadata: push.metadata, at: at - (row.age ?? 0), asOf: asOf)
      }
    }.sorted { $0.priority == $1.priority ? $0.at > $1.at : $0.priority < $1.priority }
    waiting = pushes.reduce(0) { $0 + ($1.alert.waiting ?? 0) }
    active = waiting + pushes.reduce(0) { $0 + ($1.alert.working ?? 0) }
    self.starting = starting
    self.more = more
    self.labels = pushes.first?.metadata ?? labels
  }

  init(_ context: ActivityViewContext<PushActivity>) {
    let channel = context.attributes.channel
    let pushes = (context.state.updates ?? []).compactMap { ActivityRecord.open($0, channel: channel) }
    let labels = pushes.isEmpty ? try? ActivityRecord.all(channel: channel).first?.record.recipient.metadata : nil
    self.init(pushes, starting: !context.isStale && context.state.isStarting, more: context.state.more == true,
              stale: context.isStale, labels: labels ?? [:])
  }

  var icon: String { items.first?.icon ?? (starting ? "ellipsis" : "clock") }
  var tint: Color { items.first?.tint ?? .secondary }
  var status: String {
    if starting { return labels["starting"] ?? "Connecting" }
    return items.first?.label ?? labels["stale"] ?? "Agent status out of date"
  }

  func countLabel(_ name: String, _ count: Int) -> String {
    if !more, let exact = labels[name + String(count)] { return exact }
    let value = String(count) + (more ? "+" : "")
    let label = labels[name == "active" ? "working" : "waiting"] ?? ""
    return "\(value) \(label)"
  }

  var title: String {
    if active > 0 { return countLabel("active", active) }
    guard let first = items.first else { return status }
    return labels[first.row.status] ?? first.label
  }

  private static let logo = UIImage(named: "ActivityMark")?.preparingThumbnail(of: CGSize(width: 48, height: 48))

  @ViewBuilder var mark: some View {
    if let logo = Self.logo {
      Image(uiImage: logo).resizable().frame(width: 16, height: 16)
        .clipShape(RoundedRectangle(cornerRadius: 4)).accessibilityLabel("Supaterm")
    } else {
      Image(systemName: "terminal").accessibilityLabel("Supaterm")
    }
  }

  private func row(_ item: Item) -> some View {
    HStack(spacing: 8) {
      item.glyph.font(.system(size: 11, weight: .semibold)).frame(width: 16)
      Text(item.row.thread).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.primary)
      Spacer(minLength: 12)
      Text(item.row.project).font(.system(size: 12)).foregroundStyle(Color.secondary)
      if item.waits, let asOf = item.asOf {
        (Text((labels["as_of"] ?? "As of") + " ") + Text(asOf, style: .time))
          .font(.system(size: 12)).monospacedDigit().foregroundStyle(Color.secondary)
      }
    }.lineLimit(1).padding(.vertical, 3).contentShape(Rectangle())
      .accessibilityElement(children: .combine).accessibilityValue(item.label)
  }

  func rows(_ limit: Int) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(items.prefix(limit)) { item in
        if let url = item.url {
          Link(destination: url) { row(item) }
        } else {
          row(item)
        }
      }
    }.padding(.vertical, -3).privacySensitive()
  }

  var header: some View {
    HStack(spacing: 8) {
      mark
      Text(title).foregroundStyle(active == 0 ? tint : .primary)
      if waiting > 0 {
        Spacer(minLength: 12)
        Text(countLabel("attention", waiting)).foregroundStyle(tint)
      }
    }.font(.system(size: 13, weight: .semibold)).monospacedDigit()
      .lineLimit(1).minimumScaleFactor(0.75).privacySensitive()
  }
}

private struct ActivityBanner: View {
  @Environment(\.activityFamily) private var family
  @Environment(\.isLuminanceReduced) private var dimmed
  let summary: Summary
  let state: PushActivity.ContentState

  var body: some View {
    let small = family == .small
    VStack(alignment: .leading, spacing: small ? 6 : 10) {
      if small {
        HStack {
          summary.mark
          Text(summary.waiting > 0 ? summary.countLabel("attention", summary.waiting) : summary.title)
            .font(.caption.bold()).foregroundStyle(summary.tint).lineLimit(1).minimumScaleFactor(0.7)
        }.privacySensitive()
      } else {
        summary.header
      }
      summary.rows(small ? 1 : 5)
    }.frame(maxWidth: .infinity, alignment: .leading)
      .padding(small ? 10 : 14)
      // Live Activities have no Transaction; keying only while dimmed keeps the system animation when bright.
      .animation(nil, value: dimmed ? state : nil)
      .widgetURL(summary.items.first?.url)
  }
}

private struct ActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: PushActivity.self) { context in
      let banner = ActivityBanner(summary: Summary(context), state: context.state)
      if #available(iOS 26, *) {
        banner.activityBackgroundTint(.clear)
      } else {
        banner
      }
    } dynamicIsland: { context in
      let summary = Summary(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 5) {
            summary.mark
            Text(summary.active > 0 ? String(summary.active) + (summary.more ? "+" : "") : summary.status)
              .font(.system(size: 13, weight: .bold)).foregroundStyle(summary.tint)
          }.padding(4).privacySensitive()
        }
        DynamicIslandExpandedRegion(.bottom) {
          summary.rows(3).padding(.horizontal, 8).frame(maxWidth: .infinity, alignment: .leading)
        }
      } compactLeading: {
        summary.mark
      } compactTrailing: {
        if let first = summary.items.first, first.row.status == "working" || first.row.status == "starting" {
          Image(systemName: summary.icon).foregroundStyle(summary.tint).accessibilityLabel(summary.title)
        } else {
          Text(summary.status).font(.caption2.weight(.semibold)).foregroundStyle(summary.tint)
            .lineLimit(1).minimumScaleFactor(0.7).privacySensitive()
        }
      } minimal: {
        Image(systemName: summary.icon).foregroundStyle(summary.tint)
      }.widgetURL(summary.items.first?.url)
    }
    .supplementalActivityFamilies([.small, .medium])
  }
}

@main
struct PushWidgets: WidgetBundle {
  var body: some Widget {
    ActivityWidget()
  }
}
