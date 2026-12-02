// Dependency-free WebCodecs engine: frame-accurate trim, merge, metadata.
import type { NativeMergeItem, TrimQuality } from '../UniversalVideoTrim.types';
import {
  aacSampleEntry,
  opusSampleEntry,
  parseMp4,
  pts,
  SampleReader,
  trackDuration,
  visualSampleEntry,
  writeMp4,
  type Movie,
  type OutSample,
  type OutTrack,
  type Track,
} from './mp4';

export class CanceledError extends Error {
  constructor() {
    super('Trim canceled');
  }
}

export type Hooks = {
  onProgress: (p: number) => void;
  isCanceled: () => boolean;
};

export type EngineResult = { blob: Blob; width: number; height: number; duration: number };

export function hasWebCodecs(): boolean {
  return (
    typeof window !== 'undefined' &&
    'VideoEncoder' in window &&
    'VideoDecoder' in window &&
    'EncodedVideoChunk' in window
  );
}

const EPS = 1e-4;
const US = 1_000_000;
const AUDIO_RATE = 48_000;
const AUDIO_CHANNELS = 2;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const check = (hooks: Hooks) => {
  if (hooks.isCanceled()) throw new CanceledError();
};

// ---------------------------------------------------------------------------------------------
// Movie cache
// ---------------------------------------------------------------------------------------------

const movies = new WeakMap<Blob, Promise<Movie>>();
export function openMovie(blob: Blob): Promise<Movie> {
  let p = movies.get(blob);
  if (!p) {
    p = parseMp4(blob);
    movies.set(blob, p);
    p.catch(() => movies.delete(blob));
  }
  return p;
}

export const videoTrackOf = (m: Movie) => m.tracks.find((t) => t.type === 'video' && t.samples.length > 0);
export const audioTrackOf = (m: Movie) => m.tracks.find((t) => t.type === 'audio' && t.samples.length > 0);

export function displaySize(t: Track) {
  const swap = t.rotation % 180 !== 0;
  return { width: swap ? t.codedHeight : t.codedWidth, height: swap ? t.codedWidth : t.codedHeight };
}

export function trackBitrate(t: Track): number {
  const d = trackDuration(t);
  if (!(d > 0)) return 0;
  let bytes = 0;
  for (const s of t.samples) bytes += s.size;
  return (bytes * 8) / d;
}

export function trackFrameRate(t: Track): number {
  const d = trackDuration(t);
  return d > 0 ? t.samples.length / d : 0;
}

// ---------------------------------------------------------------------------------------------
// Sample ranges
// ---------------------------------------------------------------------------------------------

/** Index of the last key frame whose presentation time is <= time. */
function keyIndexAtOrBefore(t: Track, time: number): number {
  let best = 0;
  for (let i = 0; i < t.samples.length; i++) {
    const s = t.samples[i];
    if (!s.isKey) continue;
    if (pts(t, s) <= time + EPS) best = i;
    else if (s.dts / t.timescale > time + 10) break;
  }
  return best;
}

/** Last sample index (decode order) whose presentation time is < end. */
function lastIndexBefore(t: Track, end: number): number {
  for (let i = t.samples.length - 1; i >= 0; i--) {
    if (pts(t, t.samples[i]) < end - EPS) return i;
  }
  return -1;
}

/** Copies samples [from..to] (decode order) and returns an edit list that shows [start, end). */
async function copyRange(
  t: Track,
  reader: SampleReader,
  from: number,
  to: number,
  start: number,
  end: number,
  hooks: Hooks,
  progress?: (p: number) => void
): Promise<OutTrack> {
  const first = t.samples[from];
  const samples: OutSample[] = [];
  for (let i = from; i <= to; i++) {
    check(hooks);
    const s = t.samples[i];
    samples.push({
      data: await reader.read(s),
      dts: s.dts - first.dts,
      ctsOffset: s.cts - s.dts,
      duration: s.duration,
      isKey: s.isKey,
    });
    progress?.((i - from + 1) / (to - from + 1));
  }
  const editMediaTime = Math.max(0, (start - t.emptyDelay) * t.timescale + t.mediaTimeOffset - first.dts);
  return {
    type: t.type,
    timescale: t.timescale,
    sampleEntry: t.sampleEntry,
    width: t.codedWidth,
    height: t.codedHeight,
    matrix: t.matrix,
    samples,
    editMediaTime: Math.round(editMediaTime),
    editDuration: end - start,
  };
}

