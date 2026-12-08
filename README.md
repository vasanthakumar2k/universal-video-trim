<p align="center">
  <img src="https://raw.githubusercontent.com/vasanthakumar2k/universal-video-trim/main/docs/demo.gif" alt="universal-video-trim demo: drag the handles, step one frame, play, save" width="300" />
</p>

# universal-video-trim

**Frame-accurate video trimming for React Native (Android, iOS) and Web, with zero dependencies.** It gives you a ready-made trim editor, a headless trim API, video URLs, joining many clips into one video, a native video player, a picker, save to gallery, share, and file utilities.

[GitHub](https://github.com/vasanthakumar2k/universal-video-trim) · [Report an issue](https://github.com/vasanthakumar2k/universal-video-trim/issues) · [npm](https://www.npmjs.com/package/universal-video-trim)

```bash
npm install universal-video-trim
cd ios && pod install
```

- ✂️ **Frame-accurate cuts.** The clip starts on the exact frame you choose, not the nearest key frame.
- 💎 **No visible quality loss.** Android uses Media3 *smart cut*, so only the first partial GOP is re-encoded and the rest is copied bit-for-bit. iOS and Web keep at least the source bitrate.
- 🎬 **Trim editor UI**: video preview, thumbnail timeline, draggable handles, ±1-frame buttons, dark and light themes
- ⏱️ **Headless trim**: send only `startTime` / `endTime`, with no UI, plus progress and cancel
- 🌐 **Video URLs**: pass an `https://` link anywhere. It is downloaded once and cached.
- 🔗 **Join videos**: an array of videos or URLs becomes **one video**. The same video can be added twice.
- ▶️ **`VideoPlayer`** component: a native preview player with frame-exact seeking
- 📂 **Picker, save & share** + **file utilities** (`listFiles`, `cleanFiles`, `deleteFile`, `isValidVideo`)
- 📦 **Zero dependencies.** It is a pure React Native New Architecture library (TurboModule + Fabric). You don't need Expo, a video library or ffmpeg.
- 🟦 TypeScript types are included

| Platform | Trim engine | Preview player |
|---|---|---|
| 🤖 Android | AndroidX Media3 Transformer (smart cut) | ExoPlayer |
| 🍎 iOS | AVFoundation `AVAssetExportSession` | AVPlayer |
| 🌐 Web | Built-in MP4 reader/writer + WebCodecs | `<video>` |

![Options reference 1: editor UI](https://raw.githubusercontent.com/vasanthakumar2k/universal-video-trim/main/docs/reference-1.png)
![Options reference 2: headless API](https://raw.githubusercontent.com/vasanthakumar2k/universal-video-trim/main/docs/reference-2.png)

---

## Contents

[Install](#install) · [Version support](#version-support) · [Step-by-step guide](#step-by-step-guide) · [Full example screen](#full-example-screen) · [Quick start](#quick-start-editor-modal) · [Inline editor](#inline-editor) · [Headless trim](#headless-trim-timings-only) · [Video URLs](#video-urls) · [Join videos](#join-videos-into-one) · [Video player](#video-player) · [Quality modes](#quality-modes) · [Pick, save & share](#pick-save--share) · [File utilities](#file-utilities) · [Web](#web) · [API](#api) · [Editor props](#editor-props) · [Platform support](#platform-support) · [Good to know](#good-to-know)

---

## Install

```bash
npm install universal-video-trim
cd ios && pod install
```

Requires **React Native 0.79+ with the New Architecture**, which has been the default since 0.76. Autolinking sets up everything on Android. Rebuild the app after installing. It does not work in Expo Go.

### iOS permissions

Add these to `ios/<App>/Info.plist` (used by `pickVideo` and `saveToGallery`):

```xml
<key>NSPhotoLibraryUsageDescription</key>
<string>Pick videos to trim</string>
<key>NSPhotoLibraryAddUsageDescription</key>
<string>Save trimmed videos to your Photos</string>
```

### Expo (development build)

```bash
npx expo install universal-video-trim
```

You can optionally add the plugin to `app.json` to write the iOS permission texts for you:

```json
{
  "expo": {
    "plugins": [
      ["universal-video-trim", { "photosPermission": "Pick videos to trim", "savePhotosPermission": "Save trimmed videos" }]
    ]
  }
}
```

---

## Version support

This package has native code (Android and iOS) and needs the React Native New Architecture. Minimum = oldest setup that works. Maximum = the setup it is built and tested with.

| Tool / Platform | Minimum (basic support) | Maximum (latest tested) |
| --- | --- | --- |
| React | 19.0.0 (as shipped with RN 0.79) | 19.3.0 |
| React Native | 0.79.0 (New Architecture required) | 0.88.1 |
| Node.js | 18 LTS | 22.13+ (RN 0.88 requires `^22.13.0 \|\| ^24.3.0 \|\| >=26.0.0`) |
| npm | 9.x | 10.9+ (bundled with Node 22.13) |
| nvm (Node Version Manager) | any — e.g. `nvm install 18` | any — `nvm install 22.13.0` or newer |
| Expo (optional, development build only) | SDK 53 (RN 0.79); not Expo Go | latest SDK that ships the RN versions above |
| TypeScript (optional) | 5.0 | 6.0.3 |
| JDK | 17 | 17 |
| Gradle | 8.13 (RN 0.79) | 9.4.1 |
| Android Gradle Plugin | 8.8.x (RN 0.79) | 9.2.1 |
| Kotlin | 2.0.x (RN 0.79) | 2.2.0 |
| Android `minSdkVersion` | 24 | 24 |
| Android `compileSdkVersion` / `targetSdkVersion` | 35 / 35 (RN 0.79) | 37 / 36 |
| AndroidX Media3 | 1.11.1 (default, overridable with `universalVideoTrimMedia3Version`) | 1.11.1 |
| iOS deployment target | 15.1 | 15.1 |
| Swift | 5.9 | 5.9 or newer |
| Xcode | 16.1 | 16.1 or newer |
| CocoaPods | 1.15 | latest |
| Web browsers (WebCodecs) | Chrome / Edge 94+, Safari 16.4+, Firefox 130+ | latest |

Use nvm to switch Node versions per project:

```sh
nvm install 22.13.0
nvm use 22.13.0
node -v && npm -v
```

> The React Native, Node, Gradle, SDK and Xcode maximums are read from React Native 0.88.1. The package's own limits are the minSdk 24, iOS 15.1, JDK 17, Swift 5.9 and Media3 values. For the exact numbers for your RN version, check the [React Native Upgrade Helper](https://react-native-community.github.io/upgrade-helper/).

---

## Step-by-step guide

<p align="center">
  <img src="https://raw.githubusercontent.com/vasanthakumar2k/universal-video-trim/main/docs/demo.gif" alt="Editor flow" width="260" />
</p>

### Step 1: install and rebuild

```bash
npm install universal-video-trim
cd ios && pod install && cd ..
npx react-native run-android   # or run-ios
```

On iOS, add the two Photos texts to `Info.plist` (see [iOS permissions](#ios-permissions)).

### Step 2: get a video

Use the picker, a file you already have, or a URL:

```ts
import { pickVideo } from 'universal-video-trim';

const video = await pickVideo(); // null when the user cancels
if (!video) return;
console.log(video.uri, video.duration, video.width, video.height);

// or: const uri = 'https://example.com/video.mp4';  (downloaded and cached automatically)
```

### Step 3: open the editor

```tsx
<VideoTrimModal
  visible={!!uri}
  source={uri}
  maxDuration={30}       // optional limit
  onCancel={() => setUri(null)}
  onSave={(result) => {
    setUri(null);
    setTrimmed(result);  // { uri, duration, size, width, height, startTime, endTime }
  }}
/>
```

What the user can do in the editor:

1. **Drag the left / right handles** on the thumbnail strip to pick the start and end.
2. **Tap ‹ 1f / 1f ›** to move the last-touched handle by exactly one frame.
3. **Tap the video** to play. Playback loops inside the selection.
4. **Tap Save.** A progress bar appears with a Cancel button, then `onSave` gets the new file.

### Step 4: use the result

```tsx
import { saveToGallery, shareVideo, VideoPlayer } from 'universal-video-trim';

<VideoPlayer source={trimmed.uri} style={{ width: '100%', aspectRatio: 16 / 9 }} />;

await saveToGallery(trimmed.uri, 'My App'); // Photos / Movies/My App
await shareVideo(trimmed.uri);              // share sheet
```

Or upload it with `fetch` / `FormData` using `trimmed.uri`.

### Step 5: trim without the editor (timings only)

```ts
import { startTrim } from 'universal-video-trim';

const job = startTrim(uri, {
  startTime: 3,
  endTime: 8.5,
  onProgress: (p) => setProgress(p), // 0..1
});
// job.cancel() to stop
const result = await job.promise;
```

### Step 6: join clips into one video

```ts
import { mergeVideos } from 'universal-video-trim';

const joined = await mergeVideos([
  'https://example.com/a.mp4',
  { uri: localUri, startTime: 2, endTime: 6 },
  'https://example.com/a.mp4', // the same video again is fine
]);
```

You can also pass that array as the editor's `source`. It joins the clips first, then lets the user trim the result.

### Step 7: clean up

```ts
import { listFiles, deleteFile, cleanFiles } from 'universal-video-trim';

const files = await listFiles(); // everything this library created
await deleteFile(files[0].uri);
await cleanFiles();              // remove all (trims, thumbnails, downloads)
```

### Step 8: handle errors

Every promise rejects with an `Error`. A canceled job rejects with `TrimCanceledError`:

```ts
import { TrimCanceledError } from 'universal-video-trim';

try {
  await job.promise;
} catch (e) {
  if (e instanceof TrimCanceledError) return; // user canceled
  Alert.alert('Trim failed', String(e));
}
```

Use `isValidVideo(uri)` first if the file comes from an unknown source. It never throws.

---

## Full example screen

A complete screen that picks a video, trims it in the editor, shows the result, and saves or shares it:

```tsx
import { useState } from 'react';
import { Alert, Button, Text, View } from 'react-native';
import {
  pickVideo,
  saveToGallery,
  shareVideo,
  VideoPlayer,
  VideoTrimModal,
  type TrimResult,
} from 'universal-video-trim';

export default function TrimScreen() {
  const [source, setSource] = useState<string | null>(null);
  const [result, setResult] = useState<TrimResult | null>(null);

  const pick = async () => {
    const video = await pickVideo();
    if (video) setSource(video.uri);
  };

  return (
    <View style={{ flex: 1, padding: 16, gap: 12 }}>
      <Button title="Pick a video" onPress={pick} />
      <Button title="Trim a URL" onPress={() => setSource('https://example.com/video.mp4')} />

      {result && (
        <>
          <VideoPlayer source={result.uri} style={{ width: '100%', aspectRatio: 16 / 9 }} />
          <Text>
            {result.duration.toFixed(2)}s · {result.width}×{result.height} · {(result.size / 1e6).toFixed(1)} MB
          </Text>
          <Button title="Save to gallery" onPress={() => saveToGallery(result.uri).then(() => Alert.alert('Saved'))} />
          <Button title="Share" onPress={() => shareVideo(result.uri)} />
        </>
      )}

      <VideoTrimModal
        visible={!!source}
        source={source}
        maxDuration={60}
        theme="dark"
        accentColor="#FFB800"
        onCancel={() => setSource(null)}
        onError={(e) => Alert.alert('Error', e.message)}
        onSave={(r) => {
          setSource(null);
          setResult(r);
        }}
      />
    </View>
  );
}
```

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
  labels={{ title: 'Cut your clip', save: 'Done' }}
  onChange={({ startTime, endTime }) => {}}
  onSave={(result) => {}}
  onCancel={() => {}}
  style={{ flex: 1 }}
/>;
```

The **‹ 1f** and **1f ›** buttons move the handle you touched last by exactly one frame.

---

## Headless trim (timings only)

You don't need the preview. Send the timings and get the cut video back:

```ts
import { trim, startTrim } from 'universal-video-trim';

const result = await trim(uri, {
  startTime: 2.533, // seconds, fractions allowed
  endTime: 9.1,
  quality: 'highest', // default
  onProgress: (p) => console.log(Math.round(p * 100) + '%'),
});
// { uri, duration, size, width, height, startTime, endTime, galleryUri }

// Cancellable
const job = startTrim(uri, { startTime: 0, endTime: 5 });
job.cancel();
await job.promise; // rejects with TrimCanceledError
```

| option          | type                                                        | default     |
| --------------- | ----------------------------------------------------------- | ----------- |
| `startTime`     | `number` (seconds)                                          | required    |
| `endTime`       | `number` (seconds)                                          | required    |
| `quality`       | `'highest' \| 'high' \| 'medium' \| 'low' \| 'passthrough'` | `'highest'` |
| `removeAudio`   | `boolean`                                                   | `false`     |
| `saveToGallery` | `boolean`                                                   | `false`     |
| `albumName`     | `string` (Android album)                                    | `'Trimmed'` |
| `fileName`      | `string` (without extension)                                | `trim_<ms>` |
| `onProgress`    | `(progress: 0..1) => void`                                  | none        |

---

## Video URLs

Every function and the editor accept `http(s)://` URLs:

```ts
import { trim, downloadVideo } from 'universal-video-trim';

const clip = await trim('https://example.com/video.mp4', { startTime: 3, endTime: 8.5 });

// Optional: download ahead of time with progress (cached, so later calls are instant)
const local = await downloadVideo('https://example.com/video.mp4', {
  onProgress: (p) => console.log(`${Math.round(p * 100)}%`),
});
```

```tsx
<VideoTrimModal visible source="https://example.com/video.mp4" onSave={...} />
```

- Each URL is downloaded **once**, even when you ask for it many times or in parallel. `cleanFiles()` clears the cache.
- For `trim`, `onProgress` covers the download (0 to 35%) and then the trim (35 to 100%).

---

## Join videos into one

`mergeVideos` plays the clips back to back and produces **one** MP4:

```ts
import { mergeVideos } from 'universal-video-trim';

const result = await mergeVideos(
  [
    'https://example.com/intro.mp4',                     // whole video
    { uri: localFileUri, startTime: 5, endTime: 12.5 },  // only 5s → 12.5s
    'https://example.com/intro.mp4',                     // same video again: works
  ],
  { quality: 'highest', onProgress: (p) => console.log(p) }
);
// { uri, duration, size, width, height, clips: 3, galleryUri }
```

- The order is kept, and duplicates are allowed. Each URL is downloaded only once.
- Clips with a **different size or orientation** are fitted into the first clip's frame. They are letterboxed, never stretched.
- Clips **without audio** get silence, so the sound stays in sync.
- `startMerge(...)` returns `{ id, promise, cancel }`.

To join and then trim in the editor, pass the array as `source`:

```tsx
<VideoTrimModal visible source={['https://example.com/a.mp4', 'https://example.com/b.mp4']} onSave={...} />
```

---

## Video player

The editor's preview player is exported too. It is a native view with frame-exact seeking:

```tsx
import { useRef } from 'react';
import { VideoPlayer, type VideoPlayerHandle } from 'universal-video-trim';

const ref = useRef<VideoPlayerHandle>(null);

<VideoPlayer
  ref={ref}
  source={uri}            // file://, content://, https://, blob:
  resizeMode="contain"    // or 'cover'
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

## Quality modes

| mode            | Android                                                                                 | iOS                                     | Web                                                                       |
| --------------- | --------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------- |
| **`highest`** ✅ | Smart cut: only the first partial GOP is re-encoded, the rest is copied bit-for-bit | Highest-quality export (HEVC stays HEVC) | Lossless copy if the cut is on a key frame, otherwise re-encoded at source bitrate ×1.25 |
| `high`          | Re-encode, max 1080p                                                                    | 1080p preset                            | Re-encode, max 1080p                                                      |
| `medium`        | Re-encode, max 720p                                                                     | 720p preset                             | Re-encode, max 720p                                                       |
| `low`           | Re-encode, max 540p                                                                     | 540p preset                             | Re-encode, max 540p                                                       |
| `passthrough`   | Same as `highest`                                                                       | Stream copy (fastest, lossless)         | Stream copy, with an edit list hiding the frames before the cut           |

All modes except `passthrough` are **frame-accurate**, and the output is MP4. On iOS the output is `.mov` only when the codec can't go into MP4.

---

## Pick, save & share

```ts
import { pickVideo, saveToGallery, shareVideo } from 'universal-video-trim';

const video = await pickVideo(); // null if the user cancels
// { uri, name, size, duration, width, height, mimeType }

await saveToGallery(result.uri, 'My App'); // Android: Movies/My App · iOS: Photos · Web: download
await shareVideo(result.uri);              // native share sheet · Web Share API
```

- **Android:** picking uses the system Photo Picker on Android 13+ and `ACTION_GET_CONTENT` on older versions. Saving needs no permission on Android 10+. On Android 9 and below, declare `<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />`.
- **iOS:** picking uses `PHPickerViewController`, with no permission prompt. Saving asks for *add-only* Photos access.

---

## File utilities

Trimmed files go to `<cache>/UniversalVideoTrim/` (on web they are kept in memory as `blob:` URLs).

```ts
import { listFiles, cleanFiles, deleteFile, isValidVideo } from 'universal-video-trim';

await listFiles();       // [{ uri, name, size, createdAt }] newest first
await deleteFile(uri);   // true / false. Only deletes files this library created
await cleanFiles();      // number of files removed (also clears thumbnails, picks, downloads)
await isValidVideo(uri); // true if it has a readable video track. Never throws
```

---

## Web

The web version uses **WebCodecs** (Chrome, Edge, Safari 16.4+, Firefox 130+) with a built-in MP4/MOV reader and writer. It needs no WASM download and no special headers.

- Input: MP4 / MOV (H.264, HEVC, VP9, AV1 video; AAC, Opus audio)
- Output: MP4 (H.264, with AAC audio, or Opus when the browser has no AAC encoder)
- Remote URLs must allow CORS. Picked files always work.

For older browsers you can plug in a fallback, such as ffmpeg.wasm (`npm i @ffmpeg/ffmpeg @ffmpeg/util`):

```ts
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { setWebTrimFallback } from 'universal-video-trim';

const ffmpeg = new FFmpeg();

setWebTrimFallback(async (input, { startTime, endTime, removeAudio, onProgress }) => {
  if (!ffmpeg.loaded) await ffmpeg.load();
  ffmpeg.on('progress', ({ progress }) => onProgress(progress));
  await ffmpeg.writeFile('in', await fetchFile(input));
  await ffmpeg.exec([
    '-ss', String(startTime), '-i', 'in', '-t', String(endTime - startTime),
    '-c:v', 'libx264', '-crf', '18',
    ...(removeAudio ? ['-an'] : ['-c:a', 'aac']),
    '-movflags', '+faststart', 'out.mp4',
  ]);
  return new Blob([await ffmpeg.readFile('out.mp4')], { type: 'video/mp4' });
});
```

---

## API

| function                                                    | returns                                  |
| ----------------------------------------------------------- | ---------------------------------------- |
| `trim(uri, options)`                                        | `Promise<TrimResult>`                    |
| `startTrim(uri, options)`                                   | `{ id, promise, cancel }`                |
| `mergeVideos(sources, options?)`                            | `Promise<MergeResult>`                   |
| `startMerge(sources, options?)`                             | `{ id, promise, cancel }`                |
| `downloadVideo(url, { onProgress? })`                       | `Promise<string>` (local URI)            |
| `isRemoteUri(uri)`                                          | `boolean`                                |
| `getVideoInfo(uri)`                                         | `Promise<VideoInfo>`: `duration, width, height, rotation, frameRate, bitrate, size, mimeType, hasAudio` |
| `getThumbnails(uri, { count?, times?, width?, quality? })`  | `Promise<Thumbnail[]>`                   |
| `isValidVideo(uri)`                                         | `Promise<boolean>`                       |
| `pickVideo()`                                               | `Promise<PickedVideo \| null>`           |
| `saveToGallery(uri, albumName?)`                            | `Promise<string \| null>`                |
| `shareVideo(uri, title?)`                                   | `Promise<boolean>`                       |
| `listFiles()`                                               | `Promise<TrimmedFile[]>`                 |
| `cleanFiles()`                                              | `Promise<number>`                        |
| `deleteFile(uri)`                                           | `Promise<boolean>`                       |
| `formatTime(seconds, withMillis?)`                          | `string` (`1:02.533`)                    |
| `setWebTrimFallback(fn \| null)`                            | `void` (web only)                        |

Components: `VideoTrimModal`, `VideoTrimmer`, `VideoPlayer`.

Supported URIs: `file://`, absolute paths, `content://` (Android), `ph://` (iOS Photos), `http(s)://`, and `blob:` (web).

---

## Editor props

`VideoTrimmer` and `VideoTrimModal` take the same props. The modal also takes `visible`, `closeOnSave`, `safeAreaInsets` and `animationType`.

| prop               | type                                                  | default        |
| ------------------ | ----------------------------------------------------- | -------------- |
| `source`           | `string \| MergeSource[]` (URI, URL or clips to join) | required       |
| `minDuration`      | `number` (s)                                          | `0.5`          |
| `maxDuration`      | `number` (s)                                          | unlimited      |
| `initialStartTime` | `number` (s)                                          | `0`            |
| `initialEndTime`   | `number` (s)                                          | min(duration, maxDuration) |
| `quality`          | `TrimQuality`                                         | `'highest'`    |
| `removeAudio`      | `boolean`                                             | `false`        |
| `saveToGallery`    | `boolean`                                             | `false`        |
| `albumName`        | `string`                                              | none           |
| `fileName`         | `string`                                              | none           |
| `theme`            | `'dark' \| 'light'`                                   | `'dark'`       |
| `accentColor`      | `string`                                              | `'#FFB800'`    |
| `thumbnailCount`   | `number`                                              | `10`           |
| `showFrameStep`    | `boolean`                                             | `true`         |
| `showHeader`       | `boolean`                                             | `true`         |
| `autoPlay`         | `boolean`                                             | `false`        |
| `loop`             | `boolean`                                             | `true`         |
| `labels`           | `Partial<TrimmerLabels>`                              | English        |
| `onSave`           | `(result: TrimResult) => void`                        | none           |
| `onCancel`         | `() => void`                                          | none           |
| `onError`          | `(error: Error) => void`                              | none           |
| `onChange`         | `({ startTime, endTime }) => void`                    | none           |
| `onLoad`           | `(info: VideoInfo) => void`                           | none           |
| `style`            | `ViewStyle`                                           | none           |

For exact notch padding in the modal, pass `safeAreaInsets={useSafeAreaInsets()}` from `react-native-safe-area-context`.

---

## Platform support

| platform | minimum                         | engine                                          |
| -------- | ------------------------------- | ----------------------------------------------- |
| Android  | API 24 (Android 7.0)            | Media3 Transformer + ExoPlayer 1.11             |
| iOS      | 15.1                            | AVFoundation (`AVAssetExportSession`, `AVPlayer`) |
| Web      | Any browser with WebCodecs, or one with `setWebTrimFallback` set | Built-in MP4 reader/writer + WebCodecs |

To use a different Media3 version, set it in your app's `android/build.gradle`: `ext.universalVideoTrimMedia3Version = "1.12.0"`.

---

## Good to know

- The **New Architecture** is required (TurboModule + Fabric). The old architecture is not supported.
- Trimmed files live in the app **cache** folder. Copy them, or use `saveToGallery`, if you need to keep them.
- Each `startTrim` / `startMerge` job can be canceled. A canceled job rejects with `TrimCanceledError`.
- Upgrading from 0.x: remove `expo-video` and `expo-modules-core` if nothing else uses them. See the [CHANGELOG](https://github.com/vasanthakumar2k/universal-video-trim/blob/main/CHANGELOG.md).

## Contributing

Issues and pull requests are welcome on [GitHub](https://github.com/vasanthakumar2k/universal-video-trim).

## License

MIT © vasanthakumar2k
