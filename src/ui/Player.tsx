import React, { forwardRef, useImperativeHandle, useRef } from 'react';

import NativePlayerView, { Commands } from '../specs/UniversalVideoTrimPlayerViewNativeComponent';
import type { VideoPlayerHandle, VideoPlayerProps } from './Player.types';

export type { VideoPlayerHandle, VideoPlayerProps } from './Player.types';

/** Lightweight native video player (ExoPlayer on Android, AVPlayer on iOS). */
export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer(props, ref) {
  const native = useRef<React.ElementRef<typeof NativePlayerView>>(null);

  useImperativeHandle(
    ref,
    () => ({
      play: () => native.current && Commands.play(native.current),
      pause: () => native.current && Commands.pause(native.current),
      seek: (time: number) => native.current && Commands.seek(native.current, Math.max(0, time)),
    }),
    []
  );

  return (
    <NativePlayerView
      ref={native}
      style={props.style}
      source={props.source ?? undefined}
      resizeMode={props.resizeMode ?? 'contain'}
      muted={props.muted ?? false}
      progressInterval={props.progressInterval ?? 0.05}
      onLoad={(e) => props.onLoad?.(e.nativeEvent)}
      onProgress={(e) => props.onProgress?.(e.nativeEvent.currentTime)}
      onPlayingChange={(e) => props.onPlayingChange?.(e.nativeEvent.playing)}
      onEnd={() => props.onEnd?.()}
      onError={(e) => props.onError?.(e.nativeEvent.message)}
    />
  );
});
