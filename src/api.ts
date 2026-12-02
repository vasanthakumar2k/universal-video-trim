import Module from './UniversalVideoTrimModule';
import type {
  DownloadOptions,
  MergeOptions,
  MergeResult,
  MergeSource,
  NativeMergeItem,
  PickedVideo,
  Thumbnail,
  ThumbnailOptions,
  TrimmedFile,
  TrimOptions,
  TrimResult,
  VideoInfo,
} from './UniversalVideoTrim.types';

let counter = 0;
const nextId = (prefix = 'trim') => `${prefix}_${Date.now().toString(36)}_${(counter++).toString(36)}`;

/** A running trim/merge job. `await job.promise` for the result, `job.cancel()` to abort. */
export type TrimJob<T = TrimResult> = {
  id: string;
  promise: Promise<T>;
  cancel: () => Promise<boolean>;
};

export class TrimCanceledError extends Error {
  constructor() {
    super('Trim canceled');
    this.name = 'TrimCanceledError';
  }
}

/** `true` for `http://` and `https://` URIs. */
export function isRemoteUri(uri: string): boolean {
  return /^https?:\/\//i.test(uri);
}

// ---------------------------------------------------------------------------------------------
// Remote URLs → local cache (downloaded once, shared by every call)
// ---------------------------------------------------------------------------------------------

const downloads = new Map<string, Promise<string>>();
const downloadListeners = new Map<string, Set<(p: number) => void>>();

/**
 * Downloads a remote video into the app cache and resolves its local URI.
 * Local URIs are returned unchanged. The same URL is only downloaded once
 * (even when requested many times in parallel).
 */
export function downloadVideo(uri: string, options: DownloadOptions = {}): Promise<string> {
  if (!isRemoteUri(uri)) {
    options.onProgress?.(1);
    return Promise.resolve(uri);
  }
  if (options.onProgress) {
    if (!downloadListeners.has(uri)) downloadListeners.set(uri, new Set());
    downloadListeners.get(uri)!.add(options.onProgress);
  }
  let pending = downloads.get(uri);
  if (!pending) {
    const id = nextId('dl');
    const sub = Module.addListener('onDownloadProgress', (event) => {
      if (event.id === id) downloadListeners.get(uri)?.forEach((fn) => fn(event.progress));
    });
    pending = Module.download(uri, id)
      .catch((e) => {
        downloads.delete(uri); // allow a retry
        throw e;
      })
      .finally(() => {
        sub.remove();
        downloadListeners.delete(uri);
      });
    downloads.set(uri, pending);
  }
  return pending.then((local) => {
    options.onProgress?.(1);
    return local;
  });
}

/** Downloads several sources (deduplicated), reporting combined progress. */
async function downloadAll(uris: string[], onProgress?: (p: number) => void): Promise<Map<string, string>> {
  const unique = [...new Set(uris)];
  const progress = new Map(unique.map((u) => [u, isRemoteUri(u) ? 0 : 1]));
  const report = () => onProgress?.([...progress.values()].reduce((a, b) => a + b, 0) / unique.length);
  const local = await Promise.all(
    unique.map((u) =>
      downloadVideo(u, {
        onProgress: (p) => {
          progress.set(u, p);
          report();
        },
      })
    )
  );
  return new Map(unique.map((u, i) => [u, local[i]]));
}

// ---------------------------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------------------------

