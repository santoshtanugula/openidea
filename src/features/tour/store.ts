/** The tour being taken: where it is, what it shows, and how one is made and kept. */
import { create } from "zustand";
import { ipcPath } from "@/platform/paths";
import { toBase64 } from "@/platform/base64";
import { LOCALES, tx, useI18n, type Locale } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { basename, useProject } from "@/platform/project";
import { editorService, maybeAgentsService, notifications, toolWindowService } from "@/workbench/contributions";
import { checkedStops, replyJson, tourOf, tourPrompt } from "./create";
import { peopleBehind, projectHistory, type Person } from "./history";
import { formatTour, lineOf, parseTour, tourFilename, type Tour, type TourStop } from "./model";

export const TOUR_WINDOW = "tour";
/** Where CodeTour looks for tours; new ones go in the first. */
const FOLDERS = [".tours", ".vscode/tours", ".github/tours"];
const MAX_TOURS = 100;
const MAX_TOUR_SIZE = 1024 * 1024;
/** Reading a large project takes an agent several minutes. */
const TIMEOUT_MS = 10 * 60_000;

export interface SavedTour {
  path: string;
  tour: Tour;
}

interface TourState {
  /** Tours in the project's files. */
  saved: SavedTour[];
  current: Tour | null;
  /** File of the current tour; null until it is saved. */
  path: string | null;
  index: number;
  visited: ReadonlySet<number>;
  /** People behind the current stop's file, once Git answered. */
  people: { index: number; people: Person[] } | null;
  creating: { agent: string; startedMs: number } | null;
  topic: string;
  /** The keyboard was on the note's buttons: it stays there at the next stop. */
  keepFocus: boolean;
}

const EMPTY: TourState = {
  saved: [],
  current: null,
  path: null,
  index: 0,
  visited: new Set(),
  people: null,
  creating: null,
  topic: "",
  keepFocus: false,
};

export const useTour = create<TourState>(() => EMPTY);

const root = () => useProject.getState().project?.root ?? null;
export const absolute = (file: string) => `${ipcPath(root() ?? "").replace(/\/+$/, "")}/${file}`;

export const currentStop = ({ current, index }: TourState = useTour.getState()): TourStop | null =>
  current?.stops[index] ?? null;

function fail(title: string, e: unknown) {
  notifications().notify({
    level: "error",
    title: tx(title),
    body: e instanceof Error ? e.message : String(e),
    key: "tour",
    userInitiated: true,
  });
}

/** An unsaved tour cost an agent's work: it survives a restart. */
const draftKey = () => `tour.draft:${root()}`;
function keepDraft(source: string | null) {
  try {
    if (source === null) localStorage.removeItem(draftKey());
    else localStorage.setItem(draftKey(), source);
  } catch {
    // Storage is full or off: the tour lasts as long as the window.
  }
}
export function draft(): Tour | null {
  try {
    const source = localStorage.getItem(draftKey());
    return source ? parseTour(source, "") : null;
  } catch {
    return null;
  }
}

async function tourFiles(folder: string, depth = 0): Promise<string[]> {
  const entries = await call(commands.fsReadDir(folder)).catch(() => []);
  const nested = await Promise.all(
    entries.map(async ({ name, path, kind }) =>
      kind === "dir" ? (depth < 2 ? tourFiles(path, depth + 1) : []) : name.endsWith(".tour") ? [path] : [],
    ),
  );
  return nested.flat();
}

