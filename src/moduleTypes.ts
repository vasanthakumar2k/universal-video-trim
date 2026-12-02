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

export type Subscription = { remove: () => void };

/** The platform module (TurboModule on Android/iOS, built-in WebCodecs engine on web). */
export interface UniversalVideoTrimModuleType {
  trim(uri: string, options: NativeTrimOptions): Promise<TrimResult>;
  merge(items: NativeMergeItem[], options: NativeMergeOptions): Promise<MergeResult>;
  cancelTrim(id: string): Promise<boolean>;
  /** Downloads a remote URL into the cache (once) and resolves the local URI. */
  download(url: string, id: string): Promise<string>;
  getVideoInfo(uri: string): Promise<VideoInfo>;
  isValidVideo(uri: string): Promise<boolean>;
  getThumbnails(uri: string, times: number[], width: number, quality: number): Promise<Thumbnail[]>;
  pickVideo(): Promise<PickedVideo | null>;
  saveToGallery(uri: string, albumName: string | null): Promise<string | null>;
  share(uri: string, title: string | null): Promise<boolean>;
  listFiles(): Promise<TrimmedFile[]>;
  cleanFiles(): Promise<number>;
  deleteFile(uri: string): Promise<boolean>;
  addListener(
    event: 'onTrimProgress' | 'onDownloadProgress',
    listener: (event: TrimProgressEvent) => void
  ): Subscription;
}