function createJob<T>(
  prefix: string,
  remote: boolean,
  onProgress: ((p: number) => void) | undefined,
  run: (ctx: { id: string; downloadProgress: (p: number) => void; checkCanceled: () => void }) => Promise<T>
): TrimJob<T> {
  const id = nextId(prefix);
  let canceled = false;
  // Remote sources: 0-35% download, 35-100% processing.
  const split = remote ? 0.35 : 0;
  const subscription = onProgress
    ? Module.addListener('onTrimProgress', (event) => {
        if (event.id === id) onProgress(split + event.progress * (1 - split));
      })
    : null;

  const promise = run({
    id,
    downloadProgress: (p) => {
      if (split > 0) onProgress?.(p * split);
    },
    checkCanceled: () => {
      if (canceled) throw new TrimCanceledError();
    },
  })
    .catch((e) => {
      // Native / web engines reject with their own "canceled" error; normalize it.
      throw canceled ? new TrimCanceledError() : e;
    })
    .finally(() => subscription?.remove());

  return {
    id,
    promise,
    cancel: async () => {
      canceled = true;
      return Module.cancelTrim(id);
    },
  };
}

function validateRange(startTime: number, endTime: number) {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
    throw new Error('startTime and endTime must be finite numbers (seconds).');
  }
  if (startTime < 0) throw new Error('startTime must be >= 0.');
  if (endTime <= startTime) throw new Error('endTime must be greater than startTime.');
}

/**
 * Starts a trim and returns a cancellable job. Works with local files and
 * remote `http(s)` URLs (downloaded automatically).
 *
 * ```ts
 * const job = startTrim('https://example.com/video.mp4', { startTime: 2.5, endTime: 10 });
 * const result = await job.promise;
 * ```
 */
export function startTrim(uri: string, options: TrimOptions): TrimJob {
  validateRange(options.startTime, options.endTime);
  return createJob('trim', isRemoteUri(uri), options.onProgress, async ({ id, downloadProgress, checkCanceled }) => {
    const local = await downloadVideo(uri, { onProgress: downloadProgress });
    checkCanceled();
    return Module.trim(local, {
      id,
      startTime: options.startTime,
      endTime: options.endTime,
      quality: options.quality ?? 'highest',
      removeAudio: options.removeAudio ?? false,
      saveToGallery: options.saveToGallery ?? false,
      albumName: options.albumName ?? null,
      fileName: options.fileName ?? null,
    });
  });
}

/**
 * Trim a video headlessly (no UI) — just send the timings.
 * Frame-accurate, highest quality by default. Accepts local files and URLs.
 */
export function trim(uri: string, options: TrimOptions): Promise<TrimResult> {
  return startTrim(uri, options).promise;
}

function normalizeSources(sources: MergeSource[]): NativeMergeItem[] {
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new Error('mergeVideos needs at least one source.');
  }
  return sources.map((s, i) => {
    const item = typeof s === 'string' ? { uri: s } : s;
    if (!item?.uri) throw new Error(`Source #${i + 1} has no uri.`);
    const startTime = item.startTime ?? 0;
    const endTime = item.endTime ?? -1;
    if (!Number.isFinite(startTime) || startTime < 0) throw new Error(`Source #${i + 1}: startTime must be >= 0.`);
    if (endTime !== -1 && !(endTime > startTime)) throw new Error(`Source #${i + 1}: endTime must be greater than startTime.`);
    return { uri: item.uri, startTime, endTime };
  });
}

/** Internal: merge with an option to write into the hidden work folder. */
export function startMergeInternal(sources: MergeSource[], options: MergeOptions & { temp?: boolean } = {}): TrimJob<MergeResult> {
  const items = normalizeSources(sources);
  const remote = items.some((i) => isRemoteUri(i.uri));
  return createJob('merge', remote, options.onProgress, async ({ id, downloadProgress, checkCanceled }) => {
    const local = await downloadAll(items.map((i) => i.uri), downloadProgress);
    checkCanceled();
    return Module.merge(
      items.map((i) => ({ ...i, uri: local.get(i.uri)! })),
      {
        id,
        quality: options.quality ?? 'highest',
        removeAudio: options.removeAudio ?? false,
        saveToGallery: options.saveToGallery ?? false,
        albumName: options.albumName ?? null,
        fileName: options.fileName ?? null,
        temp: options.temp ?? false,
      }
    );
  });
}

