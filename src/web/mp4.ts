// Minimal, dependency-free MP4/MOV demuxer + muxer used by the web engine.
// Supports progressive (non-fragmented) ISO-BMFF / QuickTime files.

export type Sample = {
  /** Byte offset in the file. */
  offset: number;
  size: number;
  /** Decode timestamp (track timescale). */
  dts: number;
  /** Composition timestamp (track timescale). */
  cts: number;
  duration: number;
  isKey: boolean;
};

export type Track = {
  id: number;
  type: 'video' | 'audio';
  timescale: number;
  /** WebCodecs codec string (e.g. avc1.64001f, mp4a.40.2). */
  codec: string;
  /** avcC / hvcC / vpcC / av1C payload, or AudioSpecificConfig for AAC. */
  description?: Uint8Array;
  /** Raw stsd sample entry box (header included), reusable when copying samples. */
  sampleEntry: Uint8Array;
  /** Coded size (sample entry). */
  codedWidth: number;
  codedHeight: number;
  /** tkhd transformation matrix (9 x int32), kept when re-encoding. */
  matrix: number[];
  rotation: number;
  sampleRate: number;
  channels: number;
  samples: Sample[];
  /**
   * Presentation offset: presentation time = (cts - mediaTimeOffset) / timescale + emptyDelay.
   * Taken from the first edit list entry.
   */
  mediaTimeOffset: number;
  emptyDelay: number;
};

export type Movie = {
  duration: number;
  tracks: Track[];
  brand: string;
};

export class UnsupportedFileError extends Error {}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

type BoxInfo = { type: string; start: number; size: number; header: number };

function readBoxHeader(view: DataView, pos: number, end: number): BoxInfo | null {
  if (pos + 8 > end) return null;
  let size = view.getUint32(pos);
  const type = String.fromCharCode(
    view.getUint8(pos + 4),
    view.getUint8(pos + 5),
    view.getUint8(pos + 6),
    view.getUint8(pos + 7)
  );
  let header = 8;
  if (size === 1) {
    size = Number(view.getBigUint64(pos + 8));
    header = 16;
  } else if (size === 0) {
    size = end - pos;
  }
  if (size < header || pos + size > end + 8) return null;
  return { type, start: pos, size: Math.min(size, end - pos), header };
}

function children(view: DataView, start: number, end: number): BoxInfo[] {
  const out: BoxInfo[] = [];
  let pos = start;
  while (pos < end) {
    const box = readBoxHeader(view, pos, end);
    if (!box) break;
    out.push(box);
    pos += box.size;
  }
  return out;
}

const find = (boxes: BoxInfo[], type: string) => boxes.find((b) => b.type === type);
const inner = (view: DataView, box: BoxInfo, skip = 0) => children(view, box.start + box.header + skip, box.start + box.size);

async function readRange(blob: Blob, start: number, end: number): Promise<ArrayBuffer> {
  return blob.slice(start, end).arrayBuffer();
}

/** Finds top-level boxes without loading the whole file. */
async function topLevelBoxes(blob: Blob): Promise<BoxInfo[]> {
  const out: BoxInfo[] = [];
  let pos = 0;
  while (pos + 8 <= blob.size) {
    const head = new DataView(await readRange(blob, pos, Math.min(pos + 16, blob.size)));
    let size = head.getUint32(0);
    const type = String.fromCharCode(head.getUint8(4), head.getUint8(5), head.getUint8(6), head.getUint8(7));
    let header = 8;
    if (size === 1) {
      size = Number(head.getBigUint64(8));
      header = 16;
    } else if (size === 0) {
      size = blob.size - pos;
    }
    if (size < 8) break;
    out.push({ type, start: pos, size, header });
    pos += size;
  }
  return out;
}

function avcCodecString(avcC: Uint8Array, prefix: string): string {
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `${prefix}.${hex(avcC[1])}${hex(avcC[2])}${hex(avcC[3])}`;
}

