// Maytide Parakeet bridge: NVIDIA's Parakeet (moondream's post-trained
// Ultra, in FluidAudio's Core ML port) reads a finished dictation phrase
// once more, with the names the user is likely to say as its vocabulary.
//
// ONE source for two native hosts, beside SpeechBridge.swift — the macOS
// helper (SPM executable) and the iOS Expo module `maytide-speech` —
// each of which symlinks this file into its target. The host says where
// the model's files live (`configure`), downloads them when the user
// agreed (`download`), and switches the reading on (`use`): from then on
// SpeechBridge's `readAll` asks `readPhrase` beside Apple's passes, and
// its text, when it comes in time, is the phrase the Assistant reads.
// The phrase's audio is read from memory; nothing is written to disk.
//
// The models: `FluidInference/parakeet-ultra-coreml` (about 613 MB) and,
// for the vocabulary, `FluidInference/parakeet-ctc-110m-coreml` (about
// 99 MB), both CC BY 4.0, fetched from Hugging Face at the commits pinned
// below so a moved branch cannot change what the app runs.
//
// A second recogniser reads in Parakeet's place where it is the one chosen
// (`choose`; Settings › Dictation on both apps, and the one offered unless
// only Parakeet knows the language): Cohere Transcribe 2.0 Nano,
// `FluidInference/cohere-transcribe-2.0-nano-coreml` (about 510 MB,
// Apache 2.0), with the same vocabulary model. Each keeps its own files in
// the folder, so going back to the other is no new download.
import AVFoundation
import FluidAudio
import Foundation
import Network

enum ParakeetBridgeError: Error, CustomStringConvertible {
  case needsWifi
  case notConfigured
  case notHere
  case unknownVersion(String)

  var description: String {
    switch self {
    case .needsWifi: return "Parakeet downloads on Wi-Fi only."
    case .notConfigured: return "Parakeet has no folder yet."
    case .notHere: return "Parakeet is not on this device."
    case .unknownVersion(let name): return "Unknown Parakeet version: \(name)."
    }
  }
}

/// The recogniser that reads a finished phrase whole.
enum PhraseRecogniser: String, Sendable {
  /// Cohere Transcribe 2.0 Nano: 64 of the bench's 104 recorded phrases
  /// pass against Parakeet's 57 (its README, "Another recogniser"), 14
  /// languages.
  case cohere
  /// Parakeet Ultra: the one from the start, 25 languages.
  case parakeet

  /// The languages each was trained on (the model cards): a phrase
  /// listened to in another is Apple's alone.
  fileprivate var languages: Set<String> {
    switch self {
    case .cohere: return Set(CohereAsrConfig.Language.allCases.map(\.rawValue))
    case .parakeet:
      return [
        "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "it", "lt", "lv",
        "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk",
      ]
    }
  }

  func reads(_ locale: Locale) -> Bool {
    locale.language.languageCode.map { languages.contains($0.identifier) } ?? false
  }
}

/// Whether the chosen recogniser's files are here in full, and the room
/// the folder takes.
struct ParakeetFiles: Sendable {
  let bytes: Int
  let here: Bool

  var json: [String: Any] { ["bytes": bytes, "here": here] }
}

/// A file as the Speech Spike page's model read it, timed.
struct ParakeetSpikeRead: Sendable {
  let audioSeconds: Double
  let ms: Double
  let reading: ParakeetReading
  let rescoreMs: Double

  var json: [String: Any] {
    var json = reading.json
    json["audioSeconds"] = audioSeconds
    json["ms"] = ms
    json["rescoreMs"] = rescoreMs
    return json
  }
}

/// A phrase as the recogniser read it: before and after the vocabulary's rescoring.
struct ParakeetReading: Sendable {
  let raw: String
  let replacements: [(from: String, to: String)]
  let text: String

  var json: [String: Any] {
    [
      "raw": raw,
      "replacements": replacements.map { ["from": $0.from, "to": $0.to] },
      "text": text,
    ]
  }
}