function audioCopyRange(t: Track, start: number, end: number): [number, number] | null {
  let from = -1;
  let to = -1;
  for (let i = 0; i < t.samples.length; i++) {
    const s = t.samples[i];
    const p = pts(t, s);
    if (p + s.duration / t.timescale > start + EPS && from < 0) from = i;
    if (p < end - EPS) to = i;
  }
  return from >= 0 && to >= from ? [from, to] : null;
}

// ---------------------------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------------------------

function waitFor(target: EventTarget, event: string, ms = 20): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      target.removeEventListener(event, done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    target.addEventListener(event, done);
  });
}

function videoDecoderConfig(t: Track): VideoDecoderConfig {
  return {
    codec: t.codec,
    codedWidth: t.codedWidth,
    codedHeight: t.codedHeight,
    ...(t.description ? { description: t.description } : {}),
  };
}

export async function canDecodeVideo(t: Track): Promise<boolean> {
  if (!hasWebCodecs()) return false;
  try {
    return !!(await VideoDecoder.isConfigSupported(videoDecoderConfig(t))).supported;
  } catch {
    return false;
  }
}

/**
 * Decodes samples [from..to] and yields every frame (presentation order) whose time is in
 * [start, end). Frames must be closed by the consumer.
 */
async function* decodeVideo(
  t: Track,
  reader: SampleReader,
  from: number,
  to: number,
  start: number,
  end: number,
  hooks: Hooks
): AsyncGenerator<VideoFrame> {
  const queue: VideoFrame[] = [];
  let failure: Error | null = null;
  const decoder = new VideoDecoder({
    output: (frame) => {
      const time = frame.timestamp / US;
      if (time >= start - EPS && time < end - EPS) queue.push(frame);
      else frame.close();
    },
    error: (e) => {
      failure = e instanceof Error ? e : new Error(String(e));
    },
  });
  try {
    decoder.configure(videoDecoderConfig(t));
    for (let i = from; i <= to; i++) {
      check(hooks);
      if (failure) throw failure;
      const s = t.samples[i];
      decoder.decode(
        new EncodedVideoChunk({
          type: s.isKey ? 'key' : 'delta',
          timestamp: Math.round(pts(t, s) * US),
          duration: Math.round((s.duration / t.timescale) * US),
          data: await reader.read(s),
        })
      );
      while (queue.length) yield queue.shift()!;
      while (decoder.decodeQueueSize > 6 && !failure) {
        await waitFor(decoder, 'dequeue');
        while (queue.length) yield queue.shift()!;
      }
    }
    // Keep consuming frames while flushing: hardware decoders have a small frame pool, and
    // holding every flushed frame until flush() resolves can exhaust it (GPU process crash).
    let flushed = false;
    let flushError: unknown = null;
    const flushing = decoder.flush().then(
      () => void (flushed = true),
      (e) => {
        flushError = e;
        flushed = true;
      }
    );
    while (!flushed || queue.length) {
      if (queue.length) {
        yield queue.shift()!;
        continue;
      }
      if (failure) throw failure;
      await Promise.race([flushing, new Promise((r) => setTimeout(r, 4))]);
    }
    if (flushError) throw flushError;
    if (failure) throw failure;
  } finally {
    queue.forEach((f) => f.close());
    if (decoder.state !== 'closed') decoder.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------------------------

type EncodedItem = { data: Uint8Array; ts: number; dur: number; key: boolean };

type VideoOut = {
  encoder: VideoEncoder;
  items: EncodedItem[];
  meta: { codec: string; description?: Uint8Array } | null;
  width: number;
  height: number;
  failure: () => Error | null;
};

function avcCandidates(): string[] {
  const out: string[] = [];
  for (const profile of ['64', '4d', '42']) {
    for (const level of ['28', '2a', '32', '33', '34']) out.push(`avc1.${profile}00${level}`);
  }
  return out;
}

const HEVC_CANDIDATES = ['hvc1.1.6.L120.B0', 'hvc1.1.6.L123.B0', 'hvc1.1.6.L150.B0', 'hvc1.1.6.L153.B0'];
const VP9_CANDIDATES = ['vp09.00.40.08', 'vp09.00.50.08', 'vp09.00.51.08'];

async function pickVideoEncoder(
  width: number,
  height: number,
  bitrate: number,
  framerate: number,
  preferHevc: boolean
): Promise<VideoEncoderConfig> {
  const families = preferHevc ? [HEVC_CANDIDATES, avcCandidates(), VP9_CANDIDATES] : [avcCandidates(), HEVC_CANDIDATES, VP9_CANDIDATES];
  for (const family of families) {
    for (const codec of family) {
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: Math.round(bitrate),
        bitrateMode: 'variable',
        framerate: framerate > 0 ? framerate : 30,
        latencyMode: 'quality',
        ...(codec.startsWith('avc1') ? { avc: { format: 'avc' as const } } : {}),
        ...(codec.startsWith('hvc1') ? ({ hevc: { format: 'hevc' } } as object) : {}),
      };
      try {
        const res = await VideoEncoder.isConfigSupported(config);
        if (res.supported) return config;
      } catch {
        // try the next one
      }
    }
  }
  throw new Error(`No video encoder available in this browser for ${width}x${height}.`);
}

function createVideoOut(config: VideoEncoderConfig): VideoOut {
  let failure: Error | null = null;
  const out: VideoOut = {
    encoder: null as unknown as VideoEncoder,
    items: [],
    meta: null,
    width: config.width,
    height: config.height,
    failure: () => failure,
  };
  out.encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      out.items.push({ data, ts: chunk.timestamp, dur: chunk.duration ?? 0, key: chunk.type === 'key' });
      const dc = metadata?.decoderConfig;
      if (dc && !out.meta) {
        out.meta = {
          codec: dc.codec,
          description: dc.description
            ? new Uint8Array(
                dc.description instanceof ArrayBuffer
                  ? dc.description.slice(0)
                  : (dc.description as ArrayBufferView).buffer.slice(
                      (dc.description as ArrayBufferView).byteOffset,
                      (dc.description as ArrayBufferView).byteOffset + (dc.description as ArrayBufferView).byteLength
                    )
              )
            : undefined,
        };
      }
    },
    error: (e) => {
      failure = e instanceof Error ? e : new Error(String(e));
    },
  });
  out.encoder.configure(config);
  return out;
}

