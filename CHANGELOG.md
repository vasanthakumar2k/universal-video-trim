# Changelog

## 1.0.1

- Docs: added a Version support table (React, React Native, Node, npm, nvm, JDK, Gradle, SDK, Media3, iOS and Xcode minimum and maximum versions).

## 1.0.0 (2026-12-02)

**Zero dependencies.** The only peers are `react` and `react-native`.

- Rewritten as a pure React Native **New Architecture** library: a codegen **TurboModule** (`UniversalVideoTrim`) and a **Fabric** view (`UniversalVideoTrimPlayerView`). Expo and `expo-modules-core` are no longer needed, and installing is just `npm install` + `pod install`.
- Removed the `expo-video` peer. The editor now uses the library's own preview player: ExoPlayer on Android, AVPlayer on iOS, `<video>` on web. Seeks are frame-exact.
- New **`VideoPlayer`** component (`play()`, `pause()`, `seek(t)`, `onLoad`, `onProgress`, `onPlayingChange`, `onEnd`, `onError`).
- Web: removed `mediabunny`. It is replaced by a built-in MP4/MOV demuxer and muxer plus a WebCodecs engine. Copies are lossless when the cut is on a key frame, re-encodes are frame-accurate, and `passthrough` uses edit lists. Merge resamples audio to 48 kHz AAC (or Opus).
- Trimming speed and quality are unchanged: Media3 smart cut on Android, AVAssetExportSession on iOS, and hardware WebCodecs on web.
- iOS minimum lowered to 15.1, matching React Native.
- **Breaking:** requires the New Architecture (RN 0.79+). The Android package moved to `com.universalvideotrim`.

## 0.2.0 (2026-12-02)

- **Video URLs everywhere**: `http(s)` sources are downloaded once into the cache (deduplicated, with progress) and then trimmed like local files. New `downloadVideo()` and `isRemoteUri()`.
- **`mergeVideos()` / `startMerge()`**: join an array of videos or URLs into one MP4. Duplicates are allowed, each clip can have its own start/end, cuts are frame-accurate, mixed sizes are letterboxed, and silent clips get silence. Implemented with Media3 Composition (Android), AVMutableComposition (iOS) and WebCodecs (Web).
- The editor `source` now accepts a URL or an **array of clips**. It joins them first, showing download/join progress.
- New labels: `downloading`, `joining`.
- `TrimCanceledError` is thrown when a job is canceled before it starts.
- Fix: the Android manifest no longer declares `WRITE_EXTERNAL_STORAGE`, which clashed with expo-file-system.
- Fix: the video preview no longer overflows on web.

## 0.1.0 (2026-12-02)

First release.

- Frame-accurate trimming on Android (Media3 smart cut), iOS (AVFoundation) and Web (WebCodecs via mediabunny)
- Quality modes: `highest` (default), `high`, `medium`, `low`, `passthrough`
- `VideoTrimmer` and `VideoTrimModal` editor UI: thumbnail timeline, draggable handles, ±1-frame stepping, dark/light themes
- Headless API: `trim`, `startTrim` (cancellable), `getVideoInfo`, `getThumbnails`, `isValidVideo`
- `pickVideo`, `saveToGallery`, `shareVideo`
- File utilities: `listFiles`, `cleanFiles`, `deleteFile`
- `setWebTrimFallback` for browsers without WebCodecs (ffmpeg.wasm recipe in the README)
- Expo config plugin for the iOS Photos permission texts
