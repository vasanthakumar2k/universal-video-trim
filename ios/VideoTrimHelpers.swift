import AVFoundation
import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Error carrying a JS-facing code (E_*) and message.
struct VideoTrimError: Error, LocalizedError {
  let code: String
  let message: String
  var errorDescription: String? { message }
}

func trimError(_ code: String, _ message: String) -> VideoTrimError {
  return VideoTrimError(code: code, message: message)
}

// MARK: - Asset helpers

enum VideoTrimAssets {
  static func outputDirectory() -> URL {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    let dir = caches.appendingPathComponent("UniversalVideoTrim", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  static func subdirectory(_ name: String) -> URL {
    let dir = outputDirectory().appendingPathComponent(name, isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  static func uniqueOutputURL(baseName: String?, ext: String, temp: Bool = false) -> URL {
    let dir = temp ? subdirectory(".work") : outputDirectory()
    let invalid = CharacterSet(charactersIn: "\\/:*?\"<>|")
    var base = (baseName?.isEmpty == false ? baseName! : "trim_\(Int(Date().timeIntervalSince1970 * 1000))")
      .components(separatedBy: invalid).joined(separator: "_")
    if base.lowercased().hasSuffix(".\(ext)") { base = String(base.dropLast(ext.count + 1)) }
    var url = dir.appendingPathComponent("\(base).\(ext)")
    if FileManager.default.fileExists(atPath: url.path) {
      url = dir.appendingPathComponent("\(base)_\(Int(Date().timeIntervalSince1970 * 1000)).\(ext)")
    }
    return url
  }

  static func url(from uri: String) -> URL? {
    if uri.hasPrefix("/") { return URL(fileURLWithPath: uri) }
    return URL(string: uri)
  }

  /// Loads `file://`, absolute paths, `http(s)://` and Photos `ph://<localIdentifier>` URIs.
  static func load(_ uri: String) async throws -> AVAsset {
    if uri.hasPrefix("ph://") {
      let id = String(uri.dropFirst("ph://".count))
      guard let phAsset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else {
        throw trimError("E_NOT_FOUND", "Photos asset not found: \(uri)")
      }
      let options = PHVideoRequestOptions()
      options.version = .current
      options.deliveryMode = .highQualityFormat
      options.isNetworkAccessAllowed = true
      return try await withCheckedThrowingContinuation { cont in
        PHImageManager.default().requestAVAsset(forVideo: phAsset, options: options) { asset, _, info in
          if let asset = asset {
            cont.resume(returning: asset)
          } else {
            let error = info?[PHImageErrorKey] as? Error
            cont.resume(throwing: trimError("E_NOT_FOUND", error?.localizedDescription ?? "Could not load Photos asset"))
          }
        }
      }
    }
    guard let url = url(from: uri) else {
      throw trimError("E_INVALID_URI", "Invalid video URI: \(uri)")
    }
    if url.isFileURL && !FileManager.default.fileExists(atPath: url.path) {
      throw trimError("E_NOT_FOUND", "File does not exist: \(uri)")
    }
    return AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
  }

  static func isHEVC(_ track: AVAssetTrack) async throws -> Bool {
    let descriptions = try await track.load(.formatDescriptions)
    return descriptions.contains { CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_HEVC }
  }

  static func info(asset: AVAsset, uri: String) async throws -> [String: Any?] {
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw trimError("E_NO_VIDEO", "No video track found")
    }
    let duration = try await asset.load(.duration).seconds
    let (size, transform, fps, dataRate) = try await track.load(.naturalSize, .preferredTransform, .nominalFrameRate, .estimatedDataRate)
    let rect = CGRect(origin: .zero, size: size).applying(transform)
    var rotation = Int((atan2(transform.b, transform.a) * 180 / .pi).rounded())
    if rotation < 0 { rotation += 360 }
    let hasAudio = !(try await asset.loadTracks(withMediaType: .audio)).isEmpty

    var fileSize = 0
    var mimeType: String? = nil
    if let urlAsset = asset as? AVURLAsset {
      let url = urlAsset.url
      if url.isFileURL {
        fileSize = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
      }
      mimeType = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
    }
    var bitrate = Double(dataRate)
    if bitrate <= 0, fileSize > 0, duration > 0 { bitrate = Double(fileSize) * 8 / duration }

    return [
      "uri": uri,
      "duration": duration.isFinite ? duration : 0,
      "width": Int(abs(rect.width).rounded()),
      "height": Int(abs(rect.height).rounded()),
      "rotation": rotation,
      "frameRate": Double(fps),
      "bitrate": Int(bitrate),
      "size": fileSize,
      "mimeType": mimeType,
      "hasAudio": hasAudio,
    ]
  }

  static func thumbnails(asset: AVAsset, times: [Double], width: Double, quality: Double) async throws -> [[String: Any]] {
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: width, height: width * 4)
    let tolerance = CMTime(value: 1, timescale: 10)
    generator.requestedTimeToleranceBefore = tolerance
    generator.requestedTimeToleranceAfter = tolerance

    let dir = subdirectory(".thumbs")
    let stamp = Int(Date().timeIntervalSince1970 * 1000)
    var out: [[String: Any]] = []
    for (index, time) in times.enumerated() {
      let at = CMTime(seconds: time, preferredTimescale: 600)
      let image: CGImage?
      if #available(iOS 16, *) {
        image = try? await generator.image(at: at).image
      } else {
        image = try? generator.copyCGImage(at: at, actualTime: nil)
      }
      guard let cgImage = image else { continue }
      let image = UIImage(cgImage: cgImage)
      guard let data = image.jpegData(compressionQuality: CGFloat(quality)) else { continue }
      let file = dir.appendingPathComponent("thumb_\(stamp)_\(index).jpg")
      try data.write(to: file)
      out.append([
        "uri": file.absoluteString,
        "time": time,
        "width": cgImage.width,
        "height": cgImage.height,
      ])
    }
    return out
  }

  static func saveToPhotos(_ uri: String) async throws -> String? {
    guard let url = url(from: uri), url.isFileURL else {
      throw trimError("E_SAVE", "Only local files can be saved to Photos")
    }
    let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
    guard status == .authorized || status == .limited else {
      throw trimError("E_PERMISSION", "Photos permission was denied")
    }
    var localId: String? = nil
    try await PHPhotoLibrary.shared().performChanges {
      let request = PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: url)
      localId = request?.placeholderForCreatedAsset?.localIdentifier
    }
    return localId.map { "ph://\($0)" }
  }
}

