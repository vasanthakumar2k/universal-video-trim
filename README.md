# universal-video-trim

**universal-video-trim** is a frame-accurate, high-quality video trimmer for **Android, iOS and Web**, with **zero dependencies**. It is a pure React Native New Architecture library (TurboModule + Fabric view), so the only peers are `react` and `react-native`. You don't need Expo, a video player library, or an ffmpeg binary.

It includes a ready-made trim editor (video preview, thumbnail timeline, draggable handles, ±1-frame stepping) and a **headless API**. There are also helpers to pick a video, save it to the gallery, share it, and manage the trimmed files.

```bash
npm install universal-video-trim
cd ios && pod install
```

- **Zero dependencies.** It has its own native preview player (ExoPlayer on Android, AVPlayer on iOS, `<video>` on web), plus its own MP4 demuxer/muxer and WebCodecs engine on web.
- **Frame-accurate cuts.** The clip starts on the exact frame you choose, not the nearest key frame.
- **No visible quality loss.** Android uses Media3 *smart cut*: only the partial first GOP is re-encoded, and everything else is copied bit-for-bit. iOS and Web re-encode at the source bitrate or higher, and copy losslessly when the cut lands on a key frame.
- Built-in **trim editor UI**: dark and light themes, custom accent colour, custom labels, min/max duration, playback that loops inside the selection
- **Headless API**: send only the timings with `trim(uri, { startTime, endTime })`. Also `getVideoInfo`, `getThumbnails` and `isValidVideo`, with progress and cancel
- **Video URLs**: pass an `https://` link anywhere. It is downloaded once, cached, and then trimmed like a local file
- **Join videos**: `mergeVideos([...])` turns an array of videos or URLs into **one video**. The same video can repeat, and each clip can have its own start/end. The editor also accepts an array
- **Picker, save & share**: `pickVideo`, `saveToGallery`, `shareVideo`
- **File utilities**: `listFiles`, `cleanFiles`, `deleteFile`
- **`VideoPlayer` component**: the editor's preview player, which you can also use in your own screens
- Written in TypeScript. Native code is Kotlin (Media3 Transformer, part of AndroidX) and Swift/Objective-C++ (AVFoundation). The web engine is a built-in MP4 parser/writer on top of WebCodecs.

---

## Contents

