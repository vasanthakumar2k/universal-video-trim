import type { TrimQuality } from './UniversalVideoTrim.types';

/**
 * Custom web trimmer used when the browser has no WebCodecs support (or can't
 * decode/encode the codec). See the README for a ready-made ffmpeg.wasm recipe.
 * Ignored on Android and iOS.
 */
export type WebTrimFallback = (
  input: Blob,
  options: {
    startTime: number;
    endTime: number;
    quality: TrimQuality;
    removeAudio: boolean;
    onProgress: (progress: number) => void;
  }
) => Promise<Blob>;

let current: WebTrimFallback | null = null;

/** Register (or clear with `null`) a web fallback trimmer. No-op on native. */
export function setWebTrimFallback(fallback: WebTrimFallback | null): void {
  current = fallback;
}

export function getWebTrimFallback(): WebTrimFallback | null {
  return current;
}