function hevcCodecString(hvcC: Uint8Array, prefix: string): string {
  const profileSpace = hvcC[1] >> 6;
  const tier = (hvcC[1] >> 5) & 1;
  const profile = hvcC[1] & 0x1f;
  let compat = ((hvcC[2] << 24) | (hvcC[3] << 16) | (hvcC[4] << 8) | hvcC[5]) >>> 0;
  let reversed = 0;
  for (let i = 0; i < 32; i++) {
    reversed = (reversed << 1) | (compat & 1);
    compat >>>= 1;
  }
  const level = hvcC[12];
  const constraints: string[] = [];
  for (let i = 6; i < 12; i++) constraints.push(hvcC[i].toString(16).toUpperCase());
  while (constraints.length > 1 && constraints[constraints.length - 1] === '0') constraints.pop();
  const space = ['', 'A', 'B', 'C'][profileSpace];
  return `${prefix}.${space}${profile}.${(reversed >>> 0).toString(16).toUpperCase()}.${tier ? 'H' : 'L'}${level}.${constraints.join('.')}`;
}

function vp9CodecString(vpcC: Uint8Array): string {
  // vpcC is a full box: version(1) flags(3) profile level bitDepth...
  const pad = (n: number) => String(n).padStart(2, '0');
  return `vp09.${pad(vpcC[4])}.${pad(vpcC[5])}.${pad(vpcC[6] >> 4)}`;
}

function av1CodecString(av1C: Uint8Array): string {
  const profile = av1C[1] >> 5;
  const level = av1C[1] & 0x1f;
  const tier = av1C[2] >> 7;
  const highBitDepth = (av1C[2] >> 6) & 1;
  const twelveBit = (av1C[2] >> 5) & 1;
  const bitDepth = profile === 2 && highBitDepth ? (twelveBit ? 12 : 10) : highBitDepth ? 10 : 8;
  return `av01.${profile}.${String(level).padStart(2, '0')}${tier ? 'H' : 'M'}.${String(bitDepth).padStart(2, '0')}`;
}

