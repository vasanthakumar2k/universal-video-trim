import AVFoundation
import Photos
import UIKit

/// Promise-style callbacks used by the Objective-C++ TurboModule.
public typealias VTResolve = (Any?) -> Void
public typealias VTReject = (String, String, Error?) -> Void

/// Replaces Swift `nil`s with NSNull so values bridge cleanly to JS.
private func bridge(_ value: [String: Any?]) -> [String: Any] {
  var out = [String: Any]()
  for (key, v) in value {
    out[key] = v ?? NSNull()
  }
  return out
}

private struct TrimOptions {
  let id: String
  let startTime: Double
  let endTime: Double
  let quality: String
  let removeAudio: Bool
  let saveToGallery: Bool
  let fileName: String?

  init(_ d: [String: Any]) {
    id = d["id"] as? String ?? ""
    startTime = (d["startTime"] as? NSNumber)?.doubleValue ?? 0
    endTime = (d["endTime"] as? NSNumber)?.doubleValue ?? 0
    quality = d["quality"] as? String ?? "highest"
    removeAudio = (d["removeAudio"] as? NSNumber)?.boolValue ?? false
    saveToGallery = (d["saveToGallery"] as? NSNumber)?.boolValue ?? false
    fileName = d["fileName"] as? String
  }
}

private struct MergeItem {
  let uri: String
  let startTime: Double
  let endTime: Double

  init(_ d: [String: Any]) {
    uri = d["uri"] as? String ?? ""
    startTime = (d["startTime"] as? NSNumber)?.doubleValue ?? 0
    endTime = (d["endTime"] as? NSNumber)?.doubleValue ?? -1
  }
}

private struct MergeOptions {
  let id: String
  let quality: String
  let removeAudio: Bool
  let saveToGallery: Bool
  let fileName: String?
  let temp: Bool

  init(_ d: [String: Any]) {
    id = d["id"] as? String ?? ""
    quality = d["quality"] as? String ?? "highest"
    removeAudio = (d["removeAudio"] as? NSNumber)?.boolValue ?? false
    saveToGallery = (d["saveToGallery"] as? NSNumber)?.boolValue ?? false
    fileName = d["fileName"] as? String
    temp = (d["temp"] as? NSNumber)?.boolValue ?? false
  }
}

/// Platform implementation (AVFoundation). Exposed to Objective-C++ only; no third-party deps.
@objc(UniversalVideoTrimCore)
public final class UniversalVideoTrimCore: NSObject {
  /// Called with ("onTrimProgress" | "onDownloadProgress", payload).
  @objc public var emit: ((String, [String: Any]) -> Void)?

  private var sessions = [String: AVAssetExportSession]()
  private var canceled = Set<String>()
  private let lock = NSLock()
  private var picker: VideoPickerCoordinator?

  private func run(_ reject: @escaping VTReject, _ fallbackCode: String, _ body: @escaping () async throws -> Void) {
    Task {
      do {
        try await body()
      } catch let error as VideoTrimError {
        reject(error.code, error.message, error)
      } catch {
        reject(fallbackCode, error.localizedDescription, error)
      }
    }
  }

  // MARK: - JS API

  @objc public func trim(_ uri: String, options: [String: Any], resolve: @escaping VTResolve, reject: @escaping VTReject) {
    run(reject, "E_TRIM_FAILED") {
      resolve(bridge(try await self.trim(uri: uri, options: TrimOptions(options))))
    }
  }

  @objc public func merge(_ items: [[String: Any]], options: [String: Any], resolve: @escaping VTResolve, reject: @escaping VTReject) {
    run(reject, "E_TRIM_FAILED") {
      resolve(bridge(try await self.merge(items: items.map(MergeItem.init), options: MergeOptions(options))))
    }
  }

  @objc public func cancelTrim(_ id: String) -> Bool {
    lock.lock()
    canceled.insert(id)
    let session = sessions.removeValue(forKey: id)
    lock.unlock()
    session?.cancelExport()
    return session != nil
  }

