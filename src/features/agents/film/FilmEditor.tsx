/**
 * "Watch as Film": what an agent built, as a film of 30 seconds at most. The code the agent wrote
 * is typed on one side while the result takes shape on the other; it can be saved as a video.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AgentEntry, AgentTask } from "@/bindings";
import { highlightTokens, languageForPath } from "@/editor/lsp/markdown";
import { readDesktopFile } from "@/platform/desktopFiles";
import { useTx } from "@/platform/i18n";
import { isTauri } from "@/platform/ipc";
import { reducedMotion } from "@/platform/motion";
import { subscribeTheme, themeKey } from "@/platform/themeWatch";
import { Button, Checkbox, EmptyState, IconButton, Select, Slider, Spinner, T } from "@/ui";
import { usePaneShown } from "@/ui/paneShown";
import { notifications, type EditorInput } from "@/workbench/contributions";
import { withHistoryTimeout } from "../historyPage";
import { providerName } from "../session/shared";
import { readEntries, useAgents } from "../store";
import { loadImage, pagePictures, screenshotPictures } from "./pages";
import { saveFilm } from "./saveFilm";
import { drawFrame, FRAME, filmTheme, type FilmShape, type FrameOptions } from "./scene";
import { filmEdits, storyboard, type Film, type FilmPicture } from "./storyboard";
import styles from "./Film.module.css";

const MAX_RESULT_PICTURE = 32 * 1024 * 1024;

type Loaded = { film: Film; pictures: FilmPicture[] } | { film: null } | { error: string };

const clock = (seconds: number) => `0:${String(Math.floor(seconds)).padStart(2, "0")}`;

async function loadFilm(task: AgentTask): Promise<Loaded> {
  const entries: readonly AgentEntry[] = isTauri()
    ? await withHistoryTimeout(readEntries(task.id, null))
    : (useAgents.getState().entries.get(task.id) ?? []);
  const edits = filmEdits(task, entries);
  const film = storyboard(task, providerName(task.provider), edits);
  if (!film) return { film: null };
  const root = task.cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  const [pages, screenshots] = await Promise.all([
    pagePictures(film, edits, root),
    screenshotPictures(film, entries, root),
    ...film.shots.map(async ({ edit }) => {
      const source = edit.rows.map((row) => row.text).join("\n");
      const tokens = await highlightTokens(source, languageForPath(edit.path));
      let from = 0;
      for (const row of edit.rows) {
        const to = from + row.text.length;
        const start = from;
        row.tokens = tokens
          .filter((token) => token.to > start && token.from < to)
          .map(({ cls, ...token }) => ({
            cls,
            from: Math.max(0, token.from - start),
            to: Math.min(row.text.length, token.to - start),
          }));
        from = to + 1;
      }
    }),
  ]);
  return { film, pictures: [...pages, ...screenshots].sort((a, b) => a.at - b.at) };
}

export function FilmEditor({ input }: { input: EditorInput }) {
  const id = (input.data as { task: string }).task;
  const task = useAgents((s) => s.tasks.get(id));
  const [version, setVersion] = useState(0);
  const request = `${id}:${version}`;
  const [result, setResult] = useState<{ request: string; loaded: Loaded } | null>(null);
  const loaded = result?.request === request ? result.loaded : null;

  useEffect(() => {
    const current = useAgents.getState().tasks.get(id);
    if (!current) return;
    let active = true;
    loadFilm(current).then(
      (next) => active && setResult({ request, loaded: next }),
      (e: unknown) => active && setResult({ request, loaded: { error: e instanceof Error ? e.message : String(e) } }),
    );
    return () => {
      active = false;
    };
  }, [id, request]);

  if (!task) return <EmptyState title="This agent task no longer exists" />;
  if (!loaded)
    return (
      <div className={styles.loading}>
        <Spinner /> <T>Making the film…</T>
      </div>
    );
  const again = <Button onClick={() => setVersion((v) => v + 1)}>Try Again</Button>;
  if ("error" in loaded) return <EmptyState title="Cannot make the film" children={loaded.error} actions={again} />;
  if (!loaded.film)
    return (
      <EmptyState title="Nothing to show yet" actions={again}>
        <T>A film shows the code an agent wrote. This task has no edits so far.</T>
      </EmptyState>
    );
  return <FilmPlayer film={loaded.film} pictures={loaded.pictures} onRefresh={() => setVersion((v) => v + 1)} />;
}

function FilmPlayer({
  film,
  pictures: found,
  onRefresh,
}: {
  film: Film;
  pictures: FilmPicture[];
  onRefresh: () => void;
}) {
  const tx = useTx();
  const shown = usePaneShown();
  const theme = useSyncExternalStore(subscribeTheme, themeKey, () => "");
  const [shape, setShape] = useState<FilmShape>("wide");
  const [messages, setMessages] = useState(true);
  const [result, setResult] = useState<FilmPicture | null>(null);
  const [started, setPlaying] = useState(() => !reducedMotion());
  const [time, setTime] = useState(() => (reducedMotion() ? film.duration - 0.1 : 0));
  const [saving, setSaving] = useState<number | null>(null);
  const [fonts, setFonts] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const abort = useRef<AbortController | null>(null);
  const { width, height } = FRAME[shape];

  useEffect(() => () => abort.current?.abort(), []);

  const { agent, title } = film;
  const words = useMemo(
    (): FrameOptions["words"] => ({
      files: (count) => (count === 1 ? tx("1 file") : tx`${count} files`),
      worked: (spent) => tx`Worked for ${spent}`,
      madeWith: tx`${agent} in OpenIDEA`,
    }),
    [agent, tx],
  );
  const pictures = useMemo(() => (result ? [...found, result] : found), [found, result]);
  const [options, setOptions] = useState<FrameOptions | null>(null);
  useEffect(() => {
    // `theme` changes with the IDE's colours: they are read again then.
    if (canvasRef.current) setOptions({ shape, theme: filmTheme(canvasRef.current), words, pictures, messages });
  }, [shape, theme, words, pictures, messages]);

  useEffect(() => {
    if (!options) return;
    let active = true;
    // A canvas doesn't wait for fonts: load the weights the film uses before its first frame.
    void Promise.allSettled([
      document.fonts?.load(`400 25px ${options.theme.mono}`),
      ...[400, 500, 600].map((weight) => document.fonts?.load(`${weight} 30px ${options.theme.ui}`)),
    ]).then(() => active && setFonts(true));
    return () => {
      active = false;
    };
  }, [options]);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d", { alpha: false });
    if (ctx && options && fonts && options.shape === shape) drawFrame(ctx, film, time, options);
  }, [film, time, options, fonts, shape]);

  const ended = time >= film.duration;
  const playing = started && !ended;
  const running = playing && shown && fonts && saving === null;
  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const passed = (now - last) / 1000;
      last = now;
      setTime((t) => Math.min(film.duration, t + passed));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [running, film.duration]);
  const toggle = () => {
    if (ended) setTime(0);
    setPlaying(!playing);
  };

  const chooseResult = async () => {
    try {
      const { open } = await import("@/platform/dialog");
      const path = await open({
        title: tx("Choose Picture of the Result"),
        filters: [{ name: tx("Images"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
      });
      if (typeof path !== "string") return;
      const file = await readDesktopFile(path, MAX_RESULT_PICTURE);
      if (!file) throw new Error(tx("The picture is too large"));
      const url = URL.createObjectURL(file);
      try {
        const image = await loadImage(url);
        const last = film.shots.at(-1)!;
        setResult({
          at: last.start + (last.end - last.start) * 0.75,
          image,
          width: image.naturalWidth,
          height: image.naturalHeight,
        });
        setTime(film.duration - 0.1);
        setPlaying(false);
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      notifications().notify({
        level: "error",
        title: tx("Cannot open the picture"),
        body: e instanceof Error ? e.message : String(e),
        key: "agents.film",
      });
    }
  };

  const save = async () => {
    if (!options) return;
    const controller = new AbortController();
    abort.current = controller;
    setPlaying(false);
    await saveFilm(film, options, controller.signal, setSaving);
    setSaving(null);
  };

  return (
    <div className={styles.root}>
      <div className={styles.stage}>
        <canvas
          ref={canvasRef}
          className={styles.film}
          width={width}
          height={height}
          role="img"
          aria-label={tx`Film of ${title}`}
          onClick={saving === null ? toggle : undefined}
        />
      </div>
      <div className={styles.controls} role="toolbar" aria-label={tx("Film")}>
        <div className={styles.transport}>
          <IconButton
            icon={playing ? "pause" : ended ? "rerun" : "play"}
            title={playing ? "Pause" : ended ? "Play Again" : "Play"}
            disabled={saving !== null}
            onClick={toggle}
          />
          <Slider
            className={styles.time}
            aria-label="Film position"
            value={Math.min(time, film.duration)}
            min={0}
            max={film.duration}
            step={0.1}
            format={(value) => `${clock(value)} / ${clock(film.duration)}`}
            disabled={saving !== null}
            onChange={(value) => {
              setPlaying(false);
              setTime(value);
            }}
          />
        </div>
        <div className={styles.options}>
          <Select<FilmShape>
            aria-label="Film shape"
            variant="ghost"
            value={shape}
            options={[
              { value: "wide", label: "Wide (16:9)" },
              { value: "tall", label: "Tall (9:16)" },
            ]}
            disabled={saving !== null}
            onChange={setShape}
          />
          <Checkbox checked={messages} disabled={saving !== null} onChange={setMessages} label="Show my messages" />
          <IconButton
            icon="image"
            title="Choose Picture of the Result…"
            disabled={saving !== null}
            onClick={() => void chooseResult()}
          />
          <IconButton icon="refresh" title="Refresh" disabled={saving !== null} onClick={onRefresh} />
        </div>
        {saving === null ? (
          <Button variant="primary" disabled={!options || !fonts} onClick={() => void save()}>
            Save Video…
          </Button>
        ) : (
          <div className={styles.saving}>
            <progress className={styles.progress} value={saving} aria-label={tx("Saving the film")} />
            <Button onClick={() => abort.current?.abort()}>Cancel</Button>
          </div>
        )}
      </div>
    </div>
  );
}