/** Parses an esds box payload and returns the AudioSpecificConfig + object type. */
function parseEsds(bytes: Uint8Array): { asc?: Uint8Array; objectType: number } {
  let pos = 4; // version + flags
  const readLen = () => {
    let len = 0;
    for (let i = 0; i < 4; i++) {
      const b = bytes[pos++];
      len = (len << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return len;
  };
  let objectType = 0x40;
  let asc: Uint8Array | undefined;
  while (pos < bytes.length) {
    const tag = bytes[pos++];
    const len = readLen();
    if (tag === 0x03) {
      pos += 2; // ES_ID
      const flags = bytes[pos++];
      if (flags & 0x80) pos += 2;
      if (flags & 0x40) pos += 1 + bytes[pos];
      if (flags & 0x20) pos += 2;
      continue; // descend into children
    }
    if (tag === 0x04) {
      objectType = bytes[pos];
      pos += 13;
      continue;
    }
    if (tag === 0x05) {
      asc = bytes.slice(pos, pos + len);
      break;
    }
    pos += len;
  }
  return { asc, objectType };
}

function matrixRotation(m: number[]): number {
  const a = m[0] / 65536;
  const b = m[1] / 65536;
  let deg = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  if (deg < 0) deg += 360;
  return deg % 360;
}

function parseTrack(view: DataView, bytes: Uint8Array, trak: BoxInfo, movieTimescale: number): Track | null {
  const trakKids = inner(view, trak);
  const tkhd = find(trakKids, 'tkhd');
  const mdia = find(trakKids, 'mdia');
  if (!tkhd || !mdia) return null;

  const tk = tkhd.start + tkhd.header;
  const tkVersion = view.getUint8(tk);
  const id = tkVersion === 1 ? view.getUint32(tk + 4 + 16) : view.getUint32(tk + 4 + 8);
  const matrixPos = tk + 4 + (tkVersion === 1 ? 32 : 20) + 16;
  const matrix: number[] = [];
  for (let i = 0; i < 9; i++) matrix.push(view.getInt32(matrixPos + i * 4));

  const mdiaKids = inner(view, mdia);
  const mdhd = find(mdiaKids, 'mdhd');
  const hdlr = find(mdiaKids, 'hdlr');
  const minf = find(mdiaKids, 'minf');
  if (!mdhd || !hdlr || !minf) return null;
  const md = mdhd.start + mdhd.header;
  const timescale = view.getUint8(md) === 1 ? view.getUint32(md + 4 + 16) : view.getUint32(md + 4 + 8);
  const handler = String.fromCharCode(...bytes.subarray(hdlr.start + hdlr.header + 8, hdlr.start + hdlr.header + 12));
  const type = handler === 'vide' ? 'video' : handler === 'soun' ? 'audio' : null;
  if (!type) return null;

  // Edit list → presentation offset.
  let mediaTimeOffset = 0;
  let emptyDelay = 0;
  const edts = find(trakKids, 'edts');
  const elst = edts && find(inner(view, edts), 'elst');
  if (elst) {
    const e = elst.start + elst.header;
    const version = view.getUint8(e);
    const count = view.getUint32(e + 4);
    let p = e + 8;
    for (let i = 0; i < count; i++) {
      const segDuration = version === 1 ? Number(view.getBigUint64(p)) : view.getUint32(p);
      const mediaTime = version === 1 ? Number(view.getBigInt64(p + 8)) : view.getInt32(p + 4);
      p += version === 1 ? 20 : 12;
      if (mediaTime === -1) {
        emptyDelay += segDuration / movieTimescale;
      } else {
        mediaTimeOffset = mediaTime;
        break;
      }
    }
  }

  const stbl = find(inner(view, minf), 'stbl');
  if (!stbl) return null;
  const st = inner(view, stbl);
  const stsd = find(st, 'stsd');
  if (!stsd) return null;
  const entry = readBoxHeader(view, stsd.start + stsd.header + 8, stsd.start + stsd.size);
  if (!entry) return null;
  const sampleEntry = bytes.slice(entry.start, entry.start + entry.size);

  let codec = entry.type;
  let description: Uint8Array | undefined;
  let codedWidth = 0;
  let codedHeight = 0;
  let sampleRate = 0;
  let channels = 0;

  if (type === 'video') {
    const v = entry.start + 8;
    codedWidth = view.getUint16(v + 24);
    codedHeight = view.getUint16(v + 26);
    const kids = children(view, entry.start + 8 + 78, entry.start + entry.size);
    const box = (t: string) => {
      const b = find(kids, t);
      return b ? bytes.slice(b.start + b.header, b.start + b.size) : undefined;
    };
    if (entry.type === 'avc1' || entry.type === 'avc3') {
      description = box('avcC');
      if (!description) return null;
      codec = avcCodecString(description, entry.type);
    } else if (entry.type === 'hvc1' || entry.type === 'hev1') {
      description = box('hvcC');
      if (!description) return null;
      codec = hevcCodecString(description, entry.type);
    } else if (entry.type === 'vp09') {
      const vpcC = box('vpcC');
      codec = vpcC ? vp9CodecString(vpcC) : 'vp09.00.10.08';
    } else if (entry.type === 'av01') {
      const av1C = box('av1C');
      description = av1C;
      codec = av1C ? av1CodecString(av1C) : 'av01.0.04M.08';
    }
  } else {
    const a = entry.start + 8;
    const version = view.getUint16(a + 8);
    channels = view.getUint16(a + 16);
    sampleRate = view.getUint32(a + 24) >>> 16;
    const headerLen = 8 + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0);
    const kids = children(view, entry.start + headerLen, entry.start + entry.size);
    let esdsBox = find(kids, 'esds');
    if (!esdsBox) {
      const wave = find(kids, 'wave');
      if (wave) esdsBox = find(inner(view, wave), 'esds');
    }
    if (entry.type === 'mp4a' && esdsBox) {
      const { asc, objectType } = parseEsds(bytes.slice(esdsBox.start + esdsBox.header, esdsBox.start + esdsBox.size));
      if (objectType === 0x6b || objectType === 0x69) {
        codec = 'mp3';
      } else {
        description = asc;
        const aot = asc && asc.length ? asc[0] >> 3 : 2;
        codec = `mp4a.40.${aot === 31 && asc ? 32 + (((asc[0] & 7) << 3) | (asc[1] >> 5)) : aot}`;
        if (asc && asc.length >= 2) {
          // Prefer the real rate / channels from the ASC.
          const freqIndex = ((asc[0] & 7) << 1) | (asc[1] >> 7);
          const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
          if (rates[freqIndex]) sampleRate = rates[freqIndex];
          const ch = (asc[1] >> 3) & 0xf;
          if (ch > 0 && ch < 8) channels = ch === 7 ? 8 : ch;
        }
      }
    } else if (entry.type === 'Opus') {
      codec = 'opus';
    }
  }

  // --- sample table -------------------------------------------------------------------------
  const full = (t: string) => {
    const b = find(st, t);
    return b ? b.start + b.header : -1;
  };

  const stszPos = full('stsz');
  const stz2Pos = full('stz2');
  const sizes: number[] = [];
  if (stszPos >= 0) {
    const fixed = view.getUint32(stszPos + 4);
    const count = view.getUint32(stszPos + 8);
    for (let i = 0; i < count; i++) sizes.push(fixed || view.getUint32(stszPos + 12 + i * 4));
  } else if (stz2Pos >= 0) {
    const fieldSize = view.getUint8(stz2Pos + 7);
    const count = view.getUint32(stz2Pos + 8);
    for (let i = 0; i < count; i++) {
      if (fieldSize === 16) sizes.push(view.getUint16(stz2Pos + 12 + i * 2));
      else if (fieldSize === 8) sizes.push(view.getUint8(stz2Pos + 12 + i));
      else sizes.push((view.getUint8(stz2Pos + 12 + (i >> 1)) >> (i & 1 ? 0 : 4)) & 0xf);
    }
  } else {
    return null;
  }
  const n = sizes.length;
  if (n === 0) return null;

  // chunk offsets
  const chunkOffsets: number[] = [];
  const stco = full('stco');
  const co64 = full('co64');
  if (stco >= 0) {
    const count = view.getUint32(stco + 4);
    for (let i = 0; i < count; i++) chunkOffsets.push(view.getUint32(stco + 8 + i * 4));
  } else if (co64 >= 0) {
    const count = view.getUint32(co64 + 4);
    for (let i = 0; i < count; i++) chunkOffsets.push(Number(view.getBigUint64(co64 + 8 + i * 8)));
  } else {
    return null;
  }

  // sample → chunk
  const stsc = full('stsc');
  const stscEntries: { first: number; perChunk: number }[] = [];
  if (stsc >= 0) {
    const count = view.getUint32(stsc + 4);
    for (let i = 0; i < count; i++) {
      stscEntries.push({ first: view.getUint32(stsc + 8 + i * 12), perChunk: view.getUint32(stsc + 12 + i * 12) });
    }
  }
  const offsets = new Array<number>(n);
  {
    let sample = 0;
    for (let e = 0; e < stscEntries.length && sample < n; e++) {
      const firstChunk = stscEntries[e].first - 1;
      const lastChunk = e + 1 < stscEntries.length ? stscEntries[e + 1].first - 1 : chunkOffsets.length;
      for (let c = firstChunk; c < lastChunk && sample < n; c++) {
        let off = chunkOffsets[c];
        for (let k = 0; k < stscEntries[e].perChunk && sample < n; k++) {
          offsets[sample] = off;
          off += sizes[sample];
          sample++;
        }
      }
    }
  }

  // decode times
  const stts = full('stts');
  const durations = new Array<number>(n).fill(0);
  if (stts >= 0) {
    const count = view.getUint32(stts + 4);
    let s = 0;
    for (let i = 0; i < count && s < n; i++) {
      const c = view.getUint32(stts + 8 + i * 8);
      const d = view.getUint32(stts + 12 + i * 8);
      for (let k = 0; k < c && s < n; k++) durations[s++] = d;
    }
  }

  // composition offsets
  const ctts = full('ctts');
  const ctsOffsets = new Array<number>(n).fill(0);
  if (ctts >= 0) {
    const version = view.getUint8(ctts);
    const count = view.getUint32(ctts + 4);
    let s = 0;
    for (let i = 0; i < count && s < n; i++) {
      const c = view.getUint32(ctts + 8 + i * 8);
      const o = version === 1 ? view.getInt32(ctts + 12 + i * 8) : view.getUint32(ctts + 12 + i * 8);
      for (let k = 0; k < c && s < n; k++) ctsOffsets[s++] = o;
    }
  }

  // sync samples (none = all key)
  const stss = full('stss');
  const keys = new Uint8Array(n);
  if (stss >= 0 && type === 'video') {
    const count = view.getUint32(stss + 4);
    for (let i = 0; i < count; i++) {
      const idx = view.getUint32(stss + 8 + i * 4) - 1;
      if (idx >= 0 && idx < n) keys[idx] = 1;
    }
  } else {
    keys.fill(1);
  }

  const samples: Sample[] = new Array(n);
  let dts = 0;
  for (let i = 0; i < n; i++) {
    samples[i] = {
      offset: offsets[i],
      size: sizes[i],
      dts,
      cts: dts + ctsOffsets[i],
      duration: durations[i],
      isKey: keys[i] === 1,
    };
    dts += durations[i];
  }

  return {
    id,
    type,
    timescale,
    codec,
    description,
    sampleEntry,
    codedWidth,
    codedHeight,
    matrix,
    rotation: matrixRotation(matrix),
    sampleRate,
    channels,
    samples,
    mediaTimeOffset,
    emptyDelay,
  };
}

/** Parses an MP4/MOV Blob. Only the moov box is read into memory. */
export async function parseMp4(blob: Blob): Promise<Movie> {
  const top = await topLevelBoxes(blob);
  if (top.some((b) => b.type === 'moof')) {
    throw new UnsupportedFileError('Fragmented MP4 is not supported by the built-in web engine.');
  }
  const moovInfo = top.find((b) => b.type === 'moov');
  if (!moovInfo) throw new UnsupportedFileError('Not an MP4/MOV file (no moov box).');
  const ftyp = top.find((b) => b.type === 'ftyp');
  let brand = 'isom';
  if (ftyp) {
    const f = new Uint8Array(await readRange(blob, ftyp.start + 8, ftyp.start + 12));
    brand = String.fromCharCode(...f);
  }

  const buffer = await readRange(blob, moovInfo.start, moovInfo.start + moovInfo.size);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const moov = { ...moovInfo, start: 0 };
  const moovKids = inner(view, moov);
  const mvhd = find(moovKids, 'mvhd');
  let movieTimescale = 1000;
  let movieDuration = 0;
  if (mvhd) {
    const p = mvhd.start + mvhd.header;
    const v1 = view.getUint8(p) === 1;
    movieTimescale = v1 ? view.getUint32(p + 20) : view.getUint32(p + 12);
    movieDuration = v1 ? Number(view.getBigUint64(p + 24)) : view.getUint32(p + 16);
  }
  const tracks = moovKids
    .filter((b) => b.type === 'trak')
    .map((t) => parseTrack(view, bytes, t, movieTimescale))
    .filter((t): t is Track => !!t);

  let duration = movieTimescale ? movieDuration / movieTimescale : 0;
  if (!duration) {
    duration = Math.max(0, ...tracks.map((t) => trackDuration(t)));
  }
  return { duration, tracks, brand };
}

/** Presentation time (seconds) of a sample. */
export const pts = (t: Track, s: Sample) => (s.cts - t.mediaTimeOffset) / t.timescale + t.emptyDelay;

export function trackDuration(t: Track): number {
  if (!t.samples.length) return 0;
  let end = 0;
  for (const s of t.samples) end = Math.max(end, pts(t, s) + s.duration / t.timescale);
  return end;
}

/** Reads sample payloads in batches (one Blob slice per contiguous run). */
export class SampleReader {
  private cacheStart = 0;
  private cache: Uint8Array = new Uint8Array(0);
  constructor(private blob: Blob, private windowSize = 8 * 1024 * 1024) {}

  async read(sample: Sample): Promise<Uint8Array> {
    const end = sample.offset + sample.size;
    if (sample.offset < this.cacheStart || end > this.cacheStart + this.cache.length) {
      const size = Math.max(this.windowSize, sample.size);
      this.cacheStart = sample.offset;
      this.cache = new Uint8Array(await readRange(this.blob, sample.offset, Math.min(this.blob.size, sample.offset + size)));
    }
    const from = sample.offset - this.cacheStart;
    return this.cache.slice(from, from + sample.size);
  }
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

export type OutSample = {
  data: Uint8Array;
  /** Decode timestamp in the track timescale. */
  dts: number;
  /** cts - dts (track timescale). */
  ctsOffset: number;
  duration: number;
  isKey: boolean;
};

export type OutTrack = {
  type: 'video' | 'audio';
  timescale: number;
  /** Complete stsd sample entry box. */
  sampleEntry: Uint8Array;
  width: number;
  height: number;
  matrix?: number[];
  samples: OutSample[];
  /**
   * Edit list: presentation starts at this media time (track timescale) and lasts
   * `editDuration` seconds. Used to hide pre-roll frames precisely.
   */
  editMediaTime?: number;
  editDuration?: number;
};

const IDENTITY = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
const enc = new TextEncoder();

class Writer {
  private chunks: Uint8Array[] = [];
  length = 0;
  bytes(b: Uint8Array) {
    this.chunks.push(b);
    this.length += b.length;
  }
  u8(v: number) {
    this.bytes(Uint8Array.of(v & 0xff));
  }
  u16(v: number) {
    this.bytes(Uint8Array.of((v >> 8) & 0xff, v & 0xff));
  }
  u32(v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0);
    this.bytes(b);
  }
  i32(v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v | 0);
    this.bytes(b);
  }
  u64(v: number) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(Math.max(0, Math.round(v))));
    this.bytes(b);
  }
  str(s: string) {
    this.bytes(enc.encode(s));
  }
  zeros(n: number) {
    this.bytes(new Uint8Array(n));
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.length);
    let p = 0;
    for (const c of this.chunks) {
      out.set(c, p);
      p += c.length;
    }
    return out;
  }
}