/// The one recogniser of the process (Parakeet, or Cohere in its place):
/// its files, the model loaded from them, the vocabulary, and whether
/// dictation reads with it.
actor ParakeetEngine {
  static let shared = ParakeetEngine()

  /// The Hugging Face commits the measurements ran (#378; Cohere's: the
  /// bench README's "Another recogniser").
  private static let pins = [
    "FluidInference/parakeet-ultra-coreml": "95eaa59a39d4394f047a4dc5cce480388a60d1b6",
    "FluidInference/parakeet-ctc-110m-coreml": "accdafd8cf8a2ff1cabe3c11e54416b405d409aa",
    "FluidInference/cohere-transcribe-2.0-nano-coreml": "e7abe35295a4d6e7cea3d8c81655f7223f10b31f",
  ]
  /// Ultra's share of the whole download, for one progress over both.
  private static let ultraShare = 613.0 / 712.0
  /// Cohere's share of its download with the vocabulary's model.
  private static let cohereShare = 510.0 / 609.0
  private static let cohereRepo = Repo.cohereTranscribe2NanoCoreml

  /// How alike a span must be spelt to a person's name before the name
  /// may replace it (each person's term carries it, so FluidAudio's pass
  /// from what its spotter heard, for ten names or fewer, honours it too).
  /// FluidAudio's own floor (0.52, 0.55 or 0.60 by list size) let a first
  /// name said alone take the next word into a full name ("Anna in" →
  /// Anna Lee); at 0.65 Nik's 104 recordings kept every right name and had
  /// none of those (#385). Places keep FluidAudio's floor: at 0.65 they
  /// lost more right readings ("CafeMick" → Kaffemik) than wrong ones.
  private static let personSimilarity: Float = 0.65

  /// How long a phrase's answer waits for Parakeet before it goes without it.
  static let readLimit: Duration = .seconds(4)

  private var folder: URL?
  private var recogniser = PhraseRecogniser.parakeet
  private var on = false
  private var terms: [String] = []
  /// The terms that are people's names (lowercased), which ask for `personSimilarity`.
  private var personNames: Set<String> = []
  private var loaded: (version: AsrModelVersion, asr: AsrManager, models: AsrModels)?
  /// Cohere's models, loaded in Parakeet's place while it is the recogniser.
  private var cohere: CoherePipeline.LoadedModels?
  private let pipeline = CoherePipeline()
  private var ctc: CtcModels?
  private var session: VocabularyBoostingSession?
  private var warming: Task<Void, Never>?
  /// The Speech Spike page's run owns the engine: dictation leaves it alone.
  private var spikeHolds = false
  /// The one load of the model under way: every phrase that needs it waits for it.
  private var loading: (version: AsrModelVersion, generation: Int, task: Task<Void, Error>)?
  /// The one load of Cohere's models under way.
  private var cohereLoading: (generation: Int, task: Task<Void, Error>)?
  /// The one build of the vocabulary's spotter under way.
  private var spotting: Task<Void, Error>?
  /// Moves on whenever the models are let go: a load that ends after that keeps nothing.
  private var generation = 0

  /// Where the files live: the iOS app's caches, the Mac app's profile.
  func configure(folder: URL) {
    if self.folder != folder {
      releaseModels()
      self.folder = folder
    }
    var revisions = ModelRegistry.revisionOverrides
    for (repo, revision) in Self.pins { revisions[repo] = revision }
    ModelRegistry.revisionOverrides = revisions
    // Loads never fetch: FluidAudio would otherwise delete a model that fails
    // to load and download it again, outside the person's Wi-Fi choice.
    // Only `download`, which the store gates, goes online.
    if downloads == 0 { ModelHub.offlineMode = true }
  }

  /// Which recogniser reads from now on: the other's models go, its files stay.
  func choose(_ next: PhraseRecogniser) {
    guard next != recogniser else { return }
    releaseModels()
    recogniser = next
  }

  /// Downloads under way (a cancelled one may still be winding down beside
  /// its replacement): FluidAudio goes online while there is one.
  private var downloads = 0

  private func online<T>(_ work: () async throws -> T) async rethrows -> T {
    downloads += 1
    ModelHub.offlineMode = false
    defer {
      downloads -= 1
      if downloads == 0 { ModelHub.offlineMode = true }
    }
    return try await work()
  }

  private func paths() throws -> (asr: URL, cohere: URL, ctc: URL) {
    guard let folder else { throw ParakeetBridgeError.notConfigured }
    return (
      folder.appendingPathComponent(
        AsrModels.defaultCacheDirectory(for: .ultra).lastPathComponent, isDirectory: true),
      // Where `ModelHub.download` puts the repository's files under `folder`.
      folder.appendingPathComponent(Self.cohereRepo.folderName, isDirectory: true),
      folder.appendingPathComponent(
        CtcModels.defaultCacheDirectory(for: .ctc110m).lastPathComponent, isDirectory: true)
    )
  }

  /// Written beside Cohere's files once a download ended with all of them:
  /// each file that arrived, by its path under the folder, with its size.
  private static let cohereComplete = "maytide-download-complete"

  /// The files of what Cohere loads that are in `directory` now, by path
  /// under it, with their sizes: a model is a folder of several.
  private static func cohereFiles(in directory: URL) -> [String: Int] {
    var sizes: [String: Int] = [:]
    for name in ModelNames.CohereTranscribe.requiredModelsNanoWithWordTimestamps {
      let root = directory.appendingPathComponent(name).path
      if let size = fileSize(atPath: root) {
        sizes[name] = size
        continue
      }
      let inside = FileManager.default.enumerator(atPath: root)?.compactMap { $0 as? String } ?? []
      for path in inside {
        if let size = fileSize(atPath: root + "/" + path) { sizes[name + "/" + path] = size }
      }
    }
    return sizes
  }

  /// A file's size; nil for a folder and for nothing.
  private static func fileSize(atPath path: String) -> Int? {
    guard let found = try? FileManager.default.attributesOfItem(atPath: path),
      found[.type] as? FileAttributeType == .typeRegular
    else { return nil }
    return (found[.size] as? NSNumber)?.intValue
  }

  /// Whether every file Cohere loads is in `directory`, whole: each file
  /// the finished download listed is there at its size, in every model. A
  /// download cut short leaves model folders that are there and not
  /// loadable, and iOS may clear files out of them when the iPhone is
  /// short of room (Core ML can crash on such a folder), so the folders'
  /// names are not enough. FluidAudio checks Parakeet's files inside
  /// `modelsExist`; it has no such check for Cohere that an app can call.
  /// A list from before it named the files (empty) says nothing: the
  /// download is offered again, and keeps every file that is here.
  private static func cohereExists(at directory: URL) -> Bool {
    guard
      let list = try? Data(contentsOf: directory.appendingPathComponent(cohereComplete)),
      let listed = try? JSONDecoder().decode([String: Int].self, from: list),
      ModelNames.CohereTranscribe.requiredModelsNanoWithWordTimestamps.allSatisfy({ name in
        listed.keys.contains { $0 == name || $0.hasPrefix(name + "/") }
      })
    else { return false }
    return listed.allSatisfy {
      fileSize(atPath: directory.appendingPathComponent($0.key).path) == $0.value
    }
  }

  /// Whether the recogniser's model and the vocabulary's are here in full,
  /// and how much room the folder takes (the other recogniser's files too).
  func state() -> ParakeetFiles {
    guard let found = try? paths() else { return ParakeetFiles(bytes: 0, here: false) }
    let model: Bool
    switch recogniser {
    case .cohere: model = Self.cohereExists(at: found.cohere)
    case .parakeet: model = AsrModels.modelsExist(at: found.asr, version: .ultra)
    }
    return ParakeetFiles(
      bytes: folder.map(Self.size(of:)) ?? 0, here: model && CtcModels.modelsExist(at: found.ctc))
  }

  /// Fetches what is missing of both models (a file already here is kept).
  /// The store prepares them right after (`prepare`), so the first phrase
  /// does not wait for Core ML.
  /// `wifiOnly`: the download stops the moment the device is on mobile data
  /// or in Low Data Mode (FluidAudio's session would go on), rejecting with
  /// `ParakeetBridgeError.needsWifi`; the store waits for Wi-Fi then.
  func download(wifiOnly: Bool, progress: @escaping @Sendable (Double) -> Void) async throws {
    let (asr, _, ctc) = try paths()
    let wanted = recogniser
    let share = wanted == .cohere ? Self.cohereShare : Self.ultraShare
    let work = Task {
      try await self.online {
        switch wanted {
        case .cohere:
          try await self.fetchCohere { fraction in progress(fraction * share) }
        case .parakeet:
          _ = try await AsrModels.download(to: asr, version: .ultra) { step in
            progress(step.fractionCompleted * share)
          }
        }
        try Task.checkCancellation()
        _ = try await CtcModels.download(to: ctc, variant: .ctc110m) { step in
          progress(share + step.fractionCompleted * (1 - share))
        }
      }
    }
    let watch = wifiOnly ? WifiWatch(stopping: work) : nil
    defer { watch?.stop() }
    do {
      try await withTaskCancellationHandler {
        try await work.value
      } onCancel: {
        work.cancel()
      }
    } catch {
      if watch?.tripped == true { throw ParakeetBridgeError.needsWifi }
      throw error
    }
    if watch?.tripped == true { throw ParakeetBridgeError.needsWifi }
    progress(1)
  }

  /// Fetches what is missing of Cohere's files, inside `online`; nothing,
  /// and no request, when all are here. FluidAudio's repository download
  /// keeps the second half of its progress for a compile it does not do
  /// here, so its fraction is doubled.
  private func fetchCohere(progress: @escaping @Sendable (Double) -> Void) async throws {
    guard let folder else { throw ParakeetBridgeError.notConfigured }
    let directory = try paths().cohere
    guard !Self.cohereExists(at: directory) else { return }
    // Returns only once every file arrived in full and the set was checked.
    try await ModelHub.download(Self.cohereRepo, to: folder) { step in
      progress(min(1, step.fractionCompleted * 2))
    }
    try JSONEncoder().encode(Self.cohereFiles(in: directory))
      .write(to: directory.appendingPathComponent(Self.cohereComplete), options: .atomic)
  }

  /// Lets go of the models and deletes their files, once a load still
  /// reading them has stopped.
  func remove() async throws {
    let pending = [loading?.task, cohereLoading?.task, spotting].compactMap { $0 }
    releaseModels()
    for task in pending { _ = try? await task.value }
    guard let folder, FileManager.default.fileExists(atPath: folder.path) else { return }
    try FileManager.default.removeItem(at: folder)
  }

  /// Dictation reads with Parakeet (`on`), with these names as its
  /// vocabulary, or no longer does and lets the models go. Nothing is
  /// loaded here: `prepare` does that as dictation starts, and the first
  /// phrase loads them otherwise. `people` are the names among them that
  /// are people's (`personSimilarity`); the rest keep FluidAudio's floor.
  func use(on: Bool, vocabulary: [String], people: [String]) {
    setPeople(people)
    self.on = on
    guard on else {
      releaseModels()
      return
    }
    let next = Self.cleaned(vocabulary)
    if next != terms {
      terms = next
      session = nil
      spotting = nil
    }
  }

  private func setPeople(_ names: [String]) {
    let next = Set(Self.cleaned(names).map { $0.lowercased() })
    if next != personNames {
      personNames = next
      session = nil
      spotting = nil
    }
  }

  /// Loads the models now, in the background, when dictation reads with
  /// Parakeet: called as a phrase starts, so the load runs while it is said.
  func prepare() {
    if on { warm() }
  }

  /// Lets the models go and keeps the switch (the iOS app left the screen):
  /// the next phrase loads them again, in under a second.
  func relieve() {
    releaseModels()
  }

  /// Loads the models in the background when they are here and not loaded:
  /// after a download the Neural Engine prepares them once, which takes
  /// half a minute, so it starts long before a phrase needs them.
  private func warm() {
    guard !spikeHolds, warming == nil else { return }
    let wanted = recogniser
    switch wanted {
    case .cohere: if cohere != nil { return }
    case .parakeet: if (try? ready(.ultra)) != nil { return }
    }
    warming = Task {
      switch wanted {
      case .cohere: _ = try? await self.prepareCohere()
      case .parakeet: _ = try? await self.prepare(.ultra)
      }
      self.warming = nil
    }
  }

  private func ready(_ version: AsrModelVersion) throws -> (AsrManager, AsrModels) {
    guard let loaded, loaded.version == version else { throw ParakeetBridgeError.notHere }
    return (loaded.asr, loaded.models)
  }

  /// The model loaded, with the vocabulary's spotter when there are terms:
  /// one load at a time, which every phrase that needs it waits for, and
  /// none that outlives `releaseModels`.
  private func prepare(_ version: AsrModelVersion) async throws -> (AsrManager, AsrModels) {
    let started = generation
    if (try? ready(version)) == nil {
      if loading?.version != version || loading?.generation != started {
        guard let folder else { throw ParakeetBridgeError.notConfigured }
        let directory = folder.appendingPathComponent(
          AsrModels.defaultCacheDirectory(for: version).lastPathComponent, isDirectory: true)
        guard AsrModels.modelsExist(at: directory, version: version) else {
          throw ParakeetBridgeError.notHere
        }
        loading = (
          version, started, Task { try await self.load(version, from: directory, generation: started) }
        )
      }
      if let task = loading?.task {
        try await task.value
      }
    }
    guard generation == started, let current = try? ready(version) else {
      throw ParakeetBridgeError.notHere
    }
    try await vocabularySession(generation: started)
    return current
  }

  private func load(_ version: AsrModelVersion, from directory: URL, generation started: Int)
    async throws
  {
    defer {
      if loading?.generation == started && loading?.version == version { loading = nil }
    }
    let models = try await AsrModels.load(from: directory, version: version)
    let asr = AsrManager(config: .default)
    try await asr.loadModels(models)
    // Let go of meanwhile (switched off, deleted, the app left): nothing is kept.
    guard generation == started else { return }
    loaded = (version, asr, models)
  }

  /// Cohere's models loaded, with the vocabulary's spotter when there are
  /// terms: one load at a time, as `prepare` keeps Parakeet's.
  private func prepareCohere() async throws -> CoherePipeline.LoadedModels {
    let started = generation
    if cohere == nil {
      if cohereLoading?.generation != started {
        let directory = try paths().cohere
        guard Self.cohereExists(at: directory) else { throw ParakeetBridgeError.notHere }
        cohereLoading = (
          started, Task { try await self.loadCohere(from: directory, generation: started) }
        )
      }
      if let task = cohereLoading?.task {
        try await task.value
      }
    }
    guard generation == started, let cohere else { throw ParakeetBridgeError.notHere }
    try await vocabularySession(generation: started)
    return cohere
  }

  private func loadCohere(from directory: URL, generation started: Int) async throws {
    defer {
      if cohereLoading?.generation == started { cohereLoading = nil }
    }
    let models = try await CoherePipeline.loadModels(
      encoderDir: directory, decoderDir: directory, vocabDir: directory, model: .transcribe2Nano)
    guard generation == started else { return }
    cohere = models
  }

  /// The vocabulary's spotter for the terms now: built once, which every
  /// phrase that needs it waits for.
  private func vocabularySession(generation started: Int) async throws {
    guard session == nil, !terms.isEmpty else { return }
    let task: Task<Void, Error>
    if let spotting {
      task = spotting
    } else {
      let wanted = terms
      let people = personNames
      task = Task { try await self.buildSession(for: wanted, people: people, generation: started) }
      spotting = task
    }
    defer { if spotting == task { spotting = nil } }
    try await task.value
  }

  private func buildSession(for wanted: [String], people: Set<String>, generation started: Int)
    async throws
  {
    if ctc == nil {
      let directory = try paths().ctc
      guard CtcModels.modelsExist(at: directory) else { return }
      let models = try await CtcModels.load(from: directory, variant: .ctc110m)
      guard generation == started else { return }
      ctc = models
    }
    guard let ctc else { return }
    let built = try await VocabularyBoostingSession(
      vocabulary: CustomVocabularyContext(
        terms: wanted.map {
          CustomVocabularyTerm(
            text: $0,
            minSimilarity: people.contains($0.lowercased()) ? Self.personSimilarity : nil)
        }),
      ctcModels: ctc)
    // Other names came meanwhile: the next phrase builds theirs.
    guard generation == started, terms == wanted, personNames == people else { return }
    session = built
  }

  /// A finished phrase as the recogniser reads it, when dictation reads
  /// with it and the models are here: nil otherwise, and nil on any failure
  /// (the answer goes on with Apple's reading then).
  func readPhrase(_ buffers: [AVAudioPCMBuffer], locale: Locale) async -> ParakeetReading? {
    let wanted = recogniser
    guard on, !spikeHolds, !buffers.isEmpty, wanted.reads(locale) else { return nil }
    switch wanted {
    case .cohere:
      guard let models = try? await prepareCohere(),
        let samples = try? Self.samples(of: buffers), !samples.isEmpty
      else { return nil }
      return try? await read(samples, cohere: models, locale: locale)
    case .parakeet:
      guard let model = try? await prepare(.ultra),
        let samples = try? Self.samples(of: buffers), !samples.isEmpty
      else { return nil }
      return try? await read(samples, asr: model.0, models: model.1)
    }
  }

  private func read(_ samples: [Float], asr: AsrManager, models: AsrModels) async throws
    -> ParakeetReading
  {
    var state = TdtDecoderState.make(decoderLayers: await asr.decoderLayerCount)
    // The manager lets go of its models after a transcription; handing the
    // loaded ones back is a few references, not a reload.
    try await asr.loadModels(models)
    let result = try await asr.transcribe(samples, decoderState: &state)
    return await named(result.text, timings: result.tokenTimings ?? [], samples: samples)
  }

  /// Cohere finds the language itself (`language: nil`), as measured: a
  /// phrase can carry a place said another language's way. Its token
  /// timings come in Parakeet's form, so the same spotter rescores them.
  /// A phrase longer than Cohere's 35 s window is read in pieces. Where
  /// dictation listens in a language written without spaces (Japanese,
  /// Chinese) the pieces end at pauses: the overlapping windows FluidAudio
  /// cuts a language it was not told into lose whole sentences there (its
  /// #1140), and it cuts at pauses by itself only for a language it is told.
  private func read(
    _ samples: [Float], cohere models: CoherePipeline.LoadedModels, locale: Locale
  ) async throws -> ParakeetReading {
    let spaceless =
      locale.language.languageCode
      .flatMap { CohereAsrConfig.Language(rawValue: $0.identifier) }?.writesWithoutSpaces ?? false
    let result = try await pipeline.transcribeLong(
      audio: samples, models: models, language: nil, transcriptMode: .verbatim,
      chunking: spaceless ? .pauseAligned() : .automatic)
    return await named(result.text, timings: result.tokenTimings ?? [], samples: samples)
  }

  /// The words with the vocabulary's names in place, where its spotter heard them.
  private func named(_ text: String, timings: [TokenTiming], samples: [Float]) async
    -> ParakeetReading
  {
    guard let session,
      let output = await session.rescore(text: text, tokenTimings: timings, audioSamples: samples)
    else { return ParakeetReading(raw: text, replacements: [], text: text) }
    return ParakeetReading(
      raw: text,
      replacements: output.replacements.filter(\.shouldReplace).map {
        (from: $0.originalWord, to: $0.replacementWord ?? "")
      },
      text: output.text)
  }

  /// The phrase's blocks as one 16 kHz mono signal, as Parakeet reads it.
  private static func samples(of buffers: [AVAudioPCMBuffer]) throws -> [Float] {
    guard let first = buffers.first else { return [] }
    let frames = buffers.reduce(AVAudioFrameCount(0)) { $0 + $1.frameLength }
    guard let whole = AVAudioPCMBuffer(pcmFormat: first.format, frameCapacity: frames) else {
      return []
    }
    for buffer in buffers where buffer.format == first.format {
      append(buffer, to: whole)
    }
    return try AudioConverter().resampleBuffer(whole)
  }

  private static func append(_ buffer: AVAudioPCMBuffer, to whole: AVAudioPCMBuffer) {
    let offset = Int(whole.frameLength)
    let count = Int(buffer.frameLength)
    let channels = Int(buffer.format.channelCount)
    if let from = buffer.floatChannelData, let to = whole.floatChannelData {
      for channel in 0..<channels {
        (to[channel] + offset).update(from: from[channel], count: count)
      }
    } else if let from = buffer.int16ChannelData, let to = whole.int16ChannelData {
      for channel in 0..<channels {
        (to[channel] + offset).update(from: from[channel], count: count)
      }
    } else if let from = buffer.int32ChannelData, let to = whole.int32ChannelData {
      for channel in 0..<channels {
        (to[channel] + offset).update(from: from[channel], count: count)
      }
    } else {
      return
    }
    whole.frameLength += buffer.frameLength
  }

  private static func cleaned(_ vocabulary: [String]) -> [String] {
    var seen = Set<String>()
    return vocabulary
      .map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
      .filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
  }

  private static func size(of folder: URL) -> Int {
    guard
      let files = FileManager.default.enumerator(
        at: folder, includingPropertiesForKeys: [.totalFileAllocatedSizeKey])
    else { return 0 }
    var bytes = 0
    for case let file as URL in files {
      bytes += (try? file.resourceValues(forKeys: [.totalFileAllocatedSizeKey]))?
        .totalFileAllocatedSize ?? 0
    }
    return bytes
  }

  private func releaseModels() {
    generation += 1
    warming?.cancel()
    warming = nil
    loading?.task.cancel()
    loading = nil
    cohereLoading?.task.cancel()
    cohereLoading = nil
    spotting?.cancel()
    spotting = nil
    loaded = nil
    cohere = nil
    ctc = nil
    session = nil
  }

  // MARK: The Speech Spike page (iOS): any version, any vocabulary, a file.

  /// Loads `version` with `vocabulary` and its `people` (as `use` takes
  /// them, fetching what is missing), for the Speech Spike page's
  /// measurements; dictation's reading loads its own recogniser with its
  /// own vocabulary again when it next reads.
  func spikeLoad(
    version name: String, vocabulary: [String], people: [String],
    progress: @escaping ProgressHandler
  ) async throws -> Double {
    let version: AsrModelVersion?
    switch name {
    case "cohere": version = nil
    case "v3": version = .v3
    case "ultra": version = .ultra
    default: throw ParakeetBridgeError.unknownVersion(name)
    }
    guard let folder else { throw ParakeetBridgeError.notConfigured }
    releaseModels()
    spikeHolds = true
    let started = Date()
    let (_, _, ctc) = try paths()
    try await online {
      if let version {
        _ = try await AsrModels.download(
          to: folder.appendingPathComponent(
            AsrModels.defaultCacheDirectory(for: version).lastPathComponent, isDirectory: true),
          version: version, progressHandler: progress)
      } else {
        try await fetchCohere { fraction in
          progress(
            DownloadProgress(
              fractionCompleted: fraction, phase: .downloading(completedFiles: 0, totalFiles: 0)))
        }
      }
      if !vocabulary.isEmpty {
        _ = try await CtcModels.download(to: ctc, variant: .ctc110m)
      }
    }
    terms = Self.cleaned(vocabulary)
    setPeople(people)
    if let version {
      _ = try await prepare(version)
    } else {
      _ = try await prepareCohere()
    }
    return Date().timeIntervalSince(started) * 1000
  }

  /// A file as the model the Speech Spike page loaded reads it, timed.
  func spikeTranscribe(uri: String) async throws -> ParakeetSpikeRead {
    let url = URL(string: uri) ?? URL(fileURLWithPath: uri)
    let started = Date()
    let samples = try AudioConverter().resampleAudioFile(url)
    let text: String
    let timings: [TokenTiming]
    if let cohere {
      let result = try await pipeline.transcribeLong(
        audio: samples, models: cohere, language: nil, transcriptMode: .verbatim)
      (text, timings) = (result.text, result.tokenTimings ?? [])
    } else if let loaded {
      var state = TdtDecoderState.make(decoderLayers: await loaded.asr.decoderLayerCount)
      try await loaded.asr.loadModels(loaded.models)
      let result = try await loaded.asr.transcribe(samples, decoderState: &state)
      (text, timings) = (result.text, result.tokenTimings ?? [])
    } else {
      throw ParakeetBridgeError.notHere
    }
    let heard = Date()
    let reading = await named(text, timings: timings, samples: samples)
    let done = Date()
    return ParakeetSpikeRead(
      audioSeconds: Double(samples.count) / 16_000,
      ms: done.timeIntervalSince(started) * 1000, reading: reading,
      rescoreMs: done.timeIntervalSince(heard) * 1000)
  }

  /// Lets the Speech Spike page's model go, and the engine back to dictation.
  func spikeRelease() {
    releaseModels()
    spikeHolds = false
  }
}

