const listeners: Array<(e: { id: string; progress: number }) => void> = [];

jest.mock('../UniversalVideoTrimModule', () => ({
  __esModule: true,
  default: {
    addListener: jest.fn((_name: string, fn: (e: { id: string; progress: number }) => void) => {
      listeners.push(fn);
      return { remove: jest.fn(() => listeners.splice(listeners.indexOf(fn), 1)) };
    }),
    trim: jest.fn(async (uri: string, opts: { id: string; startTime: number; endTime: number }) => {
      listeners.forEach((l) => l({ id: opts.id, progress: 0.5 }));
      listeners.forEach((l) => l({ id: 'someone-else', progress: 0.9 }));
      return { uri: `${uri}.out.mp4`, duration: opts.endTime - opts.startTime, size: 1, width: 1, height: 1, startTime: opts.startTime, endTime: opts.endTime };
    }),
    cancelTrim: jest.fn(async () => true),
    download: jest.fn(async (url: string) => `file:///cache/${url.split('/').pop()}`),
    merge: jest.fn(async (items: unknown[], opts: { id: string }) => {
      listeners.forEach((l) => l({ id: opts.id, progress: 1 }));
      return { uri: 'file:///merged.mp4', duration: 1, size: 1, width: 1, height: 1, clips: items.length };
    }),
    getVideoInfo: jest.fn(async () => ({ duration: 10 })),
    isValidVideo: jest.fn(async () => {
      throw new Error('boom');
    }),
    getThumbnails: jest.fn(async (_uri: string, times: number[]) => times.map((time) => ({ uri: 'x', time, width: 1, height: 1 }))),
  },
}));

import Module from '../UniversalVideoTrimModule';
import { downloadVideo, formatTime, getThumbnails, isValidVideo, mergeVideos, startTrim, trim } from '../api';

const mocked = Module as jest.Mocked<typeof Module>;

describe('trim', () => {
  beforeEach(() => jest.clearAllMocks());

  it('passes defaults to the native module', async () => {
    const result = await trim('file:///a.mp4', { startTime: 1.25, endTime: 3 });
    expect(result.duration).toBeCloseTo(1.75);
    expect(mocked.trim).toHaveBeenCalledWith(
      'file:///a.mp4',
      expect.objectContaining({ startTime: 1.25, endTime: 3, quality: 'highest', removeAudio: false, saveToGallery: false, albumName: null, fileName: null })
    );
  });

  it('routes progress only for its own job and unsubscribes', async () => {
    const onProgress = jest.fn();
    await trim('file:///a.mp4', { startTime: 0, endTime: 1, onProgress });
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith(0.5);
    expect(listeners).toHaveLength(0);
  });

  it('rejects invalid ranges synchronously', () => {
    expect(() => startTrim('x', { startTime: 2, endTime: 1 })).toThrow(/greater/);
    expect(() => startTrim('x', { startTime: -1, endTime: 1 })).toThrow(/>= 0/);
    expect(() => startTrim('x', { startTime: NaN, endTime: 1 })).toThrow(/finite/);
  });

  it('cancels by job id', async () => {
    const job = startTrim('x', { startTime: 0, endTime: 1 });
    await job.cancel();
    expect(mocked.cancelTrim).toHaveBeenCalledWith(job.id);
    await expect(job.promise).rejects.toThrow(/canceled/);
    expect(mocked.trim).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it('isValidVideo never throws', async () => {
    await expect(isValidVideo('bad')).resolves.toBe(false);
  });

  it('getThumbnails spreads evenly across the duration', async () => {
    const thumbs = await getThumbnails('x', { count: 5 });
    expect(thumbs.map((t) => t.time)).toEqual([1, 3, 5, 7, 9]);
  });

  it('formatTime', () => {
    expect(formatTime(0)).toBe('0:00.000');
    expect(formatTime(61.5)).toBe('1:01.500');
    expect(formatTime(3723.042)).toBe('1:02:03.042');
    expect(formatTime(5.4, false)).toBe('0:05');
  });
});

describe('remote URLs', () => {
  beforeEach(() => jest.clearAllMocks());

  it('downloads a URL once even when requested in parallel', async () => {
    const url = 'https://cdn.example.com/once.mp4';
    const [a, b] = await Promise.all([downloadVideo(url), downloadVideo(url)]);
    expect(a).toBe('file:///cache/once.mp4');
    expect(b).toBe(a);
    expect(mocked.download).toHaveBeenCalledTimes(1);
  });

  it('leaves local URIs alone', async () => {
    await expect(downloadVideo('file:///x.mp4')).resolves.toBe('file:///x.mp4');
    expect(mocked.download).not.toHaveBeenCalled();
  });

  it('trim() on a URL trims the downloaded file and scales progress', async () => {
    const progress: number[] = [];
    await trim('https://cdn.example.com/clip.mp4', { startTime: 1, endTime: 2, onProgress: (p) => progress.push(p) });
    expect(mocked.trim).toHaveBeenCalledWith('file:///cache/clip.mp4', expect.anything());
    expect(Math.max(...progress)).toBeLessThanOrEqual(1);
    expect(progress.some((p) => p > 0.35)).toBe(true);
  });
});

describe('mergeVideos', () => {
  beforeEach(() => jest.clearAllMocks());

  it('normalizes sources, keeps duplicates and downloads each URL once', async () => {
    const a = 'https://cdn.example.com/a.mp4';
    const result = await mergeVideos([a, { uri: 'file:///b.mp4', startTime: 2, endTime: 4 }, a]);
    expect(result.clips).toBe(3);
    expect(mocked.merge).toHaveBeenCalledWith(
      [
        { uri: 'file:///cache/a.mp4', startTime: 0, endTime: -1 },
        { uri: 'file:///b.mp4', startTime: 2, endTime: 4 },
        { uri: 'file:///cache/a.mp4', startTime: 0, endTime: -1 },
      ],
      expect.objectContaining({ quality: 'highest', temp: false })
    );
    expect(mocked.download).toHaveBeenCalledTimes(1);
  });

  it('validates input', () => {
    expect(() => mergeVideos([])).toThrow(/at least one/);
    expect(() => mergeVideos([{ uri: 'x', startTime: 3, endTime: 1 }])).toThrow(/greater/);
  });
});