export function box(type: string, ...parts: (Uint8Array | ((w: Writer) => void))[]): Uint8Array {
  const w = new Writer();
  for (const p of parts) {
    if (typeof p === 'function') p(w);
    else w.bytes(p);
  }
  const body = w.done();
  const out = new Writer();
  out.u32(body.length + 8);
  out.str(type);
  out.bytes(body);
  return out.done();
}

const fullBox = (type: string, version: number, flags: number, ...parts: (Uint8Array | ((w: Writer) => void))[]) =>
  box(type, (w) => {
    w.u8(version);
    w.u8(flags >> 16);
    w.u16(flags & 0xffff);
  }, ...parts);

/** Builds an avc1/hvc1/… VisualSampleEntry with the given config box (avcC, hvcC, …). */
export function visualSampleEntry(type: string, width: number, height: number, configType: string, config: Uint8Array): Uint8Array {
  return box(type, (w) => {
    w.zeros(6);
    w.u16(1); // data_reference_index
    w.zeros(16);
    w.u16(width);
    w.u16(height);
    w.u32(0x00480000);
    w.u32(0x00480000);
    w.u32(0);
    w.u16(1); // frame count
    w.zeros(32); // compressor name
    w.u16(0x18);
    w.u16(0xffff);
  }, box(configType, config));
}

