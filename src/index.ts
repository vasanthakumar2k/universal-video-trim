// Headless API (Android / iOS / Web). On web, './UniversalVideoTrimModule' resolves
// to UniversalVideoTrimModule.web.ts automatically.
export {
  trim,
  startTrim,
  mergeVideos,
  startMerge,
  downloadVideo,
  isRemoteUri,
  TrimCanceledError,
  getVideoInfo,
  isValidVideo,
  getThumbnails,
  pickVideo,
  saveToGallery,
  shareVideo,
  listFiles,
  cleanFiles,
  deleteFile,
  formatTime,
  type TrimJob,
} from './api';

export { setWebTrimFallback, type WebTrimFallback } from './webFallback';

// UI
export { VideoTrimmer, type VideoTrimmerProps, type TrimRange } from './ui/VideoTrimmer';
export { VideoTrimModal, type VideoTrimModalProps } from './ui/VideoTrimModal';
export { defaultLabels, type TrimmerLabels, type TrimmerThemeName } from './ui/theme';
export { VideoPlayer, type VideoPlayerHandle, type VideoPlayerProps } from './ui/Player';

export * from './UniversalVideoTrim.types';
export { default as UniversalVideoTrimModule } from './UniversalVideoTrimModule';