async function encodeFrame(out: VideoOut, frame: VideoFrame, keyFrame: boolean) {
  const failure = out.failure();
  if (failure) throw failure;
  out.encoder.encode(frame, { keyFrame });
  while (out.encoder.encodeQueueSize > 4 && !out.failure()) await waitFor(out.encoder, 'dequeue');
}

/** Converts encoder output (decode order, µs) into MP4 samples. */
function toSamples(items: EncodedItem[], timescale: number): OutSample[] {
  const tick = (us: number) => Math.round((us * timescale) / US);
  const ptsTicks = items.map((i) => tick(i.ts));
  const sorted = [...ptsTicks].sort((a, b) => a - b);
  return items.map((item, i) => {
    const dts = sorted[i];
    const next = i + 1 < items.length ? sorted[i + 1] : dts + Math.max(1, tick(item.dur));
    return {
      data: item.data,
      dts,
      ctsOffset: ptsTicks[i] - dts,
      duration: Math.max(1, next - dts),
      isKey: item.key,
    };
  });
}

function vpcC(codec: string): Uint8Array {
  const [, profile, level, depth] = codec.split('.').map((x) => parseInt(x, 10));
  return Uint8Array.of(1, 0, 0, 0, profile || 0, level || 10, ((depth || 8) << 4) | (1 << 1), 1, 1, 1, 0, 0);
}