function esdsBox(asc: Uint8Array, bitrate: number): Uint8Array {
  const desc = (tag: number, payload: Uint8Array) => {
    const w = new Writer();
    w.u8(tag);
    w.u8(0x80);
    w.u8(0x80);
    w.u8(0x80);
    w.u8(payload.length);
    w.bytes(payload);
    return w.done();
  };
  const dsi = desc(0x05, asc);
  const dcd = (() => {
    const w = new Writer();
    w.u8(0x40); // AAC
    w.u8(0x15); // audio stream
    w.u8(0);
    w.u16(0); // buffer size
    w.u32(bitrate);
    w.u32(bitrate);
    w.bytes(dsi);
    return desc(0x04, w.done());
  })();
  const es = (() => {
    const w = new Writer();
    w.u16(1);
    w.u8(0);
    w.bytes(dcd);
    w.bytes(desc(0x06, Uint8Array.of(0x02)));
    return desc(0x03, w.done());
  })();
  return fullBox('esds', 0, 0, es);
}

function audioEntryHeader(w: Writer, channels: number, sampleRate: number) {
  w.zeros(6);
  w.u16(1);
  w.zeros(8);
  w.u16(channels);
  w.u16(16);
  w.zeros(4);
  w.u32((sampleRate & 0xffff) * 65536);
}

