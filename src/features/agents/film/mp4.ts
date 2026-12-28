/** Wraps encoded video chunks in an MP4 file with one video track, its index first so it plays while loading. */

export interface Mp4Sample {
  data: Uint8Array;
  key: boolean;
  /** Presentation time in frames. */
  frame: number;
}

export interface Mp4Track {
  width: number;
  height: number;
  fps: number;
  /** `avcC` contents: the decoder configuration the encoder reported. */
  config: Uint8Array;
  /** In decoding order. */
  samples: readonly Mp4Sample[];
}

type Part = Uint8Array | number[];

const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const zeros = (n: number) => Array.from({ length: n }, () => 0);
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

function concat(parts: readonly Part[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function box(type: string, ...parts: Part[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 8);
  return concat([u32(size), ascii(type), ...parts]);
}

const fullBox = (type: string, flags: number, ...parts: Part[]) => box(type, u32(flags), ...parts);

function table(type: string, rows: readonly number[][], version = 0): Uint8Array {
  return fullBox(
    type,
    version << 24,
    u32(rows.length),
    rows.flatMap((row) => row.flatMap(u32)),
  );
}

/** Runs of the same value, as MP4 stores them. */
function runs(values: readonly number[]): number[][] {
  const out: number[][] = [];
  for (const value of values) {
    const last = out.at(-1);
    if (last && last[1] === value) last[0]!++;
    else out.push([1, value]);
  }
  return out;
}

export function mp4(track: Mp4Track): Uint8Array<ArrayBuffer> {
  const { width, height, fps, samples } = track;
  // 1000 units a frame leaves room for any frame rate players convert to.
  const unit = 1000;
  const scale = fps * unit;
  const duration = samples.length * unit;
  const offsets = samples.map((sample, i) => (sample.frame - i) * unit);

  const entry = box(
    "avc1",
    zeros(6),
    u16(1),
    zeros(16),
    u16(width),
    u16(height),
    u32(0x480000),
    u32(0x480000),
    zeros(4),
    u16(1),
    zeros(32),
    u16(24),
    u16(0xffff),
    box("avcC", track.config),
  );
  const moov = (data: number) =>
    box(
      "moov",
      fullBox(
        "mvhd",
        0,
        zeros(8),
        u32(scale),
        u32(duration),
        u32(0x10000),
        u16(0x100),
        zeros(10),
        MATRIX,
        zeros(24),
        u32(2),
      ),
      box(
        "trak",
        fullBox(
          "tkhd",
          3,
          zeros(8),
          u32(1),
          zeros(4),
          u32(duration),
          zeros(16),
          MATRIX,
          u32(width << 16),
          u32(height << 16),
        ),
        box(
          "mdia",
          fullBox("mdhd", 0, zeros(8), u32(scale), u32(duration), u16(0x55c4), zeros(2)),
          fullBox("hdlr", 0, zeros(4), ascii("vide"), zeros(12), ascii("Video\0")),
          box(
            "minf",
            fullBox("vmhd", 1, zeros(8)),
            box("dinf", fullBox("dref", 0, u32(1), fullBox("url ", 1))),
            box(
              "stbl",
              fullBox("stsd", 0, u32(1), entry),
              table("stts", [[samples.length, unit]]),
              ...(offsets.some((offset) => offset !== 0) ? [table("ctts", runs(offsets), 1)] : []),
              table(
                "stss",
                samples.flatMap((sample, i) => (sample.key ? [[i + 1]] : [])),
              ),
              table("stsc", [[1, samples.length, 1]]),
              fullBox(
                "stsz",
                0,
                u32(0),
                u32(samples.length),
                samples.flatMap((sample) => u32(sample.data.length)),
              ),
              table("stco", [[data]]),
            ),
          ),
        ),
      ),
    );
  const ftyp = box("ftyp", ascii("isom"), u32(0x200), ascii("isomiso2avc1mp41"));
  const size = samples.reduce((sum, sample) => sum + sample.data.length, 8);
  // The index has the same length wherever the data starts.
  const data = ftyp.length + moov(0).length + 8;
  return concat([ftyp, moov(data), u32(size), ascii("mdat"), ...samples.map((sample) => sample.data)]);
}