function videoSampleEntry(meta: VideoOut['meta'], width: number, height: number): Uint8Array {
  if (!meta) throw new Error('The video encoder produced no output.');
  const c = meta.codec;
  if (c.startsWith('avc')) return visualSampleEntry('avc1', width, height, 'avcC', meta.description!);
  if (c.startsWith('hvc') || c.startsWith('hev')) return visualSampleEntry('hvc1', width, height, 'hvcC', meta.description!);
  if (c.startsWith('vp09')) {
    const entry = visualSampleEntry('vp09', width, height, 'vpcC', vpcC(c));
    // vpcC is a full box; visualSampleEntry wrote its payload verbatim (version 1, flags 0 included).
    return entry;
  }
  if (c.startsWith('av01') && meta.description) return visualSampleEntry('av01', width, height, 'av1C', meta.description);
  throw new Error(`Unsupported output codec ${c}`);
}

async function finishVideo(out: VideoOut, timescale: number, matrix?: number[]): Promise<OutTrack> {
  await out.encoder.flush();
  const failure = out.failure();
  if (failure) throw failure;
  out.encoder.close();
  return {
    type: 'video',
    timescale,
    sampleEntry: videoSampleEntry(out.meta, out.width, out.height),
    width: out.width,
    height: out.height,
    matrix,
    samples: toSamples(out.items, timescale),
  };
}

function rotationMatrix(rotation: number, w: number, h: number): number[] {
  const F = 0x10000;
  const W = 0x40000000;
  switch (rotation) {
    case 90:
      return [0, F, 0, -F, 0, 0, h * F, 0, W];
    case 180:
      return [-F, 0, 0, 0, -F, 0, w * F, h * F, W];
    case 270:
      return [0, -F, 0, F, 0, 0, 0, w * F, W];
    default:
      return [F, 0, 0, 0, F, 0, 0, 0, W];
  }
}

// ---------------------------------------------------------------------------------------------
// Quality
// ---------------------------------------------------------------------------------------------

function maxShortSide(quality: TrimQuality): number {
  switch (quality) {
    case 'high':
      return 1080;
    case 'medium':
      return 720;
    case 'low':
      return 540;
    default:
      return Infinity;
  }
}

function targetBitrate(quality: TrimQuality, width: number, height: number, fps: number, sourceBitrate: number): number {
  const pixelsPerSecond = width * height * (fps > 0 ? fps : 30);
  const factor = quality === 'high' ? 0.12 : quality === 'medium' ? 0.08 : quality === 'low' ? 0.05 : 0.2;
  const estimate = pixelsPerSecond * factor;
  if (quality === 'highest' || quality === 'passthrough') {
    return sourceBitrate > 0 ? Math.max(sourceBitrate * 1.25, 1_000_000) : estimate;
  }
  return sourceBitrate > 0 ? Math.min(estimate, sourceBitrate * 1.25) : estimate;
}

// ---------------------------------------------------------------------------------------------
// Trim
// ---------------------------------------------------------------------------------------------

