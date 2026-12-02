import type { Subscription, UniversalVideoTrimModuleType } from './moduleTypes';
import type {
  MergeResult,
  NativeMergeItem,
  NativeMergeOptions,
  NativeTrimOptions,
  PickedVideo,
  Thumbnail,
  TrimmedFile,
  TrimProgressEvent,
  TrimResult,
  VideoInfo,
} from './UniversalVideoTrim.types';
import {
  audioTrackOf,
  CanceledError,
  displaySize,
  hasWebCodecs,
  mergeVideos,
  openMovie,
  trackFrameRate,
  trimVideo,
  videoTrackOf,
  type EngineResult,
} from './web/engine';
import { getWebTrimFallback } from './webFallback';

type EventName = 'onTrimProgress' | 'onDownloadProgress';
type StoredFile = { blob: Blob; name: string; createdAt: number };

/** Trimmed / merged outputs, keyed by their blob: URL (listed by listFiles). */
const trimmedFiles = new Map<string, StoredFile>();
/** Picked files, downloaded URLs and temp merges, so we never re-fetch them. Not listed. */
const pickedFiles = new Map<string, Blob>();
const canceledIds = new Set<string>();
const listeners: Record<EventName, Set<(e: TrimProgressEvent) => void>> = {
  onTrimProgress: new Set(),
  onDownloadProgress: new Set(),
};

function emit(event: EventName, payload: TrimProgressEvent) {
  listeners[event].forEach((l) => {
    try {
      l(payload);
    } catch (e) {
      console.error(e);
    }
  });
}

async function loadBlob(uri: string): Promise<Blob> {
  const known = pickedFiles.get(uri) ?? trimmedFiles.get(uri)?.blob;
  if (known) return known;
  const response = await fetch(uri);
  if (!response.ok) throw new Error(`Could not load video (${response.status}): ${uri}`);
  const blob = await response.blob();
  pickedFiles.set(uri, blob);
  return blob;
}

/** Object URLs created for non-blob sources, so each file is fetched and wrapped once. */
const objectUrls = new Map<string, string>();

async function localObjectUrl(uri: string): Promise<string> {
  if (uri.startsWith('blob:')) return uri;
  let local = objectUrls.get(uri);
  if (!local) {
    const blob = await loadBlob(uri);
    local = URL.createObjectURL(blob);
    pickedFiles.set(local, blob);
    objectUrls.set(uri, local);
  }
  return local;
}