export function aacSampleEntry(asc: Uint8Array, channels: number, sampleRate: number, bitrate: number): Uint8Array {
  return box('mp4a', (w) => audioEntryHeader(w, channels, sampleRate), esdsBox(asc, bitrate));
}

export function opusSampleEntry(channels: number, sampleRate: number, preSkip = 312): Uint8Array {
  const dOps = box('dOps', (w) => {
    w.u8(0); // version
    w.u8(channels);
    w.u16(preSkip);
    w.u32(sampleRate);
    w.u16(0); // output gain
    w.u8(0); // mapping family
  });
  return box('Opus', (w) => audioEntryHeader(w, channels, 48000), dOps);
}

function stblFor(track: OutTrack, chunkOffsets: number[], use64: boolean): Uint8Array {
  const s = track.samples;
  // stts (run-length)
  const stts: [number, number][] = [];
  for (const x of s) {
    const last = stts[stts.length - 1];
    if (last && last[1] === x.duration) last[0]++;
    else stts.push([1, x.duration]);
  }
  const needCtts = s.some((x) => x.ctsOffset !== 0);
  const ctts: [number, number][] = [];
  if (needCtts) {
    for (const x of s) {
      const last = ctts[ctts.length - 1];
      if (last && last[1] === x.ctsOffset) last[0]++;
      else ctts.push([1, x.ctsOffset]);
    }
  }
  const allKey = s.every((x) => x.isKey);
  return box(
    'stbl',
    fullBox('stsd', 0, 0, (w) => w.u32(1), track.sampleEntry),
    fullBox('stts', 0, 0, (w) => {
      w.u32(stts.length);
      for (const [c, d] of stts) {
        w.u32(c);
        w.u32(d);
      }
    }),
    ...(needCtts
      ? [
          fullBox('ctts', 1, 0, (w) => {
            w.u32(ctts.length);
            for (const [c, o] of ctts) {
              w.u32(c);
              w.i32(o);
            }
          }),
        ]
      : []),
    ...(track.type === 'video' && !allKey
      ? [
          fullBox('stss', 0, 0, (w) => {
            const keys = s.map((x, i) => (x.isKey ? i + 1 : 0)).filter(Boolean);
            w.u32(keys.length);
            keys.forEach((k) => w.u32(k));
          }),
        ]
      : []),
    fullBox('stsc', 0, 0, (w) => {
      w.u32(1);
      w.u32(1);
      w.u32(1);
      w.u32(1);
    }),
    fullBox('stsz', 0, 0, (w) => {
      w.u32(0);
      w.u32(s.length);
      s.forEach((x) => w.u32(x.data.length));
    }),
    use64
      ? fullBox('co64', 0, 0, (w) => {
          w.u32(chunkOffsets.length);
          chunkOffsets.forEach((o) => w.u64(o));
        })
      : fullBox('stco', 0, 0, (w) => {
          w.u32(chunkOffsets.length);
          chunkOffsets.forEach((o) => w.u32(o));
        })
  );
}