export async function trimVideo(
  blob: Blob,
  options: { startTime: number; endTime: number; quality: TrimQuality; removeAudio: boolean },
  hooks: Hooks
): Promise<EngineResult> {
  const movie = await openMovie(blob);
  const video = videoTrackOf(movie);
  if (!video) throw new Error('No video track found in this file.');
  const audio = options.removeAudio ? undefined : audioTrackOf(movie);
  const duration = movie.duration || trackDuration(video);
  const start = Math.max(0, options.startTime);
  const end = Math.min(options.endTime, duration);
  if (!(end > start)) throw new Error(`Invalid trim range: ${start} → ${end}`);

  const reader = new SampleReader(blob);
  const audioReader = new SampleReader(blob);
  const keyIdx = keyIndexAtOrBefore(video, start);
  const lastIdx = lastIndexBefore(video, end);
  if (lastIdx < keyIdx) throw new Error('No video frames in the selected range.');
  const keyPts = pts(video, video.samples[keyIdx]);
  const display = displaySize(video);

  const copy =
    options.quality === 'passthrough' ||
    (options.quality === 'highest' && Math.abs(keyPts - start) < 1e-3);

  const tracks: OutTrack[] = [];
  let width = display.width;
  let height = display.height;

  if (copy) {
    tracks.push(
      await copyRange(video, reader, keyIdx, lastIdx, start, end, hooks, (p) => hooks.onProgress(p * 0.95))
    );
  } else {
    if (!(await canDecodeVideo(video))) throw new Error(`This browser cannot decode ${video.codec}.`);
    const fps = trackFrameRate(video);
    const scale = Math.min(1, maxShortSide(options.quality) / Math.min(video.codedWidth, video.codedHeight));
    const w = even(video.codedWidth * scale);
    const h = even(video.codedHeight * scale);
    const config = await pickVideoEncoder(
      w,
      h,
      targetBitrate(options.quality, w, h, fps, trackBitrate(video)),
      fps,
      video.codec.startsWith('hvc') || video.codec.startsWith('hev')
    );
    const out = createVideoOut(config);
    const needsCanvas = w !== video.codedWidth || h !== video.codedHeight;
    const canvas = needsCanvas ? new OffscreenCanvas(w, h) : null;
    const ctx = canvas?.getContext('2d') ?? null;
    const keyEvery = Math.max(1, Math.round((fps > 0 ? fps : 30) * 2));
    let count = 0;
    try {
      for await (const frame of decodeVideo(video, reader, keyIdx, lastIdx, start, end, hooks)) {
        try {
          check(hooks);
          const time = frame.timestamp / US - start;
          const dur = (frame.duration ?? 0) / US;
          const timestamp = Math.round(Math.max(0, time) * US);
          const duration = Math.round(Math.max(0, Math.min(dur || 1 / 30, end - start - time)) * US);
          if (ctx && canvas) {
            ctx.drawImage(frame, 0, 0, w, h);
            const scaled = new VideoFrame(canvas, { timestamp, duration });
            await encodeFrame(out, scaled, count % keyEvery === 0).finally(() => scaled.close());
          } else {
            const shifted = new VideoFrame(frame, { timestamp, duration });
            await encodeFrame(out, shifted, count % keyEvery === 0).finally(() => shifted.close());
          }
          count++;
          hooks.onProgress(Math.min(0.95, (time + dur) / (end - start)) * 0.95);
        } finally {
          frame.close();
        }
      }
      if (!count) throw new Error('No video frames could be decoded in the selected range.');
      tracks.push(await finishVideo(out, video.timescale, rotationMatrix(video.rotation, w, h)));
    } finally {
      if (out.encoder.state !== 'closed') out.encoder.close();
    }
    const scaledDisplay = video.rotation % 180 ? { width: h, height: w } : { width: w, height: h };
    width = scaledDisplay.width;
    height = scaledDisplay.height;
  }

  if (audio) {
    const range = audioCopyRange(audio, start, end);
    if (range) tracks.push(await copyRange(audio, audioReader, range[0], range[1], start, end, hooks));
  }

  check(hooks);
  return { blob: writeMp4(tracks), width, height, duration: end - start };
}

// ---------------------------------------------------------------------------------------------
// Audio (merge)
// ---------------------------------------------------------------------------------------------

