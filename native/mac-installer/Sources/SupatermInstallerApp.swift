import AppKit
import SwiftUI

@main
struct SupatermInstallerApp: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
  @StateObject private var installer = Installer()

  var body: some Scene {
    Window("Supaterm Installer", id: "installer") {
      InstallerView(installer: installer)
    }
    .windowResizability(.contentSize)
    .windowStyle(.hiddenTitleBar)
  }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { true }
}

@MainActor
final class Installer: ObservableObject {
  enum Phase: Equatable {
    case preparing
    case downloading(DownloadProgress)
    case verifying
    case waitingForQuit
    case installing(URL)
    case opening
    case installed(URL)
    case failed(String)
  }

  struct DownloadProgress: Equatable {
    let received: Int64
    let total: Int64
    let bytesPerSecond: Double?
  }

  @Published private(set) var phase = Phase.preparing
  @Published private(set) var version: String?
  private var task: Task<Void, Never>?
  private var quitRequested = false
  private var transferRate = TransferRate()
  private var activeDownload: UUID?

  func start() {
    task?.cancel()
    task = Task { await run() }
  }

  func quitRunningCopies() {
    quitRequested = true
  }

  func finish() {
    InstallerDiskImage.ejectAfterExit()
    NSApp.terminate(nil)
  }

  private func run() async {
    let workDirectory = FileManager.default.temporaryDirectory
      .appending(path: "supaterm-installer-\(UUID().uuidString)", directoryHint: .isDirectory)
    defer { try? FileManager.default.removeItem(at: workDirectory) }
    do {
      phase = .preparing
      version = nil
      let destination = try InstallSteps.destination()
      try FileManager.default.createDirectory(at: workDirectory, withIntermediateDirectories: true)
      let artifact = try await ReleaseFeed.latestArtifact()
      version = artifact.version

      let download = UUID()
      activeDownload = download
      transferRate = TransferRate()
      phase = .downloading(
        DownloadProgress(received: 0, total: artifact.size, bytesPerSecond: nil)
      )
      let archive = try await InstallSteps.download(artifact, into: workDirectory) { received in
        Task { @MainActor [weak self] in self?.reportDownload(download, of: artifact, received: received) }
      }

      phase = .verifying
      try await background { try InstallSteps.verifyChecksum(of: archive, matches: artifact) }
      let extracted = try await InstallSteps.extractApp(from: archive, into: workDirectory.appending(path: "app"))
      try await background { try InstallSteps.verifySignature(of: extracted) }
      try await waitUntilClosed(destination)

      phase = .installing(destination)
      try await background { try InstallSteps.install(extracted, at: destination) }

      guard InstallSteps.opensAfterInstall else {
        phase = .installed(destination)
        return
      }
      phase = .opening
      do {
        _ = try await NSWorkspace.shared.openApplication(at: destination, configuration: .init())
      } catch {
        phase = .installed(destination)
        return
      }
      finish()
    } catch is CancellationError {
    } catch {
      phase = .failed(error.localizedDescription)
    }
  }

  // Progress arrives on unawaited tasks, so a late report from a finished or
  // abandoned download must not overwrite the phase that followed it.
  private func reportDownload(_ download: UUID, of artifact: ReleaseArtifact, received: Int64) {
    guard download == activeDownload, case .downloading = phase else { return }
    transferRate.record(received)
    phase = .downloading(
      DownloadProgress(
        received: received,
        total: artifact.size,
        bytesPerSecond: transferRate.bytesPerSecond
      )
    )
  }

  private func waitUntilClosed(_ destination: URL) async throws {
    let running = InstallSteps.runningCopies(of: destination)
    guard !running.isEmpty else { return }
    phase = .waitingForQuit
    quitRequested = false
    while running.contains(where: { !$0.isTerminated }) {
      if quitRequested {
        quitRequested = false
        running.forEach { $0.terminate() }
      }
      try await Task.sleep(for: .milliseconds(250))
    }
  }

  private func background(_ work: @escaping @Sendable () throws -> Void) async throws {
    try await Task.detached(priority: .userInitiated, operation: work).value
  }
}

// Smoothed so the speed and time remaining read steadily while samples arrive
// every megabyte.
struct TransferRate {
  private var lastSample: (time: ContinuousClock.Instant, bytes: Int64)?
  private(set) var bytesPerSecond: Double?

  mutating func record(_ bytes: Int64, at time: ContinuousClock.Instant = .now) {
    defer { lastSample = (time, bytes) }
    guard let lastSample, bytes > lastSample.bytes else { return }
    let seconds = (time - lastSample.time) / .seconds(1)
    guard seconds > 0 else { return }
    let sample = Double(bytes - lastSample.bytes) / seconds
    bytesPerSecond = bytesPerSecond.map { $0 * 0.8 + sample * 0.2 } ?? sample
  }
}

