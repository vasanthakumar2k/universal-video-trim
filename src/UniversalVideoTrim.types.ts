/**
 * Output quality / trimming strategy.
 *
 * | value          | Android (Media3)                                   | iOS (AVFoundation)                    | Web (WebCodecs)                                   |
 * |----------------|----------------------------------------------------|---------------------------------------|---------------------------------------------------|
 * | `highest`      | Smart cut: only the first partial GOP is re-encoded at source bitrate, rest copied bit-for-bit. Frame-accurate. | Re-encode at highest quality. Frame-accurate. | Copies untouched if the cut is on a key frame, otherwise re-encodes at ≥ source bitrate. Frame-accurate. |
 * | `high`         | Full re-encode, ~source bitrate                    | 1080p preset                          | Re-encode, high quality                           |
 * | `medium`       | Full re-encode, ~60% bitrate                       | 720p preset                           | Re-encode, medium quality                         |
 * | `low`          | Full re-encode, ~35% bitrate                       | 540p preset                           | Re-encode, low quality                            |
 * | `passthrough`  | Same as `highest` (already lossless smart cut)     | Stream copy (fast, lossless; start may snap to a key frame in some players) | Stream copy, start snaps to the previous key frame |
 *
 * @default 'highest'
 */
export type TrimQuality = 'highest' | 'high' | 'medium' | 'low' | 'passthrough';

export type TrimOptions = {
  /** Start of the clip in **seconds** (fractions allowed, e.g. `1.533`). */
  startTime: number;
  /** End of the clip in **seconds**. Must be greater than `startTime`. */
  endTime: number;
  /** @default 'highest' */
  quality?: TrimQuality;
  /** Remove the audio track from the output. @default false */
  removeAudio?: boolean;
  /** Also save the trimmed video to the photo gallery / Photos app (web: triggers a download). @default false */
  saveToGallery?: boolean;
  /** Album name used when `saveToGallery` is true (Android only; iOS saves to Recents). */
  albumName?: string;
  /** Output file name without extension. Defaults to `trim_<timestamp>`. */
  fileName?: string;
  /** Called with progress from 0 to 1 while trimming. */
  onProgress?: (progress: number) => void;
};

export type TrimResult = {
  /** URI of the trimmed `.mp4` (`file://` on native, `blob:` on web). */
  uri: string;
  /** Duration of the trimmed clip in seconds. */
  duration: number;
  /** File size in bytes. */
  size: number;
  width: number;
  height: number;
  startTime: number;
  endTime: number;
  /** URI of the saved gallery item, when `saveToGallery` was true. */
  galleryUri?: string | null;
};

export type VideoInfo = {
  uri: string;
  /** Seconds. */
  duration: number;
  /** Display width (rotation already applied). */
  width: number;
  /** Display height (rotation already applied). */
  height: number;
  /** 0, 90, 180 or 270. */
  rotation: number;
  /** Frames per second (0 when unknown). */
  frameRate: number;
  /** Bits per second (0 when unknown). */
  bitrate: number;
  /** Bytes (0 when unknown). */
  size: number;
  mimeType: string | null;
  hasAudio: boolean;
};

export type ThumbnailOptions = {
  /** Number of evenly spaced thumbnails. @default 10 */
  count?: number;
  /** Explicit timestamps in seconds. Overrides `count`. */
  times?: number[];
  /** Max width of each thumbnail in px. @default 160 */
  width?: number;
  /** JPEG quality 0-1. @default 0.7 */
  quality?: number;
};

export type Thumbnail = {
  uri: string;
  time: number;
  width: number;
  height: number;
};

export type PickedVideo = {
  uri: string;
  name: string | null;
  size: number;
  duration: number;
  width: number;
  height: number;
  mimeType: string | null;
};

export type TrimmedFile = {
  uri: string;
  name: string;
  size: number;
  /** Unix ms. */
  createdAt: number;
};

/**
 * One clip of a merge. A plain string means the whole video.
 * The same URI may appear more than once (e.g. to repeat a clip).
 */
export type MergeSource =
  | string
  | {
      uri: string;
      /** Seconds. @default 0 */
      startTime?: number;
      /** Seconds. @default end of the video */
      endTime?: number;
    };

export type MergeOptions = {
  /** @default 'highest' (`passthrough` behaves like `highest` for merges) */
  quality?: TrimQuality;
  removeAudio?: boolean;
  saveToGallery?: boolean;
  albumName?: string;
  fileName?: string;
  /** Called with progress 0-1 (downloading remote URLs + merging). */
  onProgress?: (progress: number) => void;
};

export type MergeResult = {
  uri: string;
  /** Total duration in seconds. */
  duration: number;
  size: number;
  width: number;
  height: number;
  /** Number of clips that were joined. */
  clips: number;
  galleryUri?: string | null;
};

export type DownloadOptions = {
  onProgress?: (progress: number) => void;
};

export type TrimProgressEvent = {
  id: string;
  progress: number;
};

export type UniversalVideoTrimEvents = {
  onTrimProgress: (event: TrimProgressEvent) => void;
  onDownloadProgress: (event: TrimProgressEvent) => void;
};

/** A merge clip as sent over the native bridge (`endTime` -1 = until the end). */
export type NativeMergeItem = {
  uri: string;
  startTime: number;
  endTime: number;
};

export type NativeMergeOptions = {
  id: string;
  quality: TrimQuality;
  removeAudio: boolean;
  saveToGallery: boolean;
  albumName: string | null;
  fileName: string | null;
  /** Write to the hidden work folder (not returned by listFiles). */
  temp: boolean;
};

/** Options sent across the native bridge (no functions). */
export type NativeTrimOptions = {
  id: string;
  startTime: number;
  endTime: number;
  quality: TrimQuality;
  removeAudio: boolean;
  saveToGallery: boolean;
  albumName: string | null;
  fileName: string | null;
};