const MOVIE_TIMESCALE = 1000;

function trackMediaDuration(t: OutTrack) {
  return t.samples.reduce((sum, x) => sum + x.duration, 0);
}

function trackPresentationDuration(t: OutTrack): number {
  if (t.editDuration !== undefined) return t.editDuration;
  return trackMediaDuration(t) / t.timescale;
}

function moovFor(tracks: OutTrack[], offsets: number[][], use64: boolean): Uint8Array {
  const movieDuration = Math.max(...tracks.map(trackPresentationDuration));
  return box(
    'moov',
    fullBox('mvhd', 0, 0, (w) => {
      w.u32(0);
      w.u32(0);
      w.u32(MOVIE_TIMESCALE);
      w.u32(Math.round(movieDuration * MOVIE_TIMESCALE));
      w.u32(0x00010000);
      w.u16(0x0100);
      w.zeros(10);
      IDENTITY.forEach((v) => w.i32(v));
      w.zeros(24);
      w.u32(tracks.length + 1);
    }),
    ...tracks.map((t, i) => {
      const presentation = trackPresentationDuration(t);
      const editMediaTime = t.editMediaTime ?? 0;
      const needEdit = t.editMediaTime !== undefined || t.editDuration !== undefined;
      return box(
        'trak',
        fullBox('tkhd', 0, 3, (w) => {
          w.u32(0);
          w.u32(0);
          w.u32(i + 1);
          w.u32(0);
          w.u32(Math.round(presentation * MOVIE_TIMESCALE));
          w.zeros(8);
          w.u16(0);
          w.u16(0);
          w.u16(t.type === 'audio' ? 0x0100 : 0);
          w.u16(0);
          (t.matrix ?? IDENTITY).forEach((v) => w.i32(v));
          w.u32(t.type === 'video' ? t.width * 65536 : 0);
          w.u32(t.type === 'video' ? t.height * 65536 : 0);
        }),
        ...(needEdit
          ? [
              box(
                'edts',
                fullBox('elst', 0, 0, (w) => {
                  w.u32(1);
                  w.u32(Math.round(presentation * MOVIE_TIMESCALE));
                  w.i32(Math.max(0, Math.round(editMediaTime)));
                  w.u16(1);
                  w.u16(0);
                })
              ),
            ]
          : []),
        box(
          'mdia',
          fullBox('mdhd', 0, 0, (w) => {
            w.u32(0);
            w.u32(0);
            w.u32(t.timescale);
            w.u32(trackMediaDuration(t));
            w.u16(0x55c4); // 'und'
            w.u16(0);
          }),
          fullBox('hdlr', 0, 0, (w) => {
            w.u32(0);
            w.str(t.type === 'video' ? 'vide' : 'soun');
            w.zeros(12);
            w.str(t.type === 'video' ? 'VideoHandler\0' : 'SoundHandler\0');
          }),
          box(
            'minf',
            t.type === 'video'
              ? fullBox('vmhd', 0, 1, (w) => w.zeros(8))
              : fullBox('smhd', 0, 0, (w) => w.zeros(4)),
            box('dinf', fullBox('dref', 0, 0, (w) => w.u32(1), fullBox('url ', 0, 1))),
            stblFor(t, offsets[i], use64)
          )
        )
      );
    })
  );
}