async function canDecodeAudio(t: Track): Promise<boolean> {
  if (typeof AudioDecoder === 'undefined') return false;
  try {
    return !!(await AudioDecoder.isConfigSupported(audioDecoderConfig(t))).supported;
  } catch {
    return false;
  }
}

function audioDecoderConfig(t: Track): AudioDecoderConfig {
  return {
    codec: t.codec,
    sampleRate: t.sampleRate || AUDIO_RATE,
    numberOfChannels: t.channels || 2,
    ...(t.description ? { description: t.description } : {}),
  };
}

/** Renders [start, end) of an audio track into a 48 kHz stereo AudioBuffer (silence if none). */
async function renderAudio(
  t: Track | undefined,
  blob: Blob,
  start: number,
  end: number,
  hooks: Hooks
): Promise<AudioBuffer> {
  const length = Math.max(1, Math.round((end - start) * AUDIO_RATE));
  const ctx = new OfflineAudioContext(AUDIO_CHANNELS, length, AUDIO_RATE);
  if (t && (await canDecodeAudio(t))) {
    const reader = new SampleReader(blob);
    const pending: AudioData[] = [];
    let failure: Error | null = null;
    const decoder = new AudioDecoder({
      output: (data) => pending.push(data),
      error: (e) => {
        failure = e instanceof Error ? e : new Error(String(e));
      },
    });
    const schedule = () => {
      while (pending.length) {
        const data = pending.shift()!;
        try {
          const when = data.timestamp / US - start;
          const frames = data.numberOfFrames;
          const buffer = ctx.createBuffer(data.numberOfChannels, frames, data.sampleRate);
          for (let c = 0; c < data.numberOfChannels; c++) {
            const plane = new Float32Array(frames);
            data.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
            buffer.copyToChannel(plane, c);
          }
          const node = ctx.createBufferSource();
          node.buffer = buffer;
          node.connect(ctx.destination);
          if (when < 0) {
            if (-when < buffer.duration) node.start(0, -when);
          } else if (when < end - start) {
            node.start(when);
          }
        } finally {
          data.close();
        }
      }
    };
    try {
      decoder.configure(audioDecoderConfig(t));
      const range = audioCopyRange(t, start, end);
      if (range) {
        // One extra packet of pre-roll so the first frame decodes fully.
        for (let i = Math.max(0, range[0] - 1); i <= range[1]; i++) {
          check(hooks);
          if (failure) throw failure;
          const s = t.samples[i];
          decoder.decode(
            new EncodedAudioChunk({
              type: 'key',
              timestamp: Math.round(pts(t, s) * US),
              duration: Math.round((s.duration / t.timescale) * US),
              data: await reader.read(s),
            })
          );
          if (decoder.decodeQueueSize > 20) await waitFor(decoder, 'dequeue');
          schedule();
        }
        await decoder.flush();
        if (failure) throw failure;
        schedule();
      }
    } finally {
      pending.forEach((d) => d.close());
      if (decoder.state !== 'closed') decoder.close();
    }
  }
  return ctx.startRendering();
}

type AudioOut = {
  encoder: AudioEncoder;
  items: EncodedItem[];
  description?: Uint8Array;
  codec: 'aac' | 'opus';
  bitrate: number;
  failure: () => Error | null;
  written: number;
};