  @objc public func download(_ url: String, id: String, resolve: @escaping VTResolve, reject: @escaping VTReject) {
    run(reject, "E_DOWNLOAD") {
      let file = try await VideoTrimDownloader.download(url) { [weak self] progress in
        self?.emit?("onDownloadProgress", ["id": id, "progress": progress])
      }
      resolve(file.absoluteString)
    }
  }

  @objc public func getVideoInfo(_ uri: String, resolve: @escaping VTResolve, reject: @escaping VTReject) {
    run(reject, "E_VIDEO_INFO") {
      let asset = try await VideoTrimAssets.load(uri)
      resolve(bridge(try await VideoTrimAssets.info(asset: asset, uri: uri)))
    }
  }

  @objc public func isValidVideo(_ uri: String, resolve: @escaping VTResolve) {
    Task {
      guard let asset = try? await VideoTrimAssets.load(uri),
            let info = try? await VideoTrimAssets.info(asset: asset, uri: uri),
            let duration = info["duration"] as? Double
      else {
        resolve(false)
        return
      }
      resolve(duration > 0)
    }
  }

  @objc public func getThumbnails(_ uri: String, times: [NSNumber], width: Double, quality: Double, resolve: @escaping VTResolve, reject: @escaping VTReject) {
    run(reject, "E_THUMBNAILS") {
      let asset = try await VideoTrimAssets.load(uri)
      resolve(try await VideoTrimAssets.thumbnails(asset: asset, times: times.map(\.doubleValue), width: width, quality: quality))
    }
  }

  @objc public func pickVideo(from presenter: UIViewController?, resolve: @escaping VTResolve, reject: @escaping VTReject) {
    DispatchQueue.main.async {
      guard let presenter = presenter else {
        reject("E_NO_VIEW_CONTROLLER", "Could not find a view controller to present the picker", nil)
        return
      }
      if self.picker != nil {
        reject("E_PICKER_BUSY", "A video picker is already open", nil)
        return
      }
      let coordinator = VideoPickerCoordinator { [weak self] result in
        DispatchQueue.main.async { self?.picker = nil }
        switch result {
        case .canceled:
          resolve(nil)
        case .failure(let message):
          reject("E_PICKER", message, nil)
        case .picked(let url, let name):
          Task {
            do {
              let asset = try await VideoTrimAssets.load(url.absoluteString)
              let info = try await VideoTrimAssets.info(asset: asset, uri: url.absoluteString)
              resolve(bridge([
                "uri": url.absoluteString,
                "name": name,
                "size": info["size"] ?? 0,
                "duration": info["duration"] ?? 0,
                "width": info["width"] ?? 0,
                "height": info["height"] ?? 0,
                "mimeType": info["mimeType"] ?? nil,
              ]))
            } catch {
              reject("E_PICKER", "Could not read the selected video: \(error.localizedDescription)", error)
            }
          }
        }
      }
      self.picker = coordinator
      coordinator.present(from: presenter)
    }
  }

  @objc public func saveToGallery(_ uri: String, resolve: @escaping VTResolve, reject: @escaping VTReject) {
    run(reject, "E_SAVE") {
      let localId = try await VideoTrimAssets.saveToPhotos(uri)
      resolve(localId)
    }
  }

