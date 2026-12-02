import type { StyleProp, ViewStyle } from 'react-native';

export type VideoPlayerHandle = {
  play(): void;
  pause(): void;
  /** Frame-accurate seek, in seconds. */
  seek(time: number): void;
};

export type VideoPlayerProps = {
  /** Local file URI, blob: URL or http(s) URL. */
  source: string | null | undefined;
  /** @default 'contain' */
  resizeMode?: 'contain' | 'cover';
  /** @default false */
  muted?: boolean;
  /** Seconds between `onProgress` calls while playing. @default 0.05 */
  progressInterval?: number;
  style?: StyleProp<ViewStyle>;
  onLoad?: (e: { duration: number; width: number; height: number }) => void;
  onProgress?: (currentTime: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
};