async function createAudioOut(): Promise<AudioOut | null> {
  if (typeof AudioEncoder === 'undefined') return null;
  const bitrate = 192_000;
  for (const [codec, kind] of [
    ['mp4a.40.2', 'aac'],
    ['opus', 'opus'],
  ] as const) {
    const config: AudioEncoderConfig = { codec, sampleRate: AUDIO_RATE, numberOfChannels: AUDIO_CHANNELS, bitrate };
    try {
      if (!(await AudioEncoder.isConfigSupported(config)).supported) continue;
    } catch {
      continue;
    }
    let failure: Error | null = null;
    const out: AudioOut = {
      encoder: null as unknown as AudioEncoder,
      items: [],
      codec: kind,
      bitrate,
      failure: () => failure,
      written: 0,
    };
    out.encoder = new AudioEncoder({
      output: (chunk, metadata) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        out.items.push({ data, ts: chunk.timestamp, dur: chunk.duration ?? 0, key: true });
        const d = metadata?.decoderConfig?.description;
        if (d && !out.description) {
          out.description = new Uint8Array(
            d instanceof ArrayBuffer ? d.slice(0) : (d as ArrayBufferView).buffer.slice((d as ArrayBufferView).byteOffset, (d as ArrayBufferView).byteOffset + (d as ArrayBufferView).byteLength)
          );
        }
      },
      error: (e) => {
        failure = e instanceof Error ? e : new Error(String(e));
      },
    });
    out.encoder.configure(config);
    return out;
  }
  return null;
}

async function encodeAudioBuffer(out: AudioOut, buffer: AudioBuffer, hooks: Hooks) {
  const CHUNK = 4800;
  const channels = buffer.numberOfChannels;
  const planes = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  for (let pos = 0; pos < buffer.length; pos += CHUNK) {
    check(hooks);
    const failure = out.failure();
    if (failure) throw failure;
    const frames = Math.min(CHUNK, buffer.length - pos);
    const data = new Float32Array(frames * channels);
    for (let c = 0; c < channels; c++) data.set(planes[c].subarray(pos, pos + frames), c * frames);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: AUDIO_RATE,
      numberOfFrames: frames,
      numberOfChannels: channels,
      timestamp: Math.round((out.written / AUDIO_RATE) * US),
      data,
    });
    out.encoder.encode(audioData);
    audioData.close();
    out.written += frames;
    if (out.encoder.encodeQueueSize > 20) await waitFor(out.encoder, 'dequeue');
  }
}

async function finishAudio(out: AudioOut, duration: number): Promise<OutTrack> {
  await out.encoder.flush();
  const failure = out.failure();
  if (failure) throw failure;
  out.encoder.close();
  let sampleEntry: Uint8Array;
  let editMediaTime = 0;
  if (out.codec === 'aac') {
    // Default AudioSpecificConfig: AAC-LC, 48 kHz, stereo.
    sampleEntry = aacSampleEntry(out.description ?? Uint8Array.of(0x11, 0x90), AUDIO_CHANNELS, AUDIO_RATE, out.bitrate);
  } else {
    const d = out.description;
    const preSkip = d && d.length >= 12 ? d[10] | (d[11] << 8) : 312;
    sampleEntry = opusSampleEntry(AUDIO_CHANNELS, AUDIO_RATE, preSkip);
    editMediaTime = preSkip;
  }
  const samples = toSamples(out.items, AUDIO_RATE);
  // Some encoders report the first packet at a negative time (priming); rebase to 0.
  const base = samples.length ? samples[0].dts : 0;
  samples.forEach((s) => (s.dts -= base));
  return {
    type: 'audio',
    timescale: AUDIO_RATE,
    sampleEntry,
    width: 0,
    height: 0,
    samples,
    editMediaTime,
    editDuration: duration,
  };
}

// ---------------------------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------------------------

function drawLetterboxed(
  ctx: OffscreenCanvasRenderingContext2D,
  frame: VideoFrame,
  rotation: number,
  W: number,
  H: number
) {
  const fw = frame.displayWidth;
  const fh = frame.displayHeight;
  const rw = rotation % 180 ? fh : fw;
  const rh = rotation % 180 ? fw : fh;
  const scale = Math.min(W / rw, H / rh);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  if (rotation) ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(frame, (-fw * scale) / 2, (-fh * scale) / 2, fw * scale, fh * scale);
  ctx.restore();
}