// MARK: - Picker

final class VideoPickerCoordinator: NSObject, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  enum Result {
    case picked(URL, String?)
    case canceled
    case failure(String)
  }

  private let completion: (Result) -> Void
  private var finished = false

  init(completion: @escaping (Result) -> Void) {
    self.completion = completion
  }

  func present(from presenter: UIViewController) {
    var config = PHPickerConfiguration()
    config.filter = .videos
    config.selectionLimit = 1
    config.preferredAssetRepresentationMode = .current
    let picker = PHPickerViewController(configuration: config)
    picker.delegate = self
    picker.presentationController?.delegate = self
    presenter.present(picker, animated: true)
  }

  private func finish(_ result: Result) {
    guard !finished else { return }
    finished = true
    completion(result)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(.canceled)
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let provider = results.first?.itemProvider else {
      finish(.canceled)
      return
    }
    let type = provider.registeredTypeIdentifiers.first {
      UTType($0)?.conforms(to: .movie) == true
    } ?? UTType.movie.identifier
    let name = provider.suggestedName
    provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] url, error in
      guard let self = self else { return }
      guard let url = url else {
        self.finish(.failure(error?.localizedDescription ?? "Could not load the selected video"))
        return
      }
      // The provided file is deleted when this callback returns, so copy it.
      let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension
      let target = VideoTrimAssets.subdirectory(".picked").appendingPathComponent("\(UUID().uuidString).\(ext)")
      do {
        try FileManager.default.copyItem(at: url, to: target)
        self.finish(.picked(target, name.map { "\($0).\(ext)" } ?? url.lastPathComponent))
      } catch {
        self.finish(.failure("Could not copy the selected video: \(error.localizedDescription)"))
      }
    }
  }
}

// MARK: - Remote downloads

enum VideoTrimDownloader {
  private static var inFlight = [String: Task<URL, Error>]()
  private static let lock = NSLock()

  private static func cacheURL(for url: URL) -> URL {
    var hash: UInt64 = 1469598103934665603 // FNV-1a, stable across launches
    for byte in url.absoluteString.utf8 {
      hash ^= UInt64(byte)
      hash = hash &* 1099511628211
    }
    let ext = url.pathExtension.count >= 2 && url.pathExtension.count <= 4 ? url.pathExtension.lowercased() : "mp4"
    return VideoTrimAssets.subdirectory(".remote").appendingPathComponent(String(hash, radix: 16) + "." + ext)
  }

  /// Downloads a remote URL into the cache once and returns the local file URL.
  static func download(_ string: String, onProgress: @escaping (Double) -> Void) async throws -> URL {
    guard let url = URL(string: string), let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
      if let local = VideoTrimAssets.url(from: string) { return local }
      throw trimError("E_INVALID_URI", "Invalid URL: \(string)")
    }
    let target = cacheURL(for: url)
    if FileManager.default.fileExists(atPath: target.path) {
      onProgress(1)
      return target
    }

    lock.lock()
    if let existing = inFlight[target.path] {
      lock.unlock()
      return try await existing.value
    }
    let task = Task<URL, Error> {
      try await withCheckedThrowingContinuation { (cont: CheckedContinuation<URL, Error>) in
        var observation: NSKeyValueObservation?
        let download = URLSession.shared.downloadTask(with: url) { temp, response, error in
          observation?.invalidate()
          if let error = error {
            cont.resume(throwing: trimError("E_DOWNLOAD", error.localizedDescription))
            return
          }
          if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            cont.resume(throwing: trimError("E_DOWNLOAD", "HTTP \(http.statusCode) for \(string)"))
            return
          }
          guard let temp = temp else {
            cont.resume(throwing: trimError("E_DOWNLOAD", "Empty download"))
            return
          }
          do {
            // The temp file is deleted when this handler returns, so move it now.
            try? FileManager.default.removeItem(at: target)
            try FileManager.default.moveItem(at: temp, to: target)
            onProgress(1)
            cont.resume(returning: target)
          } catch {
            cont.resume(throwing: trimError("E_DOWNLOAD", "Could not store download: \(error.localizedDescription)"))
          }
        }
        observation = download.progress.observe(\.fractionCompleted) { progress, _ in
          onProgress(min(1, progress.fractionCompleted))
        }
        download.resume()
      }
    }
    inFlight[target.path] = task
    lock.unlock()

    defer {
      lock.lock()
      inFlight.removeValue(forKey: target.path)
      lock.unlock()
    }
    return try await task.value
  }
}