export async function readTour(path: string): Promise<Tour | null> {
  const name = path.replace(/^.*\//, "").replace(/\.tour$/, "");
  try {
    if ((await call(commands.fsProbe(path))).size > MAX_TOUR_SIZE) return null;
    return parseTour(await call(commands.fsReadText(path)), name);
  } catch {
    return null;
  }
}

/** Reads the project's tours again. */
export async function loadTours(): Promise<void> {
  const at = root();
  if (!at) return;
  const paths = (await Promise.all(FOLDERS.map((folder) => tourFiles(absolute(folder))))).flat().slice(0, MAX_TOURS);
  const saved = await Promise.all(
    paths.map(async (path) => {
      const tour = await readTour(path);
      return tour ? [{ path, tour }] : [];
    }),
  );
  if (root() === at) useTour.setState({ saved: saved.flat().sort((a, b) => a.tour.title.localeCompare(b.tour.title)) });
}

async function linesOf(file: string): Promise<string[] | null> {
  try {
    const path = absolute(file);
    if ((await call(commands.fsProbe(path))).binary) return null;
    return (await call(commands.fsReadText(path))).split(/\r\n?|\n/);
  } catch {
    return null;
  }
}

/** Shows a stop: its code in the editor with the note below the line. */
export async function goTo(index: number, focus = false): Promise<void> {
  const { current } = useTour.getState();
  const stop = current?.stops[index];
  if (!current || !stop) return;
  useTour.setState((s) => ({ index, visited: new Set(s.visited).add(index), people: null }));
  if (!stop.file) return;
  const lines = await linesOf(stop.file);
  const now = useTour.getState();
  if (now.current !== current || now.index !== index) return;
  if (!lines) {
    const { file } = stop;
    notifications().notify({ level: "info", title: tx`${file} is no longer in the project`, key: "tour" });
    return;
  }
  const line = lineOf(stop, lines);
  await editorService().openFile(absolute(stop.file), {
    ...(line === null ? {} : { selection: { line, col: 0 } }),
    focus,
  });
  const people = await peopleBehind(absolute(stop.file));
  const after = useTour.getState();
  if (after.current === current && after.index === index) useTour.setState({ people: { index, people } });
}

export async function startTour(tour: Tour, path: string | null): Promise<void> {
  (await import("./editorStop")).showStopsInEditors();
  useTour.setState({ current: tour, path, index: 0, visited: new Set(), people: null });
  toolWindowService().show(TOUR_WINDOW, false);
  await goTo(0);
}

export const step = (by: 1 | -1) => goTo(useTour.getState().index + by);

export function endTour() {
  useTour.setState({ current: null, path: null, index: 0, visited: new Set(), people: null });
}

export function forgetDraft() {
  keepDraft(null);
  endTour();
}

export function askAboutStop() {
  const stop = currentStop();
  const service = maybeAgentsService();
  if (!stop || !service?.askAbout) return;
  const path = stop.file ? absolute(stop.file) : null;
  service.askAbout({ path, line: stop.line, subject: `“${stop.title}”` });
}

let running: AbortController | null = null;
export const cancelCreating = () => running?.abort();

export async function createTour(topic: string): Promise<void> {
  const service = maybeAgentsService();
  const project = useProject.getState().project;
  if (!project || running) return;
  const name = project.name ?? basename(project.root);
  const agent = service?.answeringAgent?.();
  if (!service?.answer || !agent) {
    service?.setUp?.();
    return;
  }
  const controller = new AbortController();
  running = controller;
  useTour.setState({ creating: { agent, startedMs: Date.now() } });
  try {
    const history = await projectHistory();
    const locale = LOCALES[useI18n.getState().locale as Locale] ?? LOCALES.en;
    const reply = replyJson(
      await service.answer({
        prompt: tourPrompt({ project: name, topic: topic.trim(), language: locale.name }, history),
        projectRoot: project.root,
        signal: controller.signal,
        timeoutMs: TIMEOUT_MS,
      }),
    );
    if (controller.signal.aborted || root() !== project.root) return;
    const stops = reply ? await checkedStops(reply, linesOf) : [];
    if (!reply || !stops.length) throw new Error(tx("The agent's answer had no stops that match the code. Try again."));
    const { people } = history;
    if (!topic.trim() && people.length > 1) stops.splice(-1, 0, whoToAsk(people));
    const tour = tourOf(reply, stops, name);
    keepDraft(formatTour(tour));
    useTour.setState({ creating: null, topic: "" });
    await startTour(tour, null);
  } catch (e) {
    if (!controller.signal.aborted) fail("Couldn't create the tour", e);
  } finally {
    if (running === controller) running = null;
    useTour.setState({ creating: null });
  }
}

/** Counted from Git, not written by the agent. */
function whoToAsk(people: readonly Person[]): TourStop {
  const names = people
    .slice(0, 5)
    .map(({ name, commits }) => `- **${name.replace(/[*_`[\]<>\\]/g, "")}** · ${tx`${commits} commits`}`);
  return {
    title: tx("Who to ask"),
    note: `${tx("The people who changed this project most lately, from its Git history:")}\n\n${names.join("\n")}`,
    file: null,
    line: null,
    pattern: null,
  };
}

/** Writes the current tour to the project, next to its code, for everybody who works on it. */
export async function saveTour(): Promise<void> {
  const { current, path } = useTour.getState();
  if (!current || path) return;
  try {
    const folder = absolute(FOLDERS[0]!);
    const taken = new Set(await tourFiles(folder));
    const name = tourFilename(current.title);
    let target = `${folder}/${name}`;
    for (let i = 2; taken.has(target); i++) target = `${folder}/${name.replace(/\.tour$/, `-${i}.tour`)}`;
    await call(commands.fsCreateDir(folder)).catch(() => {});
    await call(commands.fsCreateFileBytes(target, toBase64(new TextEncoder().encode(formatTour(current)))));
    keepDraft(null);
    const file = target.slice(absolute("").length);
    if (useTour.getState().current === current) useTour.setState({ path: target });
    notifications().notify({
      level: "info",
      title: tx("Tour saved"),
      body: tx`Commit ${file} to share it with your team.`,
      key: "tour",
    });
    await loadTours();
  } catch (e) {
    fail("Couldn't save the tour", e);
  }
}

/** Another project has other tours. */
export function followProject(): () => void {
  return useProject.subscribe((s, prev) => {
    if (s.project?.root === prev.project?.root) return;
    running?.abort();
    useTour.setState(EMPTY);
  });
}