/// `readPhrase`, or nil once `limit` has passed: the answer does not wait
/// longer for Parakeet (its pass goes on, and the engine reads the next
/// phrase beside it).
func readWithParakeet(_ buffers: [AVAudioPCMBuffer], locale: Locale) async -> ParakeetReading? {
  let kept = ParakeetAudio(buffers: buffers)
  let answered = ParakeetOnce()
  // Unstructured on purpose: a task group would wait for the Core ML pass,
  // which does not stop when cancelled, and the limit would mean nothing.
  return await withCheckedContinuation { (done: CheckedContinuation<ParakeetReading?, Never>) in
    Task {
      let reading = await ParakeetEngine.shared.readPhrase(kept.buffers, locale: locale)
      if answered.take() { done.resume(returning: reading) }
    }
    Task {
      try? await Task.sleep(for: ParakeetEngine.readLimit)
      if answered.take() { done.resume(returning: nil) }
    }
  }
}

/// True for the first caller only: the one that answers.
private final class ParakeetOnce: @unchecked Sendable {
  private let lock = NSLock()
  private var taken = false

  func take() -> Bool {
    lock.withLock {
      defer { taken = true }
      return !taken
    }
  }
}

/// A finished phrase's audio, no longer written to: safe to hand to the engine.
struct ParakeetAudio: @unchecked Sendable {
  let buffers: [AVAudioPCMBuffer]
}

/// Stops a Wi-Fi-only download the moment the path turns expensive or
/// constrained, before JavaScript hears of it.
private final class WifiWatch: @unchecked Sendable {
  private let monitor = NWPathMonitor()
  private let lock = NSLock()
  private var stopped = false

  var tripped: Bool { lock.withLock { stopped } }

  init(stopping work: Task<Void, Error>) {
    monitor.pathUpdateHandler = { [weak self] path in
      guard path.isExpensive || path.isConstrained, let self else { return }
      self.lock.withLock { self.stopped = true }
      work.cancel()
    }
    monitor.start(queue: DispatchQueue(label: "maytide.parakeet.wifi"))
  }

  func stop() {
    monitor.cancel()
  }
}
