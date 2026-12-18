import AVFoundation
import AudioToolbox

enum NoiseIsolation {
  private static let noisySpreadDecibels: Float = 28
  private static let wetDryMixPercent: AudioUnitParameterValue = 50
  private static let minimumSeconds: Double = 0.5
  private static let windowsPerSecond: Double = 50
  // AUSoundIsolation reports zero latency yet delays its output by about 56 ms,
  // and drops that delayed tail unless real input frames follow the recording.
  private static let renderPaddingSeconds: Double = 0.25

  static func isolatedCopy(of url: URL) -> URL? {
    guard let source = try? AVAudioFile(forReading: url), (try? isNoisy(source)) == true else {
      return nil
    }
    let target = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString).appendingPathExtension("caf")
    do {
      try isolate(source, to: target)
      return target
    } catch {
      try? FileManager.default.removeItem(at: target)
      return nil
    }
  }

  private static func isNoisy(_ source: AVAudioFile) throws -> Bool {
    let format = source.processingFormat
    let window = Int(format.sampleRate / windowsPerSecond)
    guard Double(source.length) >= minimumSeconds * format.sampleRate,
      let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(window * 64)),
      let channels = buffer.floatChannelData
    else { return false }
    var energies: [Float] = []
    while source.framePosition < source.length {
      try source.read(into: buffer)
      for start in stride(from: 0, through: Int(buffer.frameLength) - window, by: window) {
        energies.append(
          (0..<Int(format.channelCount)).reduce(0) { total, channel in
            UnsafeBufferPointer(start: channels[channel] + start, count: window)
              .reduce(total) { $0 + $1 * $1 }
          })
      }
    }
    energies.sort()
    let floor = energies[energies.count / 10]
    let speech = energies[energies.count * 95 / 100]
    return speech < floor * pow(10, noisySpreadDecibels / 10)
  }

  private static func isolate(_ source: AVAudioFile, to target: URL) throws {
    let format = source.processingFormat
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    let isolation = AVAudioUnitEffect(
      audioComponentDescription: AudioComponentDescription(
        componentType: kAudioUnitType_Effect,
        componentSubType: kAudioUnitSubType_AUSoundIsolation,
        componentManufacturer: kAudioUnitManufacturer_Apple,
        componentFlags: 0,
        componentFlagsMask: 0))
    engine.attach(player)
    engine.attach(isolation)
    engine.connect(player, to: isolation, format: format)
    engine.connect(isolation, to: engine.mainMixerNode, format: format)
    guard
      AudioUnitSetParameter(
        isolation.audioUnit, kAUSoundIsolationParam_WetDryMixPercent, kAudioUnitScope_Global, 0,
        wetDryMixPercent, 0) == noErr
    else { throw CocoaError(.featureUnsupported) }
    try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 4096)
    try engine.start()
    defer { engine.stop() }
    let padding = AVAudioFrameCount(renderPaddingSeconds * format.sampleRate)
    guard let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: padding),
      let silenceChannels = silence.floatChannelData
    else { throw CocoaError(.fileWriteUnknown) }
    silence.frameLength = padding
    for channel in 0..<Int(format.channelCount) {
      silenceChannels[channel].update(repeating: 0, count: Int(padding))
    }
    source.framePosition = 0
    player.scheduleFile(source, at: nil)
    player.scheduleBuffer(silence)
    player.play()
    var settings = format.settings
    settings[AVLinearPCMIsNonInterleaved] = false
    let output = try AVAudioFile(forWriting: target, settings: settings)
    guard
      let chunk = AVAudioPCMBuffer(
        pcmFormat: engine.manualRenderingFormat, frameCapacity: engine.manualRenderingMaximumFrameCount)
    else { throw CocoaError(.fileWriteUnknown) }
    let end = source.length + AVAudioFramePosition(padding)
    while engine.manualRenderingSampleTime < end {
      let frames = AVAudioFrameCount(
        min(end - engine.manualRenderingSampleTime, AVAudioFramePosition(chunk.frameCapacity)))
      guard try engine.renderOffline(frames, to: chunk) == .success else {
        throw CocoaError(.fileWriteUnknown)
      }
      try output.write(from: chunk)
    }
  }
}