export async function mergeVideos(
  blobs: Blob[],
  items: NativeMergeItem[],
  options: { quality: TrimQuality; removeAudio: boolean },
  hooks: Hooks
): Promise<EngineResult> {
  if (!hasWebCodecs()) {
    throw new Error('Merging on web needs WebCodecs (Chrome, Edge, Safari 16.4+, Firefox 130+).');
  }
  type Clip = { blob: Blob; video: Track; audio?: Track; start: number; end: number };
  const clips: Clip[] = [];
  for (let i = 0; i < items.length; i++) {
    const movie = await openMovie(blobs[i]);
    const video = videoTrackOf(movie);
    if (!video) throw new Error(`Clip #${i + 1} has no video track.`);
    if (!(await canDecodeVideo(video))) throw new Error(`This browser cannot decode clip #${i + 1} (${video.codec}).`);
    const duration = movie.duration || trackDuration(video);
    const start = Math.min(Math.max(0, items[i].startTime), duration);
    const end = items[i].endTime > 0 ? Math.min(items[i].endTime, duration) : duration;
    if (!(end > start)) throw new Error(`Clip #${i + 1}: empty range (${start} → ${end}).`);
    clips.push({ blob: blobs[i], video, audio: audioTrackOf(movie), start, end });
  }

  const first = displaySize(clips[0].video);
  const scale = Math.min(1, maxShortSide(options.quality) / Math.min(first.width, first.height));
  const W = even(first.width * scale);
  const H = even(first.height * scale);
  const total = clips.reduce((sum, c) => sum + (c.end - c.start), 0);
  const fps = Math.max(...clips.map((c) => trackFrameRate(c.video)));
  const maxBitrate = Math.max(...clips.map((c) => trackBitrate(c.video)));
  const config = await pickVideoEncoder(W, H, targetBitrate(options.quality, W, H, fps, maxBitrate), fps, false);
  const videoOut = createVideoOut(config);
  const withAudio = !options.removeAudio && clips.some((c) => c.audio);
  const audioOut = withAudio ? await createAudioOut() : null;

  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d')!;
  const keyEvery = Math.max(1, Math.round((fps > 0 ? fps : 30) * 2));
  let offset = 0;
  let count = 0;
  try {
    for (const clip of clips) {
      const length = clip.end - clip.start;
      const reader = new SampleReader(clip.blob);
      const from = keyIndexAtOrBefore(clip.video, clip.start);
      const to = lastIndexBefore(clip.video, clip.end);
      let firstInClip = true;
      for await (const frame of decodeVideo(clip.video, reader, from, to, clip.start, clip.end, hooks)) {
        try {
          const local = Math.max(0, frame.timestamp / US - clip.start);
          if (local >= length) continue;
          const dur = Math.min((frame.duration ?? 0) / US || 1 / 30, length - local);
          drawLetterboxed(ctx, frame, clip.video.rotation, W, H);
          const out = new VideoFrame(canvas, {
            timestamp: Math.round((offset + local) * US),
            duration: Math.round(dur * US),
          });
          await encodeFrame(videoOut, out, firstInClip || count % keyEvery === 0).finally(() => out.close());
          firstInClip = false;
          count++;
          hooks.onProgress(Math.min(0.97, (offset + local + dur) / total) * (audioOut ? 0.9 : 0.97));
        } finally {
          frame.close();
        }
      }
      if (audioOut) {
        const buffer = await renderAudio(clip.audio, clip.blob, clip.start, clip.end, hooks);
        await encodeAudioBuffer(audioOut, buffer, hooks);
      }
      offset += length;
    }
    const tracks: OutTrack[] = [await finishVideo(videoOut, 90_000)];
    if (audioOut) tracks.push(await finishAudio(audioOut, total));
    check(hooks);
    return { blob: writeMp4(tracks), width: W, height: H, duration: total };
  } finally {
    if (videoOut.encoder.state !== 'closed') videoOut.encoder.close();
    if (audioOut && audioOut.encoder.state !== 'closed') audioOut.encoder.close();
  }
}

