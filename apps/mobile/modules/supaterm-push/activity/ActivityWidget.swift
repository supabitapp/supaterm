import ActivityKit
import SwiftUI
import WidgetKit

private struct Item: Identifiable {
  let row: PushRow
  let metadata: [String: String]
  let model: String?
  var priority: Int {
    switch row.status {
    case "approval", "user_input", "waiting": return 0
    case "working": return 1
    default: return 2
    }
  }
  var id: String { (metadata["environmentId"] ?? "") + "/" + row.threadId }
  var label: String { metadata[row.status] ?? "Supaterm" }
  var url: URL? {
    guard let scheme = metadata["scheme"], let environment = metadata["environmentId"] else { return nil }
    return URL(string: "\(scheme)://threads")?.appending(path: environment).appending(path: row.threadId)
  }
  var icon: String {
    switch row.status {
    case "approval": return "person.badge.clock"
    case "user_input": return "questionmark.bubble"
    case "completed": return "checkmark.circle.fill"
    case "failed": return "exclamationmark.triangle.fill"
    default: return "terminal"
    }
  }
  var tint: Color {
    switch row.status {
    case "approval": return .orange
    case "user_input": return .indigo
    case "completed": return .green
    case "failed": return .red
    default: return .primary
    }
  }
}

private struct Summary {
  let items: [Item]
  let working: Int
  let waiting: Int
  let starting: Bool

  init(_ pushes: [PushEnvelope], starting: Bool = false) {
    items = pushes.flatMap { push -> [Item] in
      let alert = push.alert
      guard let id = alert.threadId, let title = alert.thread else { return [] }
      let status = alert.status ?? ((alert.waiting ?? 0) > 0 ? "waiting" : "working")
      let first = PushRow(threadId: id, thread: title, project: alert.project ?? "", status: status)
      return ([first] + (alert.others ?? [])).map { Item(row: $0, metadata: push.metadata, model: alert.model) }
    }.sorted { $0.priority < $1.priority }
    working = pushes.reduce(0) { $0 + ($1.alert.working ?? 0) }
    waiting = pushes.reduce(0) { $0 + ($1.alert.waiting ?? 0) }
    self.starting = starting
  }

  init(_ context: ActivityViewContext<PushActivity>) {
    let state = context.state
    let snapshot = WidgetSnapshot(channel: context.attributes.channel, state: state)
    self.init(context.isStale ? [] : [snapshot.push].compactMap { $0 },
              starting: !context.isStale && state.ciphertext.isEmpty)
  }

  var icon: String { items.first?.icon ?? (starting ? "ellipsis" : "clock.badge.questionmark") }
  var tint: Color { items.first?.tint ?? .secondary }
  var count: String {
    if waiting > 0 { return "\(waiting)" }
    if working > 0 { return "\(working)" }
    return items.isEmpty ? "–" : ""
  }

  @ViewBuilder var counters: some View {
    HStack(spacing: 12) {
      if working > 0 { Label("\(working)", systemImage: "terminal") }
      if waiting > 0 { Label("\(waiting)", systemImage: "person.badge.clock").foregroundStyle(.orange) }
    }.font(.caption.monospacedDigit().weight(.semibold)).privacySensitive()
  }

  func rows(_ limit: Int, links: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(items.prefix(limit)) { item in
        let row = HStack(spacing: 6) {
          Image(systemName: item.icon).foregroundStyle(item.tint).frame(width: 16)
          Text(item.row.thread).fontWeight(.medium).lineLimit(1)
          Spacer(minLength: 0)
          Text(item.label).foregroundStyle(item.tint).font(.caption2.weight(.semibold))
            .lineLimit(1).minimumScaleFactor(0.75).layoutPriority(1)
        }.font(.caption)
        if links, let url = item.url { Link(destination: url) { row } }
        else { row }
      }
      if let first = items.first {
        Text([first.row.project, first.model].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
          .foregroundStyle(.secondary).font(.caption2).lineLimit(1)
      }
    }.privacySensitive()
  }

  var header: some View {
    HStack {
      Label("Supaterm", systemImage: icon).font(.subheadline.weight(.semibold))
      Spacer()
      counters
    }
  }
}

private struct ActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: PushActivity.self) { context in
      let summary = Summary(context)
      VStack(alignment: .leading, spacing: 6) {
        summary.header
        ViewThatFits(in: .vertical) {
          summary.rows(5)
          summary.rows(3)
          summary.rows(1)
        }
      }.padding(.horizontal).padding(.vertical, 10).widgetURL(summary.items.first?.url)
    } dynamicIsland: { context in
      let summary = Summary(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Label("Supaterm", systemImage: summary.icon) }
        DynamicIslandExpandedRegion(.trailing) { summary.counters }
        DynamicIslandExpandedRegion(.bottom) {
          summary.rows(3).frame(maxWidth: .infinity, alignment: .leading)
        }
      } compactLeading: {
        Image(systemName: summary.icon).foregroundStyle(summary.tint)
      } compactTrailing: {
        Text(summary.count).monospacedDigit().privacySensitive()
      } minimal: {
        Image(systemName: summary.icon).foregroundStyle(summary.tint)
      }.widgetURL(summary.items.first?.url)
    }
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
      if family != .accessoryRectangular || summary.items.isEmpty { summary.header }
      if summary.items.isEmpty && family != .accessoryRectangular {
        Image(systemName: "checkmark.circle").font(.title2).foregroundStyle(.secondary)
      } else if small, let first = summary.items.first {
        Text(first.row.thread).font(.subheadline.weight(.semibold)).lineLimit(2).privacySensitive()
        Text(first.label).font(.caption).foregroundStyle(first.tint).lineLimit(1).privacySensitive()
      } else {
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
