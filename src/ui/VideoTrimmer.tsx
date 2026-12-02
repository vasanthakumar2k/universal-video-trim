import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';

import {
  downloadVideo,
  formatTime,
  getThumbnails,
  getVideoInfo,
  isRemoteUri,
  startMergeInternal,
  startTrim,
  type TrimJob,
} from '../api';
import type { MergeSource, Thumbnail, TrimQuality, TrimResult, VideoInfo } from '../UniversalVideoTrim.types';
import { VideoPlayer, type VideoPlayerHandle } from './Player';
import { defaultLabels, getColors, type TrimmerLabels, type TrimmerThemeName } from './theme';

export type TrimRange = { startTime: number; endTime: number };

export type VideoTrimmerProps = {
  /**
   * Video URI (`file://`, `content://`, `ph://`, `https://`, `blob:`), **or an array of
   * clips** (URIs or `{ uri, startTime, endTime }`) that are joined into one video first.
   * Remote URLs are downloaded automatically.
   */
  source: string | MergeSource[];
  /** Minimum clip length in seconds. @default 0.5 */
  minDuration?: number;
  /** Maximum clip length in seconds. @default unlimited */
  maxDuration?: number;
  /** Initial start in seconds. @default 0 */
  initialStartTime?: number;
  /** Initial end in seconds. @default min(duration, maxDuration) */
  initialEndTime?: number;
  /** @default 'highest' (frame-accurate, no visible quality loss) */
  quality?: TrimQuality;
  /** @default false */
  removeAudio?: boolean;
  /** Save the result to the gallery after trimming. @default false */
  saveToGallery?: boolean;
  /** Android album name used with `saveToGallery`. */
  albumName?: string;
  /** Output file name without extension. */
  fileName?: string;
  /** @default 'dark' */
  theme?: TrimmerThemeName;
  /** Handle / border / button colour. @default '#FFB800' */
  accentColor?: string;
  /** Number of thumbnails in the timeline. @default 10 */
  thumbnailCount?: number;
  /** Show ‹ › buttons that move the active handle by exactly one frame. @default true */
  showFrameStep?: boolean;
  /** Show the header bar (Cancel / title / Save). @default true */
  showHeader?: boolean;
  /** @default false */
  autoPlay?: boolean;
  /** Loop playback inside the selected range. @default true */
  loop?: boolean;
  labels?: Partial<TrimmerLabels>;
  style?: StyleProp<ViewStyle>;
  /** Called with the trimmed file. */
  onSave?: (result: TrimResult) => void;
  onCancel?: () => void;
  onError?: (error: Error) => void;
  /** Called whenever the selection changes. */
  onChange?: (range: TrimRange) => void;
  /** Called once the video metadata has loaded. */
  onLoad?: (info: VideoInfo) => void;
};