/** Starts a merge and returns a cancellable job. See {@link mergeVideos}. */
export function startMerge(sources: MergeSource[], options: MergeOptions = {}): TrimJob<MergeResult> {
  return startMergeInternal(sources, options);
}

/**
 * Joins several videos (local files and/or URLs) into **one** video, in order.
 * The same video can be used more than once, and each clip can have its own
 * `startTime` / `endTime`. Clips with different sizes are fitted into the
 * first clip's frame (letterboxed); clips without audio get silence.
 *
 * ```ts
 * await mergeVideos([
 *   'https://example.com/intro.mp4',
 *   { uri: 'https://example.com/main.mp4', startTime: 5, endTime: 12.5 },
 *   'https://example.com/intro.mp4', // same video again
 * ]);
 * ```
 */
export function mergeVideos(sources: MergeSource[], options: MergeOptions = {}): Promise<MergeResult> {
  return startMergeInternal(sources, options).promise;
}

// ---------------------------------------------------------------------------------------------
// Info / thumbnails / picker / gallery / files
// ---------------------------------------------------------------------------------------------

/** Duration, size, resolution, rotation, fps, bitrate and audio presence. Accepts URLs. */
export async function getVideoInfo(uri: string): Promise<VideoInfo> {
  const info = await Module.getVideoInfo(await downloadVideo(uri));
  return { ...info, uri };
}

/** `true` if the file/URL has a readable video track. Never throws. */
export async function isValidVideo(uri: string): Promise<boolean> {
  try {
    return await Module.isValidVideo(await downloadVideo(uri));
  } catch {
    return false;
  }
}

/** Generates JPEG thumbnails (evenly spaced, or at explicit `times`). Accepts URLs. */
export async function getThumbnails(uri: string, options: ThumbnailOptions = {}): Promise<Thumbnail[]> {
  const local = await downloadVideo(uri);
  const width = Math.max(16, Math.round(options.width ?? 160));
  const quality = Math.min(1, Math.max(0.05, options.quality ?? 0.7));
  let times = options.times;
  if (!times) {
    const count = Math.max(1, Math.round(options.count ?? 10));
    const { duration } = await Module.getVideoInfo(local);
    const step = duration / count;
    times = Array.from({ length: count }, (_, i) => Math.min(duration, step * i + step / 2));
  }
  return Module.getThumbnails(local, times, width, quality);
}

/** Opens the system video picker. Resolves `null` when the user cancels. */
export function pickVideo(): Promise<PickedVideo | null> {
  return Module.pickVideo();
}

/**
 * Saves a video to the gallery (Android: Movies/<albumName>, iOS: Photos).
 * On web it downloads the file. Accepts URLs. Resolves the gallery URI.
 */
export async function saveToGallery(uri: string, albumName?: string): Promise<string | null> {
  return Module.saveToGallery(await downloadVideo(uri), albumName ?? null);
}

/** Opens the native share sheet (Web Share API on web, with download fallback). */
export async function shareVideo(uri: string, title?: string): Promise<boolean> {
  return Module.share(await downloadVideo(uri), title ?? null);
}

/** Lists trimmed / merged videos created by this library (newest first). */
export function listFiles(): Promise<TrimmedFile[]> {
  return Module.listFiles();
}

/** Deletes every file created by this library (results, downloads, thumbnails). */
export async function cleanFiles(): Promise<number> {
  downloads.clear();
  return Module.cleanFiles();
}

/** Deletes one trimmed video created by this library. */
export function deleteFile(uri: string): Promise<boolean> {
  return Module.deleteFile(uri);
}

/** Formats seconds as `m:ss.mmm` (or `h:mm:ss.mmm`). */
export function formatTime(seconds: number, withMillis = true): string {
  const safe = Math.max(0, seconds || 0);
  const totalMs = Math.round(safe * 1000);
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const core = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  return withMillis ? `${core}.${String(ms).padStart(3, '0')}` : core;
}
