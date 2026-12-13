import ActivityKit
import SwiftUI
import WidgetKit

private struct Item: Identifiable {
  let row: PushRow
  let metadata: [String: String]
  var priority: Int {
    switch row.status {
    case "approval", "user_input", "waiting": return 0
    case "failed": return 1
    case "working": return 2
    default: return 3
    }
  }
  var id: String { (metadata["environmentId"] ?? "") + "/" + row.threadId }
  var label: String { metadata["short_" + row.status] ?? metadata[row.status] ?? "Supaterm" }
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
}

private struct Summary {
  let items: [Item]
  let active: Int
  let waiting: Int
  let starting: Bool
  let more: Bool
  let labels: [String: String]

  init(_ pushes: [PushEnvelope], starting: Bool = false, more: Bool = false, labels: [String: String] = [:]) {
    items = pushes.flatMap { push in
      (push.alert.rows ?? []).map { Item(row: $0, metadata: push.metadata) }
    }.sorted { $0.priority < $1.priority }
    waiting = pushes.reduce(0) { $0 + ($1.alert.waiting ?? 0) }
    active = waiting + pushes.reduce(0) { $0 + ($1.alert.working ?? 0) }
    self.starting = starting
    self.more = more
    self.labels = pushes.first?.metadata ?? labels
  }

  init(_ context: ActivityViewContext<PushActivity>) {
    let channel = context.attributes.channel
    let updates = context.state.updates ?? []
    let pushes = context.isStale ? [] : updates.compactMap { WidgetSnapshot(channel: channel, state: $0).push }
    let labels = pushes.isEmpty ? try? ActivityRecord.all().first { $0.record.snapshot.channel == channel }?.record.recipient.metadata : nil
    self.init(pushes, starting: !context.isStale && updates.isEmpty, more: context.state.more == true, labels: labels ?? [:])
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
    return labels[name + "Many"]?.replacingOccurrences(of: "%@", with: value) ?? value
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

  func rows(_ limit: Int, links: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(items.prefix(limit)) { item in
        let row = HStack(spacing: 7) {
          Text(item.row.thread).font(.system(size: 13, weight: .semibold))
          Text(item.row.project).font(.system(size: 11)).foregroundStyle(.secondary)
          Spacer(minLength: 8)
          Text(item.label).foregroundStyle(item.tint).font(.system(size: 11, weight: .semibold))
            .minimumScaleFactor(0.8).layoutPriority(1)
        }.font(.caption).lineLimit(1).accessibilityElement(children: .combine)
        if links, let url = item.url { Link(destination: url) { row } }
        else { row }
      }
    }.privacySensitive()
  }

  var header: some View {
    HStack(spacing: 6) {
      Spacer(minLength: 0)
      Text(title).foregroundStyle(active == 0 ? tint : .primary)
      if waiting > 0 {
        Text("·").foregroundStyle(.secondary)
        Text(countLabel("attention", waiting)).foregroundStyle(tint)
      }
      Spacer(minLength: 0)
    }.font(.system(size: 13, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.75)
      .padding(.horizontal, 18).overlay(alignment: .leading) { mark }.privacySensitive()
  }
}

private struct ActivityBanner: View {
  @Environment(\.activityFamily) private var family
  let summary: Summary

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if family == .small {
        HStack {
          summary.mark
          Text(summary.waiting > 0 ? summary.countLabel("attention", summary.waiting) : summary.title)
            .font(.caption.bold()).foregroundStyle(summary.tint).lineLimit(1).minimumScaleFactor(0.7)
        }.privacySensitive()
        summary.rows(1)
      } else {
        summary.header
        summary.rows(5)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
      .padding(family == .small ? 10 : 14)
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
        if summary.items.first?.row.status == "working" {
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

private struct SnapshotEntry: TimelineEntry {
  let date: Date
  let snapshots: [WidgetSnapshot]
}

private struct ActivityTimeline: TimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: Date(), snapshots: []) }

  func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
    completion(SnapshotEntry(date: Date(), snapshots: context.isPreview ? [] : (try? WidgetSnapshot.latest()) ?? []))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
    let now = Date()
    guard let latest = try? WidgetSnapshot.latest() else {
      completion(Timeline(entries: [SnapshotEntry(date: now, snapshots: [])],
                          policy: .after(now.addingTimeInterval(300))))
      return
    }
    let snapshots = latest.compactMap { snapshot in
      snapshot.push.map { (snapshot, Date(timeIntervalSince1970: Double($0.alert.expiresAt))) }
    }
    let dates = [now] + Set(snapshots.map { $0.1 }.filter { $0 > now }).sorted()
    let entries = dates.map { date in
      SnapshotEntry(date: date, snapshots: snapshots.filter { $0.1 > date }.map { $0.0 })
    }
    completion(Timeline(entries: entries, policy: .never))
  }
}

private struct HomeActivityView: View {
  @Environment(\.widgetFamily) private var family
  let entry: SnapshotEntry

  var body: some View {
    let summary = Summary(entry.snapshots.compactMap { $0.push })
    let small = family == .systemSmall || family == .accessoryRectangular
    VStack(alignment: .leading, spacing: 8) {
      if summary.items.isEmpty {
        Label("Supaterm", systemImage: "terminal")
      } else if family != .accessoryRectangular {
        summary.header
      }
      if small, let first = summary.items.first {
        Text(first.row.thread).font(.subheadline.weight(.semibold)).lineLimit(2).privacySensitive()
        Text(first.label).font(.caption).foregroundStyle(first.tint).lineLimit(1).privacySensitive()
      } else if !summary.items.isEmpty {
        summary.rows(family == .systemLarge ? 5 : 3, links: true)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
      .widgetURL(summary.items.first?.url).containerBackground(.background, for: .widget)
  }
}

private struct HomeActivityWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: WidgetSnapshot.kind, provider: ActivityTimeline()) { entry in
      HomeActivityView(entry: entry)
    }
    .configurationDisplayName("Agent activity")
    .description("Follow working threads and see which need you.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular])
  }
}

@main
struct PushWidgets: WidgetBundle {
  var body: some Widget {
    HomeActivityWidget()
    ActivityWidget()
  }
}