/** Writes a faststart MP4 (moov before mdat), samples interleaved by time. */
export function writeMp4(tracks: OutTrack[]): Blob {
  const ftyp = box('ftyp', (w) => {
    w.str('isom');
    w.u32(0x200);
    w.str('isomiso2avc1mp41');
  });

  // Interleave samples by decode time across tracks.
  type Item = { track: number; index: number; time: number };
  const order: Item[] = [];
  tracks.forEach((t, ti) => t.samples.forEach((s, si) => order.push({ track: ti, index: si, time: s.dts / t.timescale })));
  order.sort((a, b) => a.time - b.time || a.track - b.track);

  const relative: number[][] = tracks.map((t) => new Array(t.samples.length));
  let mdatSize = 0;
  for (const it of order) {
    relative[it.track][it.index] = mdatSize;
    mdatSize += tracks[it.track].samples[it.index].data.length;
  }

  const largeMdat = mdatSize + 8 > 0xffffffff;
  const mdatHeader = largeMdat ? 16 : 8;
  const sizeGuess = moovFor(tracks, relative, true).length; // upper bound with co64
  const use64 = ftyp.length + sizeGuess + mdatHeader + mdatSize > 0xffffffff;
  const moovSize = moovFor(tracks, relative, use64).length;
  const base = ftyp.length + moovSize + mdatHeader;
  const absolute = relative.map((arr) => arr.map((o) => o + base));
  const moov = moovFor(tracks, absolute, use64);

  const header = new Writer();
  if (largeMdat) {
    header.u32(1);
    header.str('mdat');
    header.u64(mdatSize + 16);
  } else {
    header.u32(mdatSize + 8);
    header.str('mdat');
  }
  const parts: BlobPart[] = [ftyp as BlobPart, moov as BlobPart, header.done() as BlobPart];
  for (const it of order) parts.push(tracks[it.track].samples[it.index].data as BlobPart);
  return new Blob(parts, { type: 'video/mp4' });
}