function nameFor(fileName: string | null | undefined): string {
  const base = (fileName || `trim_${Date.now()}`).replace(/[\\/:*?"<>|]/g, '_');
  return base.toLowerCase().endsWith('.mp4') ? base : `${base}.mp4`;
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Video-element based metadata, used for files the MP4 parser can't read (e.g. WebM). */
function probeWithVideoElement(uri: string): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const done = () => {
      video.removeAttribute('src');
      video.load();
    };
    video.onloadedmetadata = () => {
      const result = { duration: video.duration, width: video.videoWidth, height: video.videoHeight };
      done();
      resolve(result);
    };
    video.onerror = () => {
      done();
      reject(new Error('The browser cannot read this video.'));
    };
    video.src = uri;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', quality)
  );
}

async function thumbnails(uri: string, times: number[], width: number, quality: number): Promise<Thumbnail[]> {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.src = uri;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('The browser cannot read this video.'));
    });
    const scale = Math.min(1, width / (video.videoWidth || width));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d')!;
    const out: Thumbnail[] = [];
    for (const time of times) {
      const target = Math.min(Math.max(0, time), Math.max(0, video.duration - 0.001));
      if (Math.abs(video.currentTime - target) > 1e-3 || out.length === 0) {
        await new Promise<void>((resolve) => {
          video.onseeked = () => resolve();
          video.currentTime = target;
        });
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await canvasToBlob(canvas, quality);
      out.push({ uri: URL.createObjectURL(blob), time, width: canvas.width, height: canvas.height });
    }
    return out;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

function hooksFor(id: string) {
  return {
    onProgress: (progress: number) => emit('onTrimProgress', { id, progress: Math.max(0, Math.min(1, progress)) }),
    isCanceled: () => canceledIds.has(id),
  };
}

function rethrow(e: unknown): never {
  if (e instanceof CanceledError) throw new Error('Trim canceled');
  throw e;
}

const UniversalVideoTrimWeb: UniversalVideoTrimModuleType = {
  async download(url: string, id: string): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not download video (${response.status}): ${url}`);
    const total = Number(response.headers.get('content-length')) || 0;
    let blob: Blob;
    if (response.body && total > 0) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        emit('onDownloadProgress', { id, progress: Math.min(1, received / total) });
      }
      blob = new Blob(chunks as BlobPart[], { type: response.headers.get('content-type') || 'video/mp4' });
    } else {
      blob = await response.blob();
    }
    const local = URL.createObjectURL(blob);
    pickedFiles.set(local, blob);
    emit('onDownloadProgress', { id, progress: 1 });
    return local;
  },

  async merge(items: NativeMergeItem[], options: NativeMergeOptions): Promise<MergeResult> {
    const { id } = options;
    canceledIds.delete(id);
    const hooks = hooksFor(id);
    const blobs = await Promise.all(items.map((i) => loadBlob(i.uri)));
    const merged = await mergeVideos(blobs, items, options, hooks).catch(rethrow);
    const name = nameFor(options.fileName ?? `merge_${Date.now()}`);
    const file = new File([merged.blob], name, { type: 'video/mp4' });
    const uri = URL.createObjectURL(file);
    if (options.temp) pickedFiles.set(uri, file);
    else trimmedFiles.set(uri, { blob: file, name, createdAt: Date.now() });
    hooks.onProgress(1);
    if (options.saveToGallery) downloadBlob(file, name);
    return {
      uri,
      duration: merged.duration,
      size: file.size,
      width: merged.width,
      height: merged.height,
      clips: items.length,
      galleryUri: options.saveToGallery ? uri : null,
    };
  },

  async trim(uri: string, options: NativeTrimOptions): Promise<TrimResult> {
    const { id, startTime, endTime, quality, removeAudio } = options;
    if (!(endTime > startTime) || startTime < 0) {
      throw new Error(`Invalid trim range: ${startTime} → ${endTime}`);
    }
    canceledIds.delete(id);
    const hooks = hooksFor(id);
    const source = await loadBlob(uri);

    let result: EngineResult | null = null;
    let engineError: unknown = null;
    try {
      result = await trimVideo(source, { startTime, endTime, quality, removeAudio }, hooks);
    } catch (e) {
      if (e instanceof CanceledError) rethrow(e);
      engineError = e;
    }

    if (!result) {
      const fallback = getWebTrimFallback();
      if (!fallback) {
        const reason = engineError instanceof Error ? engineError.message : String(engineError);
        throw new Error(
          hasWebCodecs()
            ? `This browser cannot trim this video (${reason}). Register a fallback with setWebTrimFallback().`
            : 'WebCodecs is not available in this browser. Register a fallback with setWebTrimFallback() (see README: ffmpeg.wasm recipe).'
        );
      }
      const blob = await fallback(source, { startTime, endTime, quality, removeAudio, onProgress: hooks.onProgress });
      const probe = await probeWithVideoElement(URL.createObjectURL(blob)).catch(() => null);
      result = { blob, width: probe?.width ?? 0, height: probe?.height ?? 0, duration: endTime - startTime };
    }
    if (canceledIds.has(id)) throw new Error('Trim canceled');

    const name = nameFor(options.fileName);
    const file = new File([result.blob], name, { type: 'video/mp4' });
    const outUri = URL.createObjectURL(file);
    trimmedFiles.set(outUri, { blob: file, name, createdAt: Date.now() });
    hooks.onProgress(1);

    let galleryUri: string | null = null;
    if (options.saveToGallery) {
      downloadBlob(file, name);
      galleryUri = outUri;
    }
    return {
      uri: outUri,
      duration: result.duration,
      size: file.size,
      width: result.width,
      height: result.height,
      startTime,
      endTime: startTime + result.duration,
      galleryUri,
    };
  },

  async cancelTrim(id: string): Promise<boolean> {
    canceledIds.add(id);
    return true;
  },

  async getVideoInfo(uri: string): Promise<VideoInfo> {
    const blob = await loadBlob(uri);
    try {
      const movie = await openMovie(blob);
      const video = videoTrackOf(movie);
      if (!video) throw new Error('No video track');
      const { width, height } = displaySize(video);
      const duration = movie.duration;
      return {
        uri,
        duration,
        width,
        height,
        rotation: video.rotation,
        frameRate: Math.round(trackFrameRate(video) * 100) / 100,
        bitrate: duration > 0 ? Math.round((blob.size * 8) / duration) : 0,
        size: blob.size,
        mimeType: blob.type || (movie.brand.startsWith('qt') ? 'video/quicktime' : 'video/mp4'),
        hasAudio: !!audioTrackOf(movie),
      };
    } catch {
      const probe = await probeWithVideoElement(uri);
      return {
        uri,
        duration: probe.duration,
        width: probe.width,
        height: probe.height,
        rotation: 0,
        frameRate: 0,
        bitrate: probe.duration > 0 ? Math.round((blob.size * 8) / probe.duration) : 0,
        size: blob.size,
        mimeType: blob.type || null,
        hasAudio: true,
      };
    }
  },

  async isValidVideo(uri: string): Promise<boolean> {
    try {
      const info = await UniversalVideoTrimWeb.getVideoInfo(uri);
      return info.duration > 0 && info.width > 0 && info.height > 0;
    } catch {
      return false;
    }
  },

  async getThumbnails(uri: string, times: number[], width: number, quality: number): Promise<Thumbnail[]> {
    // Always seek inside a blob: URL. Seeking a plain http(s) URL fails on servers
    // without range support (every thumbnail would be frame 0).
    return thumbnails(await localObjectUrl(uri), times, width, quality);
  },

  pickVideo(): Promise<PickedVideo | null> {
    return new Promise((resolve, reject) => {
      const el = document.createElement('input');
      el.type = 'file';
      el.accept = 'video/*';
      el.style.display = 'none';
      document.body.appendChild(el);
      const cleanup = () => el.remove();
      el.addEventListener('cancel', () => {
        cleanup();
        resolve(null);
      });
      el.addEventListener('change', async () => {
        const file = el.files?.[0];
        cleanup();
        if (!file) return resolve(null);
        const uri = URL.createObjectURL(file);
        pickedFiles.set(uri, file);
        try {
          const info = await UniversalVideoTrimWeb.getVideoInfo(uri);
          resolve({
            uri,
            name: file.name,
            size: file.size,
            duration: info.duration,
            width: info.width,
            height: info.height,
            mimeType: file.type || info.mimeType,
          });
        } catch (e) {
          reject(e);
        }
      });
      el.click();
    });
  },

  async saveToGallery(uri: string, _albumName: string | null): Promise<string | null> {
    const stored = trimmedFiles.get(uri);
    const blob = stored?.blob ?? (await loadBlob(uri));
    downloadBlob(blob, stored?.name ?? nameFor(null));
    return uri;
  },

  async share(uri: string, title: string | null): Promise<boolean> {
    const stored = trimmedFiles.get(uri);
    const blob = stored?.blob ?? (await loadBlob(uri));
    const file = new File([blob], stored?.name ?? nameFor(null), { type: blob.type || 'video/mp4' });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: title ?? undefined });
        return true;
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return false;
      }
    }
    downloadBlob(file, file.name);
    return true;
  },

  async listFiles(): Promise<TrimmedFile[]> {
    return [...trimmedFiles.entries()]
      .map(([uri, f]) => ({ uri, name: f.name, size: f.blob.size, createdAt: f.createdAt }))
      .sort((a, b) => b.createdAt - a.createdAt);
  },

  async cleanFiles(): Promise<number> {
    const count = trimmedFiles.size;
    for (const uri of trimmedFiles.keys()) URL.revokeObjectURL(uri);
    trimmedFiles.clear();
    return count;
  },

  async deleteFile(uri: string): Promise<boolean> {
    if (!trimmedFiles.has(uri)) return false;
    URL.revokeObjectURL(uri);
    trimmedFiles.delete(uri);
    return true;
  },

  addListener(event: EventName, listener: (e: TrimProgressEvent) => void): Subscription {
    listeners[event].add(listener);
    return { remove: () => listeners[event].delete(listener) };
  },
};

export default UniversalVideoTrimWeb;