  @objc public func share(_ uri: String, title: String?, from presenter: UIViewController?, resolve: @escaping VTResolve, reject: @escaping VTReject) {
    DispatchQueue.main.async {
      guard let url = VideoTrimAssets.url(from: uri), url.isFileURL else {
        reject("E_SHARE", "Only local files can be shared", nil)
        return
      }
      guard let presenter = presenter else {
        reject("E_NO_VIEW_CONTROLLER", "Could not find a view controller to present the share sheet", nil)
        return
      }
      let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
      if let title = title { sheet.setValue(title, forKey: "subject") }
      if let popover = sheet.popoverPresentationController {
        popover.sourceView = presenter.view
        popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 0, height: 0)
        popover.permittedArrowDirections = []
      }
      sheet.completionWithItemsHandler = { _, completed, _, _ in
        resolve(completed)
      }
      presenter.present(sheet, animated: true)
    }
  }

  @objc public func listFiles() -> [[String: Any]] {
    let dir = VideoTrimAssets.outputDirectory()
    let keys: [URLResourceKey] = [.fileSizeKey, .creationDateKey, .isRegularFileKey]
    let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys)) ?? []
    return files
      .filter { ["mp4", "mov"].contains($0.pathExtension.lowercased()) }
      .compactMap { url -> [String: Any]? in
        let values = try? url.resourceValues(forKeys: Set(keys))
        guard values?.isRegularFile == true else { return nil }
        return [
          "uri": url.absoluteString,
          "name": url.lastPathComponent,
          "size": values?.fileSize ?? 0,
          "createdAt": ((values?.creationDate ?? Date()).timeIntervalSince1970 * 1000).rounded(),
        ]
      }
      .sorted { ($0["createdAt"] as? Double ?? 0) > ($1["createdAt"] as? Double ?? 0) }
  }

  @objc public func cleanFiles() -> Int {
    let dir = VideoTrimAssets.outputDirectory()
    let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    var count = 0
    for file in files {
      let isVideo = ["mp4", "mov"].contains(file.pathExtension.lowercased())
      if (try? FileManager.default.removeItem(at: file)) != nil, isVideo {
        count += 1
      }
    }
    return count
  }

  @objc public func deleteFile(_ uri: String) -> Bool {
    guard let url = VideoTrimAssets.url(from: uri), url.isFileURL else { return false }
    let root = VideoTrimAssets.outputDirectory().standardizedFileURL.path
    // Only files this library created may be deleted.
    guard url.standardizedFileURL.path.hasPrefix(root) else { return false }
    return (try? FileManager.default.removeItem(at: url)) != nil
  }

  @objc public func invalidate() {
    lock.lock()
    let all = Array(sessions.values)
    sessions.removeAll()
    lock.unlock()
    all.forEach { $0.cancelExport() }
  }

  // MARK: - Trimming

  private func trim(uri: String, options: TrimOptions) async throws -> [String: Any?] {
    guard options.startTime >= 0, options.endTime > options.startTime else {
      throw trimError("E_INVALID_RANGE", "Invalid trim range \(options.startTime) -> \(options.endTime)")
    }
    let source = try await VideoTrimAssets.load(uri)
    guard let videoTrack = try await source.loadTracks(withMediaType: .video).first else {
      throw trimError("E_NO_VIDEO", "No video track found")
    }
    let assetDuration = try await source.load(.duration).seconds
    let endTime = min(options.endTime, assetDuration)
    let timescale: CMTimeScale = 60_000
    let range = CMTimeRange(
      start: CMTime(seconds: options.startTime, preferredTimescale: timescale),
      end: CMTime(seconds: endTime, preferredTimescale: timescale)
    )

    // When removing audio, export a composition that only has the video track.
    var exportAsset: AVAsset = source
    var exportRange = range
    if options.removeAudio {
      let composition = AVMutableComposition()
      guard let compTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
        throw trimError("E_TRIM_FAILED", "Could not create composition")
      }
      try compTrack.insertTimeRange(range, of: videoTrack, at: .zero)
      compTrack.preferredTransform = try await videoTrack.load(.preferredTransform)
      exportAsset = composition
      exportRange = CMTimeRange(start: .zero, duration: range.duration)
    }

    let isHEVC = try await VideoTrimAssets.isHEVC(videoTrack)
    let preset: String
    switch options.quality {
    case "passthrough": preset = AVAssetExportPresetPassthrough
    case "high": preset = AVAssetExportPreset1920x1080
    case "medium": preset = AVAssetExportPreset1280x720
    case "low": preset = AVAssetExportPreset960x540
    default: preset = isHEVC ? AVAssetExportPresetHEVCHighestQuality : AVAssetExportPresetHighestQuality
    }

    guard let session = AVAssetExportSession(asset: exportAsset, presetName: preset)
      ?? AVAssetExportSession(asset: exportAsset, presetName: AVAssetExportPresetHighestQuality)
    else {
      throw trimError("E_TRIM_FAILED", "This video cannot be exported on this device")
    }

    let fileType: AVFileType = session.supportedFileTypes.contains(.mp4) ? .mp4 : .mov
    let ext = fileType == .mp4 ? "mp4" : "mov"
    let output = VideoTrimAssets.uniqueOutputURL(baseName: options.fileName, ext: ext)

    session.outputURL = output
    session.outputFileType = fileType
    session.timeRange = exportRange
    session.shouldOptimizeForNetworkUse = true

    try await runExport(session, id: options.id, output: output)

    let outAsset = AVURLAsset(url: output, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let outInfo = try? await VideoTrimAssets.info(asset: outAsset, uri: output.absoluteString)

    var galleryUri: String? = nil
    if options.saveToGallery {
      galleryUri = try? await VideoTrimAssets.saveToPhotos(output.absoluteString)
    }

    return [
      "uri": output.absoluteString,
      "duration": outInfo?["duration"] as? Double ?? (endTime - options.startTime),
      "size": outInfo?["size"] as? Int ?? 0,
      "width": outInfo?["width"] as? Int ?? 0,
      "height": outInfo?["height"] as? Int ?? 0,
      "startTime": options.startTime,
      "endTime": endTime,
      "galleryUri": galleryUri,
    ]
  }

  // MARK: - Merging

  private func merge(items: [MergeItem], options: MergeOptions) async throws -> [String: Any?] {
    guard !items.isEmpty else {
      throw trimError("E_INVALID_ARGS", "mergeVideos needs at least one source")
    }
    let timescale: CMTimeScale = 60_000
    let composition = AVMutableComposition()
    guard let videoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
      throw trimError("E_TRIM_FAILED", "Could not create composition")
    }
    let audioTrack = options.removeAudio
      ? nil
      : composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)

    var cursor = CMTime.zero
    var renderSize = CGSize.zero
    var maxFps: Float = 0
    var instructions: [AVMutableVideoCompositionInstruction] = []
    var anyAudio = false

    for (index, item) in items.enumerated() {
      let asset = try await VideoTrimAssets.load(item.uri)
      guard let source = try await asset.loadTracks(withMediaType: .video).first else {
        throw trimError("E_NO_VIDEO", "Clip #\(index + 1) has no video track")
      }
      let duration = try await asset.load(.duration)
      let start = CMTime(seconds: max(0, item.startTime), preferredTimescale: timescale)
      let end = item.endTime > 0
        ? CMTimeMinimum(CMTime(seconds: item.endTime, preferredTimescale: timescale), duration)
        : duration
      guard CMTimeCompare(end, start) > 0 else {
        throw trimError("E_INVALID_RANGE", "Clip #\(index + 1): empty range")
      }
      let range = CMTimeRange(start: start, end: end)

      try videoTrack.insertTimeRange(range, of: source, at: cursor)
      if let audioTrack = audioTrack, let sourceAudio = try await asset.loadTracks(withMediaType: .audio).first {
        try audioTrack.insertTimeRange(range, of: sourceAudio, at: cursor)
        anyAudio = true
      }

      let (natural, transform, fps) = try await source.load(.naturalSize, .preferredTransform, .nominalFrameRate)
      let displayRect = CGRect(origin: .zero, size: natural).applying(transform)
      let display = CGSize(width: abs(displayRect.width), height: abs(displayRect.height))
      maxFps = max(maxFps, fps)

      if index == 0 {
        // Output frame = first clip's size, capped by quality.
        let cap: CGFloat
        switch options.quality {
        case "high": cap = 1080
        case "medium": cap = 720
        case "low": cap = 540
        default: cap = .greatestFiniteMagnitude
        }
        let scale = min(1, cap / max(1, min(display.width, display.height)))
        renderSize = CGSize(
          width: max(2, (display.width * scale / 2).rounded(.down) * 2),
          height: max(2, (display.height * scale / 2).rounded(.down) * 2)
        )
      }

      // Rotate upright, then scale-to-fit and centre inside the render frame.
      let fit = min(renderSize.width / max(display.width, 1), renderSize.height / max(display.height, 1))
      let upright = transform.concatenating(CGAffineTransform(translationX: -displayRect.minX, y: -displayRect.minY))
      let placed = upright
        .concatenating(CGAffineTransform(scaleX: fit, y: fit))
        .concatenating(CGAffineTransform(
          translationX: (renderSize.width - display.width * fit) / 2,
          y: (renderSize.height - display.height * fit) / 2
        ))
      let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: videoTrack)
      layer.setTransform(placed, at: cursor)
      let instruction = AVMutableVideoCompositionInstruction()
      instruction.timeRange = CMTimeRange(start: cursor, duration: range.duration)
      instruction.layerInstructions = [layer]
      instructions.append(instruction)

      cursor = CMTimeAdd(cursor, range.duration)
    }

    if let audioTrack = audioTrack, !anyAudio {
      composition.removeTrack(audioTrack)
    }

    let videoComposition = AVMutableVideoComposition()
    videoComposition.renderSize = renderSize
    videoComposition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(maxFps > 0 ? min(maxFps.rounded(), 120) : 30))
    videoComposition.instructions = instructions

    let preset: String
    switch options.quality {
    case "high": preset = AVAssetExportPreset1920x1080
    case "medium": preset = AVAssetExportPreset1280x720
    case "low": preset = AVAssetExportPreset960x540
    default: preset = AVAssetExportPresetHighestQuality
    }
    guard let session = AVAssetExportSession(asset: composition, presetName: preset) else {
      throw trimError("E_TRIM_FAILED", "This composition cannot be exported on this device")
    }
    let fileType: AVFileType = session.supportedFileTypes.contains(.mp4) ? .mp4 : .mov
    let output = VideoTrimAssets.uniqueOutputURL(
      baseName: options.fileName ?? "merge_\(Int(Date().timeIntervalSince1970 * 1000))",
      ext: fileType == .mp4 ? "mp4" : "mov",
      temp: options.temp
    )
    session.outputURL = output
    session.outputFileType = fileType
    session.videoComposition = videoComposition
    session.shouldOptimizeForNetworkUse = true

    try await runExport(session, id: options.id, output: output)

    let outAsset = AVURLAsset(url: output, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let outInfo = try? await VideoTrimAssets.info(asset: outAsset, uri: output.absoluteString)
    var galleryUri: String? = nil
    if options.saveToGallery {
      galleryUri = try? await VideoTrimAssets.saveToPhotos(output.absoluteString)
    }
    return [
      "uri": output.absoluteString,
      "duration": outInfo?["duration"] as? Double ?? cursor.seconds,
      "size": outInfo?["size"] as? Int ?? 0,
      "width": outInfo?["width"] as? Int ?? Int(renderSize.width),
      "height": outInfo?["height"] as? Int ?? Int(renderSize.height),
      "clips": items.count,
      "galleryUri": galleryUri,
    ]
  }

  /** Runs an export with progress events and cancellation; throws on failure/cancel. */
  private func runExport(_ session: AVAssetExportSession, id: String, output: URL) async throws {
    lock.lock()
    if canceled.remove(id) != nil {
      lock.unlock()
      throw trimError("E_TRIM_CANCELED", "Trim canceled")
    }
    sessions[id] = session
    lock.unlock()

    sendProgress(id, 0)
    let timer = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
    timer.schedule(deadline: .now() + 0.2, repeating: 0.2)
    timer.setEventHandler { [weak self, weak session] in
      guard let session = session else { return }
      self?.sendProgress(id, Double(session.progress))
    }
    timer.resume()

    await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
      session.exportAsynchronously { cont.resume() }
    }
    timer.cancel()

    lock.lock()
    sessions.removeValue(forKey: id)
    lock.unlock()

    switch session.status {
    case .completed:
      sendProgress(id, 1)
    case .cancelled:
      try? FileManager.default.removeItem(at: output)
      throw trimError("E_TRIM_CANCELED", "Trim canceled")
    default:
      try? FileManager.default.removeItem(at: output)
      throw trimError("E_TRIM_FAILED", "Export failed: \(session.error?.localizedDescription ?? "unknown error")")
    }
  }

  private func sendProgress(_ id: String, _ progress: Double) {
    emit?("onTrimProgress", ["id": id, "progress": max(0, min(1, progress))])
  }
}
