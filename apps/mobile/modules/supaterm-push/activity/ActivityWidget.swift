import ActivityKit
import SwiftUI
import WidgetKit

private struct StatusStyle {
  let status: String
  var waits: Bool { status == "approval" || status == "user_input" }
  var glyph: some View { Image(systemName: icon).foregroundStyle(tint) }
  var icon: String {
    switch status {
    case "stale": return "icloud.slash"
    case "approval": return "exclamationmark.shield"
    case "user_input": return "questionmark.circle"
    case "completed": return "checkmark.circle"
    case "failed": return "exclamationmark.circle"
    default: return "circle.dashed"
    }
  }
  var tint: Color {
    Color(uiColor: UIColor { traits in
      let dark = traits.userInterfaceStyle == .dark
      switch status {
      case "approval": return UIColor(hex: dark ? 0xffb900 : 0x973c00)
      case "user_input": return UIColor(hex: dark ? 0xa3b3ff : 0x4f39f6)
      case "completed": return UIColor(hex: dark ? 0x00d492 : 0x007a55)
      case "failed": return UIColor(hex: dark ? 0xff6467 : 0xc10007)
      default: return .secondaryLabel
      }
    })
  }
}

private extension UIColor {
  convenience init(hex: Int) {
    self.init(
      red: CGFloat(hex >> 16 & 0xff) / 255, green: CGFloat(hex >> 8 & 0xff) / 255,
      blue: CGFloat(hex & 0xff) / 255, alpha: 1)
  }
}

private struct Item: Identifiable, Equatable {
  let row: PushRow
  let metadata: [String: String]
  let at: Int
  let asOf: Date?
  var priority: Int {
    switch row.status {
    case "approval", "user_input": return 0
    case "failed": return 1
    case "completed": return 2
    default: return 3
    }
  }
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
  var style: StatusStyle { StatusStyle(status: outdated ? "stale" : row.status) }
}

private struct Summary: Equatable {
  let items: [Item]
  let ready: [Count]
  let running: [Count]
  let headlines: [Headline]
  let starting: Bool
  let more: Bool
  let labels: [String: String]

  struct Count: Identifiable, Equatable {
    let status: String
    let value: Int
    var id: String { status }
  }

  struct Headline: Equatable {
    let name: String
    let value: Int
  }

  private struct Source {
    let snapshot: ActivitySnapshot
    let metadata: [String: String]
    let asOf: Date?
  }

  private static func sources(_ context: ActivityViewContext<PushActivity>, now: Date) -> [Source] {
    let attributes = context.attributes
    let updates = context.state.updates ?? []
    let pushed = updates.compactMap { update -> Source? in
      guard let push = ActivityRecord.open(update, channel: attributes.channel) else { return nil }
      let sealed = push.alert.at.map { Date(timeIntervalSince1970: TimeInterval($0)) }
      let old = sealed.map { now.timeIntervalSince($0) > 600 } ?? context.isStale
      return Source(snapshot: ActivitySnapshot(push.alert), metadata: push.metadata, asOf: old ? (sealed ?? now) : nil)
    }
    guard !context.isStale, let until = attributes.previewUntil, now < until,
          let records = try? ActivityRecord.all(channel: attributes.channel) else { return pushed }
    let received = Set(updates.compactMap(\.keyId))
    return pushed + records.compactMap { id, record in
      guard !received.contains(id), let preview = record.preview else { return nil }
      return Source(snapshot: preview, metadata: record.recipient.metadata, asOf: nil)
    }
  }

  init(_ context: ActivityViewContext<PushActivity>, now: Date = Date()) {
    let sources = Self.sources(context, now: now)
    var rows: [Item] = []
    var waiting = 0, working = 0, stale = 0, completed = 0, failed = 0
    let resultCutoff = Int(now.timeIntervalSince1970) - 15 * 60
    for source in sources {
      let snapshot = source.snapshot
      waiting += snapshot.waiting
      working += snapshot.working
      if source.asOf != nil { stale += snapshot.working }
      let staleAt = source.asOf == nil ? nil : snapshot.at
      var expiredCompleted = 0, expiredFailed = 0
      for row in snapshot.rows {
        let at = (snapshot.at ?? 0) - (row.age ?? 0)
        if staleAt != nil, at <= resultCutoff {
          if row.status == "completed" {
            expiredCompleted += 1
            continue
          }
          if row.status == "failed" {
            expiredFailed += 1
            continue
          }
        }
        rows.append(Item(row: row, metadata: source.metadata, at: at, asOf: source.asOf))
      }
      if (staleAt ?? .max) > resultCutoff {
        completed += max(0, (snapshot.completed ?? 0) - expiredCompleted)
        failed += max(0, snapshot.failed - expiredFailed)
      }
    }
    items = rows.sorted { $0.priority == $1.priority ? $0.at > $1.at : $0.priority < $1.priority }
    starting = !context.isStale && context.state.isStarting && rows.isEmpty
    more = context.state.more == true
    labels = sources.first?.metadata ?? (try? ActivityRecord.all(channel: context.attributes.channel).first?.record.recipient.metadata) ?? [:]
    ready = [
      Count(status: items.first { $0.style.waits }?.row.status ?? "approval", value: waiting),
      Count(status: "failed", value: failed),
      Count(status: "completed", value: completed),
    ].filter { $0.value > 0 }
    running = [
      Count(status: "working", value: working - stale),
      Count(status: "stale", value: stale),
    ].filter { $0.value > 0 }
    headlines = [
      Headline(name: "attention", value: waiting + failed),
      Headline(name: "ready", value: completed),
      Headline(name: "active", value: working),
    ].filter { $0.value > 0 }
  }