- [Setup](#setup)
- [Quick start (editor modal)](#quick-start-editor-modal)
- [Inline editor](#inline-editor)
- [Headless trimming](#headless-trimming)
- [Video player](#video-player)
- [Video URLs](#video-urls)
- [Join videos into one](#join-videos-into-one)
- [Quality modes](#quality-modes)
- [Pick, save & share](#pick-save--share)
- [File utilities](#file-utilities)
- [Web notes & ffmpeg.wasm fallback](#web-notes--ffmpegwasm-fallback)
- [API reference](#api-reference)
- [Editor props](#editor-props)
- [Platform support](#platform-support)

---

## Setup

Requirements: **React Native 0.79+ with the New Architecture** (the default since 0.76). It needs a native build, so it does not work in Expo Go.

1. Install:

   ```bash
   npm install universal-video-trim
   cd ios && pod install
   ```

   Autolinking registers the TurboModule and the player view. Android needs no extra steps.

2. iOS: add the Photos texts to `Info.plist` (used by `pickVideo` / `saveToGallery`):

   ```xml
   <key>NSPhotoLibraryUsageDescription</key>
   <string>Pick videos to trim</string>
   <key>NSPhotoLibraryAddUsageDescription</key>
   <string>Save trimmed videos to your Photos</string>
   ```

3. Rebuild the app (`npx react-native run-android` / `run-ios`).

**Expo (development build / prebuild):** `npx expo install universal-video-trim`. You can add `"universal-video-trim"` to `plugins` in `app.json` to write the Info.plist texts for you. The plugin is optional, and the library itself never imports Expo.

---

## Quick start (editor modal)

```tsx
import { useState } from 'react';
import { Button } from 'react-native';
import { pickVideo, VideoTrimModal } from 'universal-video-trim';

export default function Screen() {
  const [source, setSource] = useState<string | null>(null);

  return (
    <>
      <Button
        title="Pick & trim"
        onPress={async () => {
          const video = await pickVideo();
          if (video) setSource(video.uri);
        }}
      />

      <VideoTrimModal
        visible={!!source}
        source={source}
        maxDuration={60}
        onCancel={() => setSource(null)}
        onSave={(result) => {
          setSource(null);
          console.log(result.uri, result.duration, result.size);
        }}
      />
    </>
  );
}
```

---

## Inline editor

`VideoTrimmer` is the same editor without the modal, so you can put it in any screen:

```tsx
import { VideoTrimmer } from 'universal-video-trim';

<VideoTrimmer
  source={uri}
  theme="light"
  accentColor="#6C5CE7"
  minDuration={1}
  maxDuration={30}
  quality="highest"
  labels={{ title: 'Cut your clip', save: 'Done' }}
  onChange={({ startTime, endTime }) => {}}
  onSave={(result) => {}}
  onCancel={() => {}}
  style={{ flex: 1 }}
/>;
```

The **‹ 1f** and **1f ›** buttons move the handle you touched last by exactly one frame, so you can pick the exact first and last frame.

---

## Headless trimming

```ts
import { trim, startTrim } from 'universal-video-trim';

const result = await trim(uri, {
  startTime: 2.533, // seconds (fractions allowed)
  endTime: 9.1,
  quality: 'highest', // default
  onProgress: (p) => console.log(Math.round(p * 100) + '%'),
});
// result: { uri, duration, size, width, height, startTime, endTime, galleryUri }

// Cancellable version
const job = startTrim(uri, { startTime: 0, endTime: 5 });
setTimeout(() => job.cancel(), 1000);
await job.promise; // rejects when canceled
```

`TrimOptions`:

| option          | type                                   | default     |
| --------------- | -------------------------------------- | ----------- |
| `startTime`     | `number` (seconds)                     | (required)  |
| `endTime`       | `number` (seconds)                     | (required)  |
| `quality`       | `'highest' \| 'high' \| 'medium' \| 'low' \| 'passthrough'` | `'highest'` |
| `removeAudio`   | `boolean`                              | `false`     |
| `saveToGallery` | `boolean`                              | `false`     |
| `albumName`     | `string` (Android album)               | `'Trimmed'` |
| `fileName`      | `string` (without extension)           | `trim_<ms>` |
| `onProgress`    | `(progress: 0..1) => void`             | none        |

---

## Video player

The preview player used by the editor is exported too. It is a native view with frame-exact seeking:

```tsx
import { useRef } from 'react';
import { VideoPlayer, type VideoPlayerHandle } from 'universal-video-trim';

const ref = useRef<VideoPlayerHandle>(null);

<VideoPlayer
  ref={ref}
  source={uri}                 // file://, content://, https://, blob:
  resizeMode="contain"         // or 'cover'
  style={{ width: '100%', aspectRatio: 16 / 9 }}
  onLoad={({ duration, width, height }) => {}}
  onProgress={(currentTime) => {}}
  onPlayingChange={(playing) => {}}
  onEnd={() => {}}
/>;

ref.current?.play();
ref.current?.pause();
ref.current?.seek(2.5); // seconds, exact frame
```

---

## Video URLs

Every function and the editor accept `http(s)://` URLs:

```ts
import { trim, downloadVideo } from 'universal-video-trim';

// Just the timings, no preview:
const clip = await trim('https://example.com/video.mp4', { startTime: 3, endTime: 8.5 });

// Optional: download ahead of time with progress (cached, so later calls are instant)
const local = await downloadVideo('https://example.com/video.mp4', {
  onProgress: (p) => console.log(`${Math.round(p * 100)}%`),
});
```

```tsx
<VideoTrimModal visible source="https://example.com/video.mp4" onSave={...} />
```

- Each URL is downloaded **once** into the app cache, even if you request it many times or in parallel. `cleanFiles()` clears the cache.
- For `trim`, `onProgress` covers the download (0 to 35%) and then the trim (35 to 100%).
- On web, the URL must allow CORS.

---

## Join videos into one

`mergeVideos` plays the clips back to back and produces **one** MP4:

```ts
import { mergeVideos } from 'universal-video-trim';

const result = await mergeVideos(
  [
    'https://example.com/intro.mp4',                        // whole video
    { uri: localFileUri, startTime: 5, endTime: 12.5 },     // only 5s → 12.5s
    'https://example.com/intro.mp4',                        // same video again, works
  ],
  { quality: 'highest', onProgress: (p) => console.log(p) }
);
// result: { uri, duration, size, width, height, clips: 3, galleryUri }
```

- Order is kept. Duplicates are allowed, and each URL is downloaded only once.
- Cut points are frame-accurate.
- Clips with a **different size or orientation** are fitted into the first clip's frame (letterboxed, never stretched).
- Clips **without audio** get silence, so the sound stays in sync.
- `startMerge(...)` returns `{ id, promise, cancel }`.

**Join, then trim in the editor:** pass the array as `source`. The editor joins the clips first (showing progress), then you trim the joined video:

```tsx
<VideoTrimModal
  visible
  source={['https://example.com/a.mp4', 'https://example.com/b.mp4', 'https://example.com/a.mp4']}
  onSave={(result) => {}}
/>
```

---

## Quality modes

| mode                | Android (Media3)                                                                  | iOS (AVFoundation)                                | Web (WebCodecs)                                                             |
| ------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| **`highest`** ✅    | Smart cut: only the first partial GOP is re-encoded (at source bitrate ×1.2), the rest is copied bit-for-bit | Highest-quality re-encode (HEVC sources stay HEVC) | Lossless copy if the cut is on a key frame, otherwise re-encoded at source bitrate ×1.25 |
| `high`              | Re-encode, max 1080p                                                              | 1080p preset                                      | Re-encode, high quality                                                     |
| `medium`            | Re-encode, max 720p                                                               | 720p preset                                       | Re-encode, medium quality                                                   |
| `low`               | Re-encode, max 540p                                                               | 540p preset                                       | Re-encode, low quality                                                      |
| `passthrough`       | Same as `highest`                                                                 | Stream copy (fastest, lossless)                   | Stream copy. The file starts at the previous key frame, and the extra frames are hidden by an edit offset |

All modes except `passthrough` are **frame-accurate**. Output is always MP4. On iOS the result is `.mov` only when the codec can't go into MP4.

---

## Pick, save & share

```ts
import { pickVideo, saveToGallery, shareVideo } from 'universal-video-trim';

const video = await pickVideo(); // null if the user cancels
// { uri, name, size, duration, width, height, mimeType }

await saveToGallery(result.uri, 'My App'); // Android: Movies/My App, iOS: Photos, Web: download
await shareVideo(result.uri); // native share sheet / Web Share API
```

- **Android:** uses the system Photo Picker on Android 13+, and `ACTION_GET_CONTENT` on older versions. Saving needs no permission on Android 10+; on Android 9 and below it asks for `WRITE_EXTERNAL_STORAGE`, which your app must declare (`<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />`).
- **iOS:** uses `PHPickerViewController`, so no permission prompt is needed to pick. Saving asks for *add-only* Photos access.

---

## File utilities

Trimmed files are written to the app cache folder (`<cache>/UniversalVideoTrim/`). On web they are kept in memory as `blob:` URLs.

```ts
import { listFiles, cleanFiles, deleteFile, isValidVideo } from 'universal-video-trim';

await listFiles(); // [{ uri, name, size, createdAt }] newest first
await deleteFile(uri); // true/false. Only deletes files this library created
await cleanFiles(); // number of files removed (also clears thumbnails & picked copies)
await isValidVideo(uri); // true if it has a readable video track. Never throws
```

---

## Web notes & ffmpeg.wasm fallback

On web the trimmer uses **WebCodecs** (Chrome, Edge, Safari 16.4+, Firefox 130+) with a built-in MP4/MOV parser and writer. There's nothing to set up, and no cross-origin headers or WASM download are needed. Input must be MP4/MOV (H.264, HEVC, VP9 or AV1 video; AAC or Opus audio). Output is H.264 MP4, with AAC audio, or Opus when the browser can't encode AAC.

For older browsers, or codecs the browser can't decode, you can plug in any fallback. Here is an ffmpeg.wasm recipe (`npm i @ffmpeg/ffmpeg @ffmpeg/util`):

```ts
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { setWebTrimFallback } from 'universal-video-trim';

const ffmpeg = new FFmpeg();
let report: (p: number) => void = () => {};
ffmpeg.on('progress', ({ progress }) => report(progress));

setWebTrimFallback(async (input, { startTime, endTime, quality, removeAudio, onProgress }) => {
  if (!ffmpeg.loaded) await ffmpeg.load();
  report = onProgress;
  const crf = { highest: '16', passthrough: '16', high: '20', medium: '24', low: '28' }[quality];
  await ffmpeg.writeFile('in', await fetchFile(input));
  await ffmpeg.exec([
    '-ss', String(startTime), '-i', 'in', '-t', String(endTime - startTime),
    '-c:v', 'libx264', '-crf', crf, '-preset', 'medium',
    ...(removeAudio ? ['-an'] : ['-c:a', 'aac', '-b:a', '192k']),
    '-movflags', '+faststart', 'out.mp4',
  ]);
  const data = await ffmpeg.readFile('out.mp4');
  return new Blob([data], { type: 'video/mp4' });
});
```

Remote videos on web must be served with CORS headers. Picked files (`pickVideo()`) always work.

---

## API reference

| function                                | returns                    |
| --------------------------------------- | -------------------------- |
| `trim(uri, options)`                    | `Promise<TrimResult>`      |
| `startTrim(uri, options)`               | `{ id, promise, cancel }`  |
| `mergeVideos(sources, options?)`        | `Promise<MergeResult>`     |
| `startMerge(sources, options?)`         | `{ id, promise, cancel }`  |
| `downloadVideo(url, { onProgress? })`   | `Promise<string>` (local URI) |
| `isRemoteUri(uri)`                      | `boolean`                  |
| `getVideoInfo(uri)`                     | `Promise<VideoInfo>`: `duration, width, height, rotation, frameRate, bitrate, size, mimeType, hasAudio` |
| `getThumbnails(uri, { count?, times?, width?, quality? })` | `Promise<Thumbnail[]>` |
| `isValidVideo(uri)`                     | `Promise<boolean>`         |
| `pickVideo()`                           | `Promise<PickedVideo \| null>` |
| `saveToGallery(uri, albumName?)`        | `Promise<string \| null>` (gallery URI) |
| `shareVideo(uri, title?)`               | `Promise<boolean>`         |
| `listFiles()`                           | `Promise<TrimmedFile[]>`   |
| `cleanFiles()`                          | `Promise<number>`          |
| `deleteFile(uri)`                       | `Promise<boolean>`         |
| `formatTime(seconds, withMillis?)`      | `string` (`1:02.533`)      |
| `setWebTrimFallback(fn \| null)`        | `void` (web only)          |

Supported input URIs: `file://`, absolute paths, `content://` (Android), `ph://` (iOS Photos), `http(s)://`, `blob:` (web).

---

## Editor props

`VideoTrimmer` and `VideoTrimModal` take the same props. The modal also takes `visible`, `closeOnSave`, `safeAreaInsets` and `animationType`.

| prop               | type                                  | default        |
| ------------------ | ------------------------------------- | -------------- |
| `source`           | `string \| MergeSource[]` (URI, URL or clips to join) | (required) |
| `minDuration`      | `number` (s)                          | `0.5`          |
| `maxDuration`      | `number` (s)                          | unlimited      |
| `initialStartTime` | `number` (s)                          | `0`            |
| `initialEndTime`   | `number` (s)                          | the shorter of the video duration and `maxDuration` |
| `quality`          | `TrimQuality`                         | `'highest'`    |
| `removeAudio`      | `boolean`                             | `false`        |
| `saveToGallery`    | `boolean`                             | `false`        |
| `albumName`        | `string`                              | none           |
| `fileName`         | `string`                              | none           |
| `theme`            | `'dark' \| 'light'`                   | `'dark'`       |
| `accentColor`      | `string`                              | `'#FFB800'`    |
| `thumbnailCount`   | `number`                              | `10`           |
| `showFrameStep`    | `boolean`                             | `true`         |
| `showHeader`       | `boolean`                             | `true`         |
| `autoPlay`         | `boolean`                             | `false`        |
| `loop`             | `boolean`                             | `true`         |
| `labels`           | `Partial<TrimmerLabels>`              | English        |
| `onSave`           | `(result: TrimResult) => void`        | none           |
| `onCancel`         | `() => void`                          | none           |
| `onError`          | `(error: Error) => void`              | none           |
| `onChange`         | `({ startTime, endTime }) => void`    | none           |
| `onLoad`           | `(info: VideoInfo) => void`           | none           |
| `style`            | `ViewStyle`                           | none           |

To get exact notch padding in the modal, pass `safeAreaInsets={useSafeAreaInsets()}` from `react-native-safe-area-context`.

---

## Platform support

| platform | minimum                          | engine                                   |
| -------- | -------------------------------- | ---------------------------------------- |
| Android  | API 24 (Android 7.0)             | AndroidX Media3 Transformer + ExoPlayer 1.11 |
| iOS      | 15.1                             | AVFoundation `AVAssetExportSession`, `AVPlayer` |
| Web      | Any browser with WebCodecs, or with `setWebTrimFallback` | Built-in MP4 demuxer/muxer + WebCodecs |

You can pin a different Media3 version from your app's `android/build.gradle`: `ext.universalVideoTrimMedia3Version = "1.12.0"`.

React Native New Architecture is required (TurboModule + Fabric). The old architecture is not supported.

## License

MIT
#   u n i v e r s a l - v i d e o - t r i m  
 