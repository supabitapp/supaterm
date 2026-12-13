import ActivityKit
import SwiftUI
import WidgetKit

private struct Summary {
  let push: PushEnvelope?

  init(_ context: ActivityViewContext<PushActivity>) {
    push = context.isStale ? nil : PushEnvelope(
      ["eventId": context.state.eventId, "ciphertext": context.state.ciphertext],
      purpose: .activity(context.attributes.channel)
    )
  }

  var waiting: Int { push?.alert.waiting ?? 0 }
  var working: Int { push?.alert.working ?? 0 }
  var icon: String { waiting > 0 ? "person.badge.clock" : "terminal" }
  var count: String { push == nil ? "–" : "\(working + waiting)" }
  var url: URL? {
    guard let push, let scheme = push.metadata["scheme"], let environment = push.metadata["environmentId"],
          let thread = push.alert.threadId else { return nil }
    return URL(string: "\(scheme)://threads")?.appending(path: environment).appending(path: thread)
  }

  @ViewBuilder var details: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(push?.alert.thread ?? "Supaterm").font(.headline).lineLimit(1)
      if let push {
        Text([push.alert.project, push.alert.model].compactMap { $0 }.joined(separator: " · "))
          .foregroundStyle(.secondary).font(.caption).lineLimit(1)
        HStack(spacing: 14) {
          Label("\(working)", systemImage: "terminal")
          Label("\(waiting)", systemImage: "person.badge.clock")
        }.font(.subheadline.monospacedDigit())
      } else {
        Image(systemName: "clock.badge.questionmark").foregroundStyle(.secondary)
      }
    }.privacySensitive()
  }
}

@main
struct ActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: PushActivity.self) { context in
      let summary = Summary(context)
      HStack(spacing: 14) {
        Image(systemName: summary.icon).font(.title)
        summary.details
        Spacer(minLength: 0)
      }.padding().widgetURL(summary.url)
    } dynamicIsland: { context in
      let summary = Summary(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Label("Supaterm", systemImage: summary.icon) }
        DynamicIslandExpandedRegion(.trailing) { Text(summary.count).monospacedDigit() }
        DynamicIslandExpandedRegion(.bottom) { summary.details.frame(maxWidth: .infinity, alignment: .leading) }
      } compactLeading: {
        Image(systemName: summary.icon)
      } compactTrailing: {
        Text(summary.count).monospacedDigit()
      } minimal: {
        Image(systemName: summary.icon)
      }.widgetURL(summary.url)
    }
  }
}
