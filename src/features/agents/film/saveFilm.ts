/** Saves a film as a video file on the user's computer. */
import { writeDesktopBase64 } from "@/platform/desktopFiles";
import { toBase64 } from "@/platform/base64";
import { canRevealInFileManager, revealInFileManager, revealInFileManagerLabel } from "@/platform/fileManager";
import { tx } from "@/platform/i18n";
import { notifications } from "@/workbench/contributions";
import { defaultExportFilename } from "../exportMarkdown";
import { filmEncoder, VideoUnsupportedError } from "./encode";
import { drawFrame, FRAME, type FrameOptions } from "./scene";
import type { Film } from "./storyboard";

const KEY = "agents.film";

/** False when the user cancelled or it failed; the failure is shown. */
export async function saveFilm(
  film: Film,
  frame: FrameOptions,
  signal: AbortSignal,
  onProgress: (share: number) => void,
): Promise<boolean> {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, FRAME[frame.shape]);
  const ctx = canvas.getContext("2d", { alpha: false })!;
  try {
    const { extension, encode } = await filmEncoder(canvas);
    // Lazy on purpose: loading platform/dialog starts its GTK capability probe at module load.
    const { save } = await import("@/platform/dialog");
    const path = await save({
      title: tx("Save Film"),
      defaultPath: defaultExportFilename(film.title).replace(/md$/, extension),
      filters: [{ name: tx("Video"), extensions: [extension] }],
    });
    if (!path) return false;
    onProgress(0);
    const { bytes } = await encode({
      canvas,
      duration: film.duration,
      draw: (time) => drawFrame(ctx, film, time, frame),
      signal,
      onProgress,
    });
    signal.throwIfAborted();
    await writeDesktopBase64(path, toBase64(bytes));
    notifications().notify({
      level: "info",
      title: tx("Film saved"),
      body: path,
      key: KEY,
      actions: canRevealInFileManager(null)
        ? [{ label: revealInFileManagerLabel(), run: () => void revealInFileManager(path, null) }]
        : [],
    });
    return true;
  } catch (e) {
    if (signal.aborted) return false;
    notifications().notify({
      level: "error",
      title: tx("Cannot save the film"),
      body:
        e instanceof VideoUnsupportedError
          ? tx("This system's web view can't create videos.")
          : e instanceof Error
            ? e.message
            : String(e),
      key: KEY,
    });
    return false;
  }
}