const HANDLE_WIDTH = 18;
const STRIP_HEIGHT = 56;
const BORDER = 3;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function VideoTrimmer(props: VideoTrimmerProps) {
  const {
    source,
    minDuration = 0.5,
    maxDuration,
    initialStartTime,
    initialEndTime,
    quality = 'highest',
    removeAudio = false,
    saveToGallery = false,
    albumName,
    fileName,
    theme = 'dark',
    accentColor,
    thumbnailCount = 10,
    showFrameStep = true,
    showHeader = true,
    autoPlay = false,
    loop = true,
    style,
    onSave,
    onCancel,
    onError,
    onChange,
    onLoad,
  } = props;

  const colors = useMemo(() => getColors(theme, accentColor), [theme, accentColor]);
  const labels = useMemo(() => ({ ...defaultLabels, ...props.labels }), [props.labels]);

  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Thumbnail[]>([]);
  const [range, setRange] = useState<TrimRange>({ startTime: 0, endTime: 0 });
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [active, setActive] = useState<'start' | 'end'>('start');
  const [stripWidth, setStripWidth] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [trimError, setTrimError] = useState<string | null>(null);

  const duration = info?.duration ?? 0;
  const frame = info && info.frameRate > 0 ? 1 / info.frameRate : 1 / 30;
  const effectiveMin = Math.min(Math.max(minDuration, frame), duration || Infinity);
  const effectiveMax = maxDuration && maxDuration > 0 ? maxDuration : Infinity;

  // Refs mirror state for PanResponder callbacks (created once).
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const layoutRef = useRef({ width: 0, duration: 0, min: 0, max: Infinity });
  layoutRef.current = { width: stripWidth, duration, min: effectiveMin, max: effectiveMax };
  const jobRef = useRef<TrimJob | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  // Prepare the source: download remote URLs, join arrays into one video.
  const sourceKey = typeof source === 'string' ? source : JSON.stringify(source);
  const [local, setLocal] = useState<string | null>(null);
  const [prepare, setPrepare] = useState<{ label: string; progress: number } | null>(null);

  useEffect(() => {
    let alive = true;
    let job: TrimJob<unknown> | null = null;
    setLocal(null);
    setInfo(null);
    setThumbs([]);
    setLoadError(null);
    const fail = (e: unknown) => {
      if (!alive) return;
      const err = e instanceof Error ? e : new Error(String(e));
      setPrepare(null);
      setLoadError(err.message);
      onError?.(err);
    };
    if (Array.isArray(source)) {
      if (source.length === 1) {
        const only = source[0];
        // A single clip with timings: start the editor on that range of the original.
        const uri = typeof only === 'string' ? only : only.uri;
        setPrepare(isRemoteUri(uri) ? { label: labels.downloading, progress: 0 } : null);
        downloadVideo(uri, { onProgress: (p) => alive && setPrepare({ label: labels.downloading, progress: p }) })
          .then((u) => alive && (setPrepare(null), setLocal(u)))
          .catch(fail);
      } else {
        setPrepare({ label: labels.joining, progress: 0 });
        job = startMergeInternal(source, {
          temp: true,
          quality: 'highest',
          onProgress: (p) => alive && setPrepare({ label: labels.joining, progress: p }),
        });
        job.promise.then((r) => alive && (setPrepare(null), setLocal((r as { uri: string }).uri))).catch(fail);
      }
    } else if (isRemoteUri(source)) {
      setPrepare({ label: labels.downloading, progress: 0 });
      downloadVideo(source, { onProgress: (p) => alive && setPrepare({ label: labels.downloading, progress: p }) })
        .then((u) => alive && (setPrepare(null), setLocal(u)))
        .catch(fail);
    } else {
      setPrepare(null);
      setLocal(source);
    }
    return () => {
      alive = false;
      job?.cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  // Imperative player wrapper: the native view is driven by commands, state mirrored in refs.
  const playerRef = useRef<VideoPlayerHandle>(null);
  const timeRef = useRef(0);
  const playingRef = useRef(false);
  const player = useMemo(
    () => ({
      get playing() {
        return playingRef.current;
      },
      get currentTime() {
        return timeRef.current;
      },
      set currentTime(t: number) {
        timeRef.current = t;
        playerRef.current?.seek(t);
      },
      play() {
        playingRef.current = true;
        playerRef.current?.play();
      },
      pause() {
        playingRef.current = false;
        playerRef.current?.pause();
      },
    }),
    []
  );

  // Load metadata + thumbnails once the local file is ready.
  useEffect(() => {
    if (!local) return;
    let alive = true;
    setInfo(null);
    setThumbs([]);
    setLoadError(null);
    const single = Array.isArray(source) && source.length === 1 && typeof source[0] !== 'string' ? source[0] : null;
    const initStart = initialStartTime ?? single?.startTime;
    const initEnd = initialEndTime ?? single?.endTime;
    getVideoInfo(local)
      .then((i) => {
        if (!alive) return;
        setInfo(i);
        onLoad?.(i);
        const start = clamp(initStart ?? 0, 0, i.duration);
        const maxEnd = Math.min(i.duration, start + (maxDuration && maxDuration > 0 ? maxDuration : Infinity));
        const end = clamp(initEnd ?? maxEnd, start, maxEnd);
        setRange({ startTime: start, endTime: end > start ? end : maxEnd });
        if (start > 0) player.currentTime = start;
        if (autoPlay) player.play();
        return getThumbnails(local, { count: thumbnailCount, width: 120 }).then((t) => alive && setThumbs(t));
      })
      .catch((e: Error) => {
        if (!alive) return;
        setLoadError(e?.message ?? String(e));
        onError?.(e);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local]);

  // Player events: keep playback inside the selected range.
  const onPlayerProgress = (currentTime: number) => {
    timeRef.current = currentTime;
    setPosition(currentTime);
    const { startTime, endTime } = rangeRef.current;
    if (endTime > 0 && currentTime >= endTime - 0.01 && player.playing) {
      if (loop) {
        player.currentTime = startTime;
      } else {
        player.pause();
        player.currentTime = endTime;
      }
    }
  };
  const onPlayingChange = (isPlaying: boolean) => {
    playingRef.current = isPlaying;
    setPlaying(isPlaying);
  };
  const onPlayerEnd = () => {
    if (loop) {
      player.currentTime = rangeRef.current.startTime;
      player.play();
    } else {
      onPlayingChange(false);
    }
  };

  useEffect(() => {
    if (range.endTime > 0) onChange?.(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.startTime, range.endTime]);

  const seek = useCallback(
    (t: number) => {
      player.currentTime = t;
      setPosition(t);
    },
    [player]
  );

  const togglePlay = useCallback(() => {
    if (player.playing) {
      player.pause();
      return;
    }
    const { startTime, endTime } = rangeRef.current;
    if (player.currentTime < startTime || player.currentTime >= endTime - 0.02) {
      seek(startTime);
    }
    player.play();
  }, [player, seek]);

  const setEdge = useCallback(
    (edge: 'start' | 'end', value: number) => {
      const { duration: d, min, max } = layoutRef.current;
      const cur = rangeRef.current;
      let next: TrimRange;
      if (edge === 'start') {
        const lo = Math.max(0, cur.endTime - max);
        const startTime = clamp(value, lo, cur.endTime - min);
        next = { startTime, endTime: cur.endTime };
        seek(startTime);
      } else {
        const hi = Math.min(d, cur.startTime + max);
        const endTime = clamp(value, cur.startTime + min, hi);
        next = { startTime: cur.startTime, endTime };
        seek(endTime);
      }
      rangeRef.current = next;
      setRange(next);
    },
    [seek]
  );

  const makeHandleResponder = (edge: 'start' | 'end') => {
    let origin = 0;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        player.pause();
        setActive(edge);
        origin = edge === 'start' ? rangeRef.current.startTime : rangeRef.current.endTime;
      },
      onPanResponderMove: (_e, g) => {
        const { width, duration: d } = layoutRef.current;
        if (!width || !d) return;
        setEdge(edge, origin + (g.dx / width) * d);
      },
    });
  };

  const startResponder = useRef(makeHandleResponder('start')).current;
  const endResponder = useRef(makeHandleResponder('end')).current;

  const scrubResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        player.pause();
        scrubTo(e.nativeEvent.locationX);
      },
      onPanResponderMove: (e) => scrubTo(e.nativeEvent.locationX),
    })
  ).current;

  function scrubTo(x: number) {
    const { width, duration: d } = layoutRef.current;
    if (!width || !d) return;
    const { startTime, endTime } = rangeRef.current;
    seek(clamp((x / width) * d, startTime, endTime));
  }

  const stepFrame = (dir: -1 | 1) => {
    player.pause();
    const cur = rangeRef.current;
    setEdge(active, (active === 'start' ? cur.startTime : cur.endTime) + dir * frame);
  };

  const handleSave = async () => {
    if (!info || !local || progress !== null) return;
    player.pause();
    setTrimError(null);
    setProgress(0);
    const job = startTrim(local, {
      startTime: range.startTime,
      endTime: range.endTime,
      quality,
      removeAudio,
      saveToGallery,
      albumName,
      fileName,
      onProgress: (p) => mounted.current && setProgress(p),
    });
    jobRef.current = job;
    try {
      const result = await job.promise;
      if (mounted.current) setProgress(null);
      onSave?.(result);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      if (mounted.current) {
        setProgress(null);
        if (!/cancel/i.test(err.message)) setTrimError(err.message);
      }
      onError?.(err);
    } finally {
      jobRef.current = null;
    }
  };

  const cancelJob = () => jobRef.current?.cancel();

  const onStripLayout = (e: LayoutChangeEvent) => setStripWidth(e.nativeEvent.layout.width);

  const leftX = duration ? (range.startTime / duration) * stripWidth : 0;
  const rightX = duration ? (range.endTime / duration) * stripWidth : stripWidth;
  const playX = duration ? (clamp(position, 0, duration) / duration) * stripWidth : 0;
  const busy = progress !== null;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }, style]}>
      {showHeader && (
        <View style={styles.header}>
          <Pressable onPress={onCancel} hitSlop={10} disabled={busy} accessibilityRole="button">
            <Text style={[styles.headerButton, { color: colors.text, opacity: busy ? 0.4 : 1 }]}>{labels.cancel}</Text>
          </Pressable>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {labels.title}
          </Text>
          <Pressable
            onPress={handleSave}
            disabled={!info || busy}
            accessibilityRole="button"
            style={[styles.saveButton, { backgroundColor: colors.accent, opacity: !info || busy ? 0.5 : 1 }]}
          >
            <Text style={[styles.saveText, { color: colors.accentText }]}>{labels.save}</Text>
          </Pressable>
        </View>
      )}

      <Pressable style={styles.videoWrap} onPress={togglePlay} disabled={!info || busy}>
        <VideoPlayer
          ref={playerRef}
          source={local}
          style={styles.video}
          resizeMode="contain"
          progressInterval={0.04}
          onProgress={onPlayerProgress}
          onPlayingChange={onPlayingChange}
          onEnd={onPlayerEnd}
        />
        {!info && !loadError && (
          <View style={styles.center}>
            <ActivityIndicator color={colors.accent} />
            <Text style={[styles.muted, { color: colors.muted }]}>
              {prepare ? `${prepare.label} ${Math.round(prepare.progress * 100)}%` : labels.loading}
            </Text>
          </View>
        )}
        {loadError && (
          <View style={styles.center}>
            <Text style={[styles.errorText, { color: colors.danger }]}>{loadError}</Text>
          </View>
        )}
        {info && !playing && !busy && (
          <View style={styles.center} pointerEvents="none">
            <View style={styles.playBadge}>
              <View style={styles.playTriangle} />
            </View>
          </View>
        )}
      </Pressable>

      <View style={styles.timesRow}>
        <TimeBlock label={labels.start} value={formatTime(range.startTime)} color={colors} highlight={active === 'start'} />
        <TimeBlock label={labels.selected} value={formatTime(range.endTime - range.startTime)} color={colors} center />
        <TimeBlock label={labels.end} value={formatTime(range.endTime)} color={colors} highlight={active === 'end'} right />
      </View>

      <View style={[styles.timelineOuter, { paddingHorizontal: HANDLE_WIDTH }]}>
        <View style={[styles.strip, { backgroundColor: colors.surface }]} onLayout={onStripLayout} {...scrubResponder.panHandlers}>
          <View style={styles.thumbRow} pointerEvents="none">
            {thumbs.map((t, i) => (
              <Image key={`${t.uri}-${i}`} source={{ uri: t.uri }} style={styles.thumb} resizeMode="cover" />
            ))}
          </View>
          {/* dimmed outside selection */}
          <View pointerEvents="none" style={[styles.dim, { left: 0, width: leftX, backgroundColor: colors.dim }]} />
          <View pointerEvents="none" style={[styles.dim, { left: rightX, right: 0, backgroundColor: colors.dim }]} />
          {/* selection frame */}
          <View
            pointerEvents="none"
            style={[styles.frame, { left: leftX, width: Math.max(0, rightX - leftX), borderColor: colors.accent }]}
          />
          {/* playhead */}
          {info && (
            <View pointerEvents="none" style={[styles.playhead, { left: playX - 1, backgroundColor: colors.text }]} />
          )}
        </View>
        {/* handles sit outside the strip edges */}
        <View
          {...startResponder.panHandlers}
          hitSlop={{ left: 14, right: 6, top: 10, bottom: 10 }}
          style={[styles.handle, styles.handleLeft, { left: leftX, backgroundColor: colors.accent, opacity: active === 'start' ? 1 : 0.85 }]}
        >
          <View style={[styles.grip, { backgroundColor: colors.accentText }]} />
        </View>
        <View
          {...endResponder.panHandlers}
          hitSlop={{ left: 6, right: 14, top: 10, bottom: 10 }}
          style={[styles.handle, styles.handleRight, { left: rightX + HANDLE_WIDTH, backgroundColor: colors.accent, opacity: active === 'end' ? 1 : 0.85 }]}
        >
          <View style={[styles.grip, { backgroundColor: colors.accentText }]} />
        </View>
      </View>

      <View style={styles.controls}>
        {showFrameStep && (
          <Pressable onPress={() => stepFrame(-1)} disabled={!info || busy} style={[styles.stepButton, { backgroundColor: colors.surface }]} accessibilityLabel="Previous frame">
            <Text style={[styles.stepText, { color: colors.text }]}>‹ 1f</Text>
          </Pressable>
        )}
        <Pressable onPress={togglePlay} disabled={!info || busy} style={[styles.playButton, { backgroundColor: colors.surface }]} accessibilityLabel={playing ? 'Pause' : 'Play'}>
          {playing ? (
            <View style={styles.pauseIcon}>
              <View style={[styles.pauseBar, { backgroundColor: colors.text }]} />
              <View style={[styles.pauseBar, { backgroundColor: colors.text }]} />
            </View>
          ) : (
            <View style={[styles.smallTriangle, { borderLeftColor: colors.text }]} />
          )}
        </Pressable>
        {showFrameStep && (
          <Pressable onPress={() => stepFrame(1)} disabled={!info || busy} style={[styles.stepButton, { backgroundColor: colors.surface }]} accessibilityLabel="Next frame">
            <Text style={[styles.stepText, { color: colors.text }]}>1f ›</Text>
          </Pressable>
        )}
      </View>

      {!showHeader && (
        <Pressable
          onPress={handleSave}
          disabled={!info || busy}
          style={[styles.bottomSave, { backgroundColor: colors.accent, opacity: !info || busy ? 0.5 : 1 }]}
        >
          <Text style={[styles.saveText, { color: colors.accentText }]}>{labels.save}</Text>
        </Pressable>
      )}

      {trimError && <Text style={[styles.errorText, styles.trimError, { color: colors.danger }]}>{trimError}</Text>}

      {busy && (
        <View style={[StyleSheet.absoluteFill, styles.overlay]}>
          <View style={[styles.progressCard, { backgroundColor: colors.surface }]}>
            <Text style={[styles.progressTitle, { color: colors.text }]}>
              {labels.saving} {Math.round((progress ?? 0) * 100)}%
            </Text>
            <View style={[styles.progressTrack, { backgroundColor: colors.background }]}>
              <View style={[styles.progressFill, { width: `${Math.round((progress ?? 0) * 100)}%`, backgroundColor: colors.accent }]} />
            </View>
            <Pressable onPress={cancelJob} hitSlop={8}>
              <Text style={[styles.headerButton, { color: colors.danger }]}>{labels.cancelTrim}</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

function TimeBlock(props: {
  label: string;
  value: string;
  color: ReturnType<typeof getColors>;
  highlight?: boolean;
  center?: boolean;
  right?: boolean;
}) {
  const align = props.center ? 'center' : props.right ? 'flex-end' : 'flex-start';
  return (
    <View style={{ flex: 1, alignItems: align }}>
      <Text style={[styles.timeLabel, { color: props.color.muted }]}>{props.label}</Text>
      <Text style={[styles.timeValue, { color: props.highlight ? props.color.accent : props.color.text }]}>{props.value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  headerButton: { fontSize: 16, fontWeight: '500' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  saveButton: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: 18 },
  saveText: { fontSize: 15, fontWeight: '700' },
  videoWrap: { flex: 1, minHeight: 200, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  // Explicit width/height: on web a <video> doesn't stretch with top/left/right/bottom alone.
  video: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  center: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  muted: { fontSize: 14 },
  errorText: { fontSize: 14, textAlign: 'center' },
  trimError: { paddingHorizontal: 16, paddingBottom: 8 },
  playBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playTriangle: {
    marginLeft: 6,
    width: 0,
    height: 0,
    borderTopWidth: 13,
    borderBottomWidth: 13,
    borderLeftWidth: 22,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: '#FFFFFF',
  },
  timesRow: { flexDirection: 'row', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
  timeLabel: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6 },
  timeValue: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'], marginTop: 2 },
  timelineOuter: { marginHorizontal: 12, height: STRIP_HEIGHT },
  strip: { flex: 1, borderRadius: 6, overflow: 'hidden' },
  thumbRow: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row' },
  thumb: { flex: 1, height: '100%' },
  dim: { position: 'absolute', top: 0, bottom: 0 },
  frame: { position: 'absolute', top: 0, bottom: 0, borderTopWidth: BORDER, borderBottomWidth: BORDER },
  playhead: { position: 'absolute', top: -2, bottom: -2, width: 2, borderRadius: 1 },
  handle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: HANDLE_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleLeft: { borderTopLeftRadius: 6, borderBottomLeftRadius: 6 },
  handleRight: { borderTopRightRadius: 6, borderBottomRightRadius: 6 },
  grip: { width: 3, height: 20, borderRadius: 2, opacity: 0.7 },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 18, paddingVertical: 16 },
  stepButton: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20 },
  stepText: { fontSize: 14, fontWeight: '600' },
  playButton: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  smallTriangle: {
    marginLeft: 4,
    width: 0,
    height: 0,
    borderTopWidth: 10,
    borderBottomWidth: 10,
    borderLeftWidth: 16,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  pauseIcon: { flexDirection: 'row', gap: 5 },
  pauseBar: { width: 5, height: 18, borderRadius: 1 },
  bottomSave: { marginHorizontal: 16, marginBottom: 12, paddingVertical: 14, borderRadius: 26, alignItems: 'center' },
  overlay: { backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  progressCard: { width: '78%', maxWidth: 360, borderRadius: 14, padding: 20, gap: 14, alignItems: 'center' },
  progressTitle: { fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  progressTrack: { alignSelf: 'stretch', height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3 },
});
