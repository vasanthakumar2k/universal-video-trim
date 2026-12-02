import type * as React from 'react';
import type { CodegenTypes, HostComponent, ViewProps } from 'react-native';
import { codegenNativeCommands, codegenNativeComponent } from 'react-native';

export type PlayerLoadEvent = Readonly<{
  duration: CodegenTypes.Double;
  width: CodegenTypes.Double;
  height: CodegenTypes.Double;
}>;

export type PlayerProgressEvent = Readonly<{
  currentTime: CodegenTypes.Double;
}>;

export type PlayerPlayingEvent = Readonly<{
  playing: boolean;
}>;

export type PlayerEndEvent = Readonly<{
  currentTime: CodegenTypes.Double;
}>;

export type PlayerErrorEvent = Readonly<{
  message: string;
}>;

export interface NativeProps extends ViewProps {
  /** Local file URI (or http(s) URL) to play. */
  source?: string;
  /** 'contain' | 'cover' */
  resizeMode?: CodegenTypes.WithDefault<string, 'contain'>;
  muted?: CodegenTypes.WithDefault<boolean, false>;
  /** Seconds between onProgress events while playing. */
  progressInterval?: CodegenTypes.WithDefault<CodegenTypes.Double, 0.05>;
  onLoad?: CodegenTypes.DirectEventHandler<PlayerLoadEvent>;
  onProgress?: CodegenTypes.DirectEventHandler<PlayerProgressEvent>;
  onPlayingChange?: CodegenTypes.DirectEventHandler<PlayerPlayingEvent>;
  onEnd?: CodegenTypes.DirectEventHandler<PlayerEndEvent>;
  onError?: CodegenTypes.DirectEventHandler<PlayerErrorEvent>;
}

type PlayerViewType = HostComponent<NativeProps>;

interface NativeCommands {
  play: (viewRef: React.ElementRef<PlayerViewType>) => void;
  pause: (viewRef: React.ElementRef<PlayerViewType>) => void;
  /** Frame-accurate seek, in seconds. */
  seek: (viewRef: React.ElementRef<PlayerViewType>, time: CodegenTypes.Double) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['play', 'pause', 'seek'],
});

export default codegenNativeComponent<NativeProps>('UniversalVideoTrimPlayerView') as PlayerViewType;