struct InstallerView: View {
  @ObservedObject var installer: Installer

  var body: some View {
    VStack(spacing: 0) {
      StrikingIcon(striking: striking, side: 80)
      Text(title)
        .font(.system(size: 15, weight: .semibold))
        .multilineTextAlignment(.center)
        .padding(.top, 8)
      content
        .padding(.top, 16)
    }
    .padding(.horizontal, 32)
    .padding(.top, 28)
    .padding(.bottom, 24)
    .frame(width: 380)
    .onAppear { installer.start() }
  }

  private var striking: Bool {
    switch installer.phase {
    case .preparing, .downloading, .verifying, .installing, .opening: true
    case .waitingForQuit, .installed, .failed: false
    }
  }

  private var title: String {
    let name = ["Supaterm", installer.version].compactMap(\.self).joined(separator: " ")
    return switch installer.phase {
    case .waitingForQuit: "Quit Supaterm to continue"
    case .installed: "\(name) is installed"
    case .failed: "Supaterm wasn't installed"
    case .preparing, .downloading, .verifying, .installing, .opening: "Installing \(name)"
    }
  }

  @ViewBuilder
  private var content: some View {
    switch installer.phase {
    case .preparing:
      progress(0, "Finding the latest version")
    case let .downloading(download):
      progress(
        Double(download.received) / Double(download.total),
        "\(bytes(download.received)) of \(bytes(download.total))",
        pace(download)
      )
    case .verifying:
      progress(1, "Checking the download")
    case let .installing(destination):
      progress(1, "Installing to \(destination.deletingLastPathComponent().path)")
    case .opening:
      progress(1, "Opening Supaterm")
    case .waitingForQuit:
      outcome("The running copy has to close first.") {
        action("Cancel") { NSApp.terminate(nil) }
          .keyboardShortcut(.cancelAction)
        action("Quit Supaterm") { installer.quitRunningCopies() }
          .keyboardShortcut(.defaultAction)
      }
    case let .installed(destination):
      outcome("Open it from \(destination.deletingLastPathComponent().path).") {
        action("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([destination]) }
        action("Done") { installer.finish() }
          .keyboardShortcut(.defaultAction)
      }
    case let .failed(message):
      outcome(message) {
        action("Download Manually") {
          NSWorkspace.shared.open(ReleaseFeed.releasesURL.appending(path: "latest"))
        }
        action("Try Again") { installer.start() }
          .keyboardShortcut(.defaultAction)
      }
    }
  }

  private func progress(_ fraction: Double, _ status: String, _ pace: String = "") -> some View {
    VStack(spacing: 8) {
      DownloadBar(fraction: fraction)
      HStack(alignment: .firstTextBaseline) {
        Text(status)
          .lineLimit(1)
          .truncationMode(.middle)
        Spacer(minLength: 12)
        Text(pace)
      }
      .font(.system(size: 12))
      .foregroundStyle(.secondary)
      .monospacedDigit()
    }
  }

  private func outcome(_ text: String, @ViewBuilder actions: () -> some View) -> some View {
    VStack(spacing: 20) {
      Text(text)
        .font(.system(size: 13))
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 8) { actions() }
        .controlSize(.large)
    }
  }

  private func action(_ title: String, _ perform: @escaping () -> Void) -> some View {
    Button(action: perform) {
      Text(title).frame(maxWidth: .infinity)
    }
  }

  private func pace(_ download: Installer.DownloadProgress) -> String {
    guard let rate = download.bytesPerSecond, rate > 0 else { return "" }
    let remaining = Self.timeRemaining.string(from: Double(download.total - download.received) / rate)
    return ["\(bytes(Int64(rate)))/s", remaining.map { "\($0) left" }]
      .compactMap(\.self)
      .joined(separator: " · ")
  }

  private func bytes(_ count: Int64) -> String {
    ByteCountFormatter.string(fromByteCount: count, countStyle: .file)
  }

  private static let timeRemaining: DateComponentsFormatter = {
    let formatter = DateComponentsFormatter()
    formatter.allowedUnits = [.hour, .minute, .second]
    formatter.unitsStyle = .abbreviated
    formatter.maximumUnitCount = 2
    return formatter
  }()
}

// NSProgressIndicator eases each new value in over about half a second, so at
// fast download speeds it trails the byte count by a quarter of its width.
struct DownloadBar: View {
  let fraction: Double
  @Environment(\.controlActiveState) private var activeState

  var body: some View {
    GeometryReader { geometry in
      Capsule()
        .fill(Color.primary.opacity(0.1))
        .overlay(alignment: .leading) {
          Capsule()
            .fill(activeState == .inactive ? Color(nsColor: .tertiaryLabelColor) : Color.primary)
            .frame(width: geometry.size.width * fraction)
        }
    }
    .frame(height: 4)
    .accessibilityRepresentation { ProgressView(value: fraction) }
  }
}
