import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { View } from 'react-native';

import type { VideoPlayerHandle, VideoPlayerProps } from './Player.types';

export type { VideoPlayerHandle, VideoPlayerProps } from './Player.types';

/** `<video>` based player for react-native-web. */
export const VideoPlayer = forwardRef<VideoPlayerHandle, VideoPlayerProps>(function VideoPlayer(props, ref) {
  const video = useRef<HTMLVideoElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useImperativeHandle(
    ref,
    () => ({
      play: () => {
        video.current?.play().catch(() => {});
      },
      pause: () => video.current?.pause(),
      seek: (time: number) => {
        if (video.current) video.current.currentTime = Math.max(0, time);
      },
    }),
    []
  );

  // timeupdate only fires ~4x/s; poll with rAF while playing for smooth, accurate progress.
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let raf = 0;
    let last = -1;
    const tick = () => {
      const interval = (propsRef.current.progressInterval ?? 0.05) * 1000;
      const now = performance.now();
      if (now - last >= interval) {
        last = now;
        propsRef.current.onProgress?.(el.currentTime);
      }
      if (!el.paused) raf = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      propsRef.current.onPlayingChange?.(true);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      propsRef.current.onPlayingChange?.(false);
      propsRef.current.onProgress?.(el.currentTime);
    };
    const onSeeked = () => propsRef.current.onProgress?.(el.currentTime);
    const onLoaded = () =>
      propsRef.current.onLoad?.({ duration: el.duration, width: el.videoWidth, height: el.videoHeight });
    const onEnded = () => propsRef.current.onEnd?.();
    const onError = () => propsRef.current.onError?.(el.error?.message || 'The browser cannot play this video.');
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('seeked', onSeeked);
    el.addEventListener('loadedmetadata', onLoaded);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('seeked', onSeeked);
      el.removeEventListener('loadedmetadata', onLoaded);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
    };
  }, []);

  return (
    <View style={[{ overflow: 'hidden', backgroundColor: '#000' }, props.style]}>
      {React.createElement('video', {
        ref: video,
        src: props.source ?? undefined,
        muted: props.muted ?? false,
        playsInline: true,
        preload: 'auto',
        controls: false,
        style: {
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          objectFit: props.resizeMode === 'cover' ? 'cover' : 'contain',
        },
      })}
    </View>
  );
});
