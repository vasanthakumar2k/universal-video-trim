import type { UniversalVideoTrimModuleType } from './moduleTypes';
import Native from './specs/NativeUniversalVideoTrim';
import type {
  MergeResult,
  PickedVideo,
  Thumbnail,
  TrimmedFile,
  TrimResult,
  VideoInfo,
} from './UniversalVideoTrim.types';

// Thin typed adapter over the TurboModule (Android / iOS).
// On web, './UniversalVideoTrimModule' resolves to UniversalVideoTrimModule.web.ts instead.
const Module: UniversalVideoTrimModuleType = {
  trim: (uri, options) => Native.trim(uri, options) as Promise<TrimResult>,
  merge: (items, options) => Native.merge(items, options) as Promise<MergeResult>,
  cancelTrim: (id) => Native.cancelTrim(id),
  download: (url, id) => Native.download(url, id),
  getVideoInfo: (uri) => Native.getVideoInfo(uri) as Promise<VideoInfo>,
  isValidVideo: (uri) => Native.isValidVideo(uri),
  getThumbnails: (uri, times, width, quality) =>
    Native.getThumbnails(uri, times, width, quality) as Promise<Thumbnail[]>,
  pickVideo: () => Native.pickVideo() as Promise<PickedVideo | null>,
  saveToGallery: (uri, albumName) => Native.saveToGallery(uri, albumName),
  share: (uri, title) => Native.share(uri, title),
  listFiles: () => Native.listFiles() as Promise<TrimmedFile[]>,
  cleanFiles: () => Native.cleanFiles(),
  deleteFile: (uri) => Native.deleteFile(uri),
  addListener: (event, listener) =>
    event === 'onTrimProgress' ? Native.onTrimProgress(listener) : Native.onDownloadProgress(listener),
};

export default Module;