  private func badges(_ counts: ArraySlice<Count>) -> some View {
    HStack(spacing: 5) {
      ForEach(counts) { count in
        let style = StatusStyle(status: count.status)
        let number = String(count.value) + (more ? "+" : "")
        let label = style.waits ? "waiting" : "short_" + count.status
        HStack(spacing: 2) {
          style.glyph
          Text(number).monospacedDigit()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(labels[label] ?? labels[count.status] ?? "Supaterm")
        .accessibilityValue(number)
      }
    }
  }

  var compact: some View { indicators((ready.isEmpty ? running : ready).prefix(2)) }
  var expanded: some View { indicators((ready + running)[...]) }

  @ViewBuilder private func indicators(_ values: ArraySlice<Count>) -> some View {
    if values.isEmpty {
      Image(systemName: starting ? "cloud" : "icloud.slash").foregroundStyle(Color.secondary).accessibilityLabel(status)
    } else {
      ViewThatFits(in: .horizontal) {
        badges(values).fixedSize()
        if values.count > 2 { badges(values.prefix(2)).fixedSize() }
        badges(values.prefix(1)).minimumScaleFactor(0.7)
      }
      .font(.system(size: 12, weight: .semibold))
      .lineLimit(1).privacySensitive()
    }
  }

  var status: String {
    if starting { return labels["starting"] ?? "Connecting" }
    return items.first?.label ?? labels["stale"] ?? "Agent status out of date"
  }

  private func text(_ headline: Headline) -> String {
    if !more, let exact = labels[headline.name + String(headline.value)] { return exact }
    let value = String(headline.value) + (more ? "+" : "")
    let fallbacks = ["attention": "waiting", "ready": "short_completed", "active": "working"]
    let label = fallbacks[headline.name].flatMap { labels[$0] } ?? ""
    return "\(value) \(label)"
  }

  var title: String { headlines.first.map(text) ?? status }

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
      Text(item.row.thread).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.primary)
      Spacer(minLength: 12)
      Text(item.row.project).font(.system(size: 12)).foregroundStyle(Color.secondary)
      if item.style.waits, let asOf = item.asOf {
        (Text((labels["as_of"] ?? "As of") + " ") + Text(asOf, style: .time))
          .font(.system(size: 12)).monospacedDigit().foregroundStyle(Color.secondary)
      }
      item.style.glyph.font(.system(size: 13, weight: .medium)).frame(width: 16)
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

  var brand: some View {
    HStack(spacing: 8) {
      mark
      // The mark already reads as "Supaterm" in VoiceOver.
      Text("Supaterm").font(.system(size: 13, weight: .semibold)).accessibilityHidden(true)
    }.fixedSize()
  }

  private func headline(_ limit: Int) -> some View {
    HStack(spacing: 8) {
      ForEach(headlines.prefix(limit), id: \.name) { headline in
        Text(text(headline)).foregroundStyle(headline == headlines.first ? Color.primary : Color.secondary)
      }
    }.font(.system(size: 13, weight: .medium)).monospacedDigit().lineLimit(1)
  }

  var counts: some View {
    ViewThatFits(in: .horizontal) {
      if headlines.count > 1 { headline(2) }
      if !headlines.isEmpty {
        headline(1)
        expanded
      }
    }.privacySensitive()
  }

  func content(_ limit: Int) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      if headlines.isEmpty {
        Text(status).font(.system(size: 13)).foregroundStyle(Color.secondary)
      }
      rows(limit)
    }
  }
}

private struct ActivityBanner: View {
  @Environment(\.activityFamily) private var family
  @Environment(\.isLuminanceReduced) private var dimmed
  let summary: Summary

  var body: some View {
    let small = family == .small
    VStack(alignment: .leading, spacing: small ? 6 : 10) {
      if small {
        let title = Text(summary.title)
          .font(.caption.bold()).lineLimit(1).minimumScaleFactor(0.7).privacySensitive()
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 0) {
            summary.brand
            Spacer(minLength: 12)
            title
          }
          HStack {
            summary.mark
            title
          }
        }
        summary.rows(1)
      } else {
        HStack(spacing: 0) {
          summary.brand
          Spacer(minLength: 12)
          summary.counts.layoutPriority(1)
        }
        summary.content(5)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
      .padding(small ? 10 : 14)
      // Live Activities have no Transaction; keying only while dimmed keeps the system animation when bright.
      .animation(nil, value: dimmed ? summary : nil)
      .widgetURL(summary.items.first?.url)
  }
}

private struct ActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: PushActivity.self) { context in
      let banner = ActivityBanner(summary: Summary(context))
      if #available(iOS 26, *) {
        banner.activityBackgroundTint(.clear)
      } else {
        banner
      }
    } dynamicIsland: { context in
      let summary = Summary(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          summary.brand.padding(.horizontal, 8).padding(.vertical, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          summary.counts.padding(.horizontal, 8).padding(.vertical, 4)
        }
        DynamicIslandExpandedRegion(.bottom) {
          summary.content(3).padding(.horizontal, 8).frame(maxWidth: .infinity, alignment: .leading)
        }
      } compactLeading: {
        summary.mark
      } compactTrailing: {
        summary.compact
      } minimal: {
        summary.compact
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
