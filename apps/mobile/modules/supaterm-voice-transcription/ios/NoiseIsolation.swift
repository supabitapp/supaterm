import AVFoundation
import AudioToolbox

enum NoiseIsolation {
  private static let noisySpreadDecibels: Float = 28
  private static let wetDryMixPercent: AudioUnitParameterValue = 50

  static func isolatedCopy(of url: URL) -> URL? {
    guard let source = try? AVAudioFile(forReading: url),
      let buffer = AVAudioPCMBuffer(
        pcmFormat: source.processingFormat, frameCapacity: AVAudioFrameCount(source.length)),
      (try? source.read(into: buffer)) != nil,
      isNoisy(buffer)
    else { return nil }
    let target = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString).appendingPathExtension("caf")
    do {
      try isolate(buffer, to: target)
      return target
    } catch {
      try? FileManager.default.removeItem(at: target)
      return nil
    }
  }

  private static func isNoisy(_ buffer: AVAudioPCMBuffer) -> Bool {
    guard let channel = buffer.floatChannelData?[0] else { return false }
    let samples = UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength))
    let window = Int(buffer.format.sampleRate / 50)
    let windows = samples.count / window
    guard windows >= 25 else { return false }
    let levels = (0..<windows).map { index in
      let energy = samples[(index * window)..<((index + 1) * window)].reduce(0) { $0 + $1 * $1 }
      return (energy / Float(window)).squareRoot() + 1e-9
    }.sorted()
    let floor = levels[windows / 10]
    let speech = levels[windows * 95 / 100]
    return 20 * log10(speech / floor) < noisySpreadDecibels
  }

  private static func isolate(_ buffer: AVAudioPCMBuffer, to target: URL) throws {
    let format = buffer.format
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
    player.scheduleBuffer(buffer)
    player.play()
    var settings = format.settings
    settings[AVLinearPCMIsNonInterleaved] = false
    let output = try AVAudioFile(forWriting: target, settings: settings)
    guard
      let chunk = AVAudioPCMBuffer(
        pcmFormat: engine.manualRenderingFormat, frameCapacity: engine.manualRenderingMaximumFrameCount)
    else { throw CocoaError(.fileWriteUnknown) }
    let latency = AVAudioFramePosition((isolation.auAudioUnit.latency + 0.1) * format.sampleRate)
    let end = AVAudioFramePosition(buffer.frameLength) + latency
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
