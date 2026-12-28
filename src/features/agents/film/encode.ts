/** Turns a film into a video file, on this computer: H.264 in an MP4 where the webview can encode it. */
import { mp4, type Mp4Sample } from "./mp4";

export const FPS = 30;
const BITRATE = 6_000_000;
const KEY_EVERY = FPS * 2;
/** High profile first, then the ones older encoders take; level 4 covers 1920×1080 at 30 fps. */
const CODECS = ["avc1.640028", "avc1.4d0028", "avc1.420028"];

export interface VideoFile {
  extension: "mp4" | "webm";
  bytes: Uint8Array<ArrayBuffer>;
}

export interface EncodeOptions {
  canvas: HTMLCanvasElement;
  duration: number;
  draw: (time: number) => void;
  signal: AbortSignal;
  onProgress: (share: number) => void;
}

const frames = (duration: number) => Math.round(duration * FPS);
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function encoderConfig({ width, height }: HTMLCanvasElement): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const codec of CODECS) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: BITRATE,
      framerate: FPS,
      avc: { format: "avc" },
    };
    try {
      // oxlint-disable-next-line no-await-in-loop -- the best supported codec wins
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch {
      // Not a codec this webview knows.
    }
  }
  return null;
}

/** Every frame as fast as the encoder takes them. */
async function encodeFrames(config: VideoEncoderConfig, options: EncodeOptions): Promise<VideoFile> {
  const { canvas, duration, draw, signal, onProgress } = options;
  const samples: Mp4Sample[] = [];
  let description: Uint8Array | null = null;
  let failure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      const source = metadata?.decoderConfig?.description;
      if (source) {
        description = ArrayBuffer.isView(source)
          ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice()
          : new Uint8Array(source as ArrayBuffer).slice();
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, key: chunk.type === "key", frame: Math.round((chunk.timestamp * FPS) / 1e6) });
    },
    error: (e) => {
      failure = e;
    },
  });
  try {
    encoder.configure(config);
    const count = frames(duration);
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      if (failure) throw failure;
      draw(i / FPS);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(frame, { keyFrame: i % KEY_EVERY === 0 });
      frame.close();
      onProgress(i / count);
      // Lets the encoder hand over its chunks and the window stay responsive.
      // oxlint-disable-next-line no-await-in-loop -- frames are encoded in order
      do await nextTask();
      while (encoder.encodeQueueSize > 8 && !failure && !signal.aborted);
    }
    await encoder.flush();
    if (failure) throw failure;
    if (!description) throw new Error("The encoder gave no configuration");
    return {
      extension: "mp4",
      bytes: mp4({ width: canvas.width, height: canvas.height, fps: FPS, config: description, samples }),
    };
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
}

const recordingType = () =>
  ["video/mp4;codecs=avc1.640028", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find(
    (type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type),
  );

/** For webviews without an encoder: records the canvas while the film plays once. */
async function recordCanvas(
  type: string,
  { canvas, duration, draw, signal, onProgress }: EncodeOptions,
): Promise<VideoFile> {
  draw(0);
  const stream = canvas.captureStream(FPS);
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: BITRATE });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error("The recording failed"));
  });
  recorder.start(1000);
  try {
    const start = performance.now();
    await Promise.race([
      stopped,
      new Promise<void>((resolve) => {
        const tick = () => {
          const time = (performance.now() - start) / 1000;
          if (signal.aborted || time >= duration) return resolve();
          draw(time);
          onProgress(time / duration);
          setTimeout(tick, 1000 / FPS);
        };
        tick();
      }),
    ]);
  } finally {
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }
  await stopped;
  signal.throwIfAborted();
  return {
    extension: type.startsWith("video/mp4") ? "mp4" : "webm",
    bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()),
  };
}

export class VideoUnsupportedError extends Error {}

export interface FilmEncoder {
  extension: VideoFile["extension"];
  encode: (options: EncodeOptions) => Promise<VideoFile>;
}

/** The best way this webview has to make a video of `canvas`. */
export async function filmEncoder(canvas: HTMLCanvasElement): Promise<FilmEncoder> {
  const config = await encoderConfig(canvas);
  if (config) return { extension: "mp4", encode: (options) => encodeFrames(config, options) };
  const type = recordingType();
  if (!type) throw new VideoUnsupportedError();
  return {
    extension: type.startsWith("video/mp4") ? "mp4" : "webm",
    encode: (options) => recordCanvas(type, options),
  };
}
