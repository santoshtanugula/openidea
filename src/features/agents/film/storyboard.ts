/**
 * What a task's film shows and when. Pure: `scene.ts` draws the storyboard, `encode.ts` turns it
 * into a video. A film lasts 30 seconds at most, however long the agent worked.
 */
import type { AgentEntry, AgentTask, AgentToolDiff } from "@/bindings";
import type { CodeToken } from "@/editor/lsp/markdown";
import { userMessageText } from "../conversation";
import { parsePreview } from "../session/EditPreview";
import { resolveToolPath, shortTitle } from "../session/shared";
import { swarmNotice } from "../swarm";
import { isPrivateFile, redact } from "./privacy";

export const FILM_SECONDS = 30;
const OPENING = 2.6;
const ENDING = 3.6;
const MAX_SHOTS = 15;
const MIN_SHOT = 1.4;
const MAX_SHOT = 4;
const MAX_ROWS = 60;
/** Files listed while there is no picture of the result. */
const MAX_FILES = 40;

export interface FilmRow {
  sign: "+" | "-" | " ";
  text: string;
  tokens: CodeToken[];
}

/** One agent edit, in the order it was made. */
export interface FilmEdit {
  /** Index of its tool call in the conversation. */
  entry: number;
  path: string;
  name: string;
  rows: FilmRow[];
  added: number;
  removed: number;
  patch: string | null;
  numbered: boolean;
  truncated: boolean;
  deleted: boolean;
  /** Working time of the agent up to this edit; null in tasks saved without times. */
  workedMs: number | null;
  message: string;
}

export interface FilmShot {
  edit: FilmEdit;
  start: number;
  end: number;
}

export interface FilmFile {
  path: string;
  name: string;
  added: number;
  removed: number;
  /** When it first appears, in film seconds. */
  at: number;
}

/** A picture of the result: drawn from `at` until the next one. */
export interface FilmPicture {
  at: number;
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface Film {
  title: string;
  agent: string;
  duration: number;
  shots: FilmShot[];
  /** Totals after each edit, by film time. */
  progress: Array<{ at: number; files: number; added: number; removed: number; workedMs: number | null }>;
  files: FilmFile[];
  totals: { files: number; added: number; removed: number; workedMs: number | null };
}

type FilmTask = Pick<AgentTask, "cwd" | "title"> & { projectRoot?: string | null };

/** The edits of a conversation with the lines the agent reported; failed calls and private files are left out. */
export function filmEdits(task: FilmTask, entries: readonly AgentEntry[]): FilmEdit[] {
  const edits: FilmEdit[] = [];
  let message = "";
  let earlierTurns = 0;
  let turn: { start: number | null; end: number | null; observed: AgentToolDiff[]; entry: number } | null = null;

  const add = (diff: AgentToolDiff, entry: number, at: number | null, deleted = false) => {
    const path = resolveToolPath(task, diff.path);
    if (isPrivateFile(path)) return;
    const { rows } = diff.preview ? parsePreview(diff.preview.patch) : { rows: [] };
    edits.push({
      entry,
      path,
      name: redact(shortTitle(task, path)),
      rows: rows
        .slice(0, MAX_ROWS)
        .map((row) => ({ sign: row.prefix as FilmRow["sign"], text: redact(row.text), tokens: [] })),
      added: diff.added,
      removed: diff.removed,
      patch: diff.preview?.patch ?? null,
      numbered: diff.preview?.numbered ?? false,
      truncated: diff.preview?.truncated ?? false,
      deleted,
      workedMs: turn?.start != null && at !== null ? earlierTurns + Math.max(0, at - turn.start) : null,
      message,
    });
  };
  const endTurn = () => {
    if (!turn) return;
    for (const diff of turn.observed) add(diff, turn.entry, turn.end);
    if (turn.start !== null && turn.end !== null) earlierTurns += Math.max(0, turn.end - turn.start);
  };

  entries.forEach((entry, index) => {
    if (entry.type === "user") {
      if (!entry.steered) {
        endTurn();
        turn = {
          start: entry.sentMs ?? null,
          end: entry.doneMs ?? null,
          observed: [...(entry.turnDiffs ?? [])],
          entry: index,
        };
      }
      if (swarmNotice(entry.text) === null && !entry.recovery)
        message = redact(userMessageText(entry.text).replace(/\s+/g, " ").trim()) || message;
    } else if (entry.type === "tool") {
      const at = entry.endedMs ?? entry.startedMs ?? null;
      // A turn that was cut off has no end of its own.
      if (turn && at !== null) turn.end = Math.max(turn.end ?? 0, at);
      if (entry.status === "completed") for (const diff of entry.diffs) add(diff, index, at, entry.kind === "delete");
      if (!turn) return;
      // Changes seen in the checkout after this call, such as files a command wrote.
      const after = turn.observed.filter((diff) => diff.afterToolId === entry.id);
      if (after.length) {
        turn.observed = turn.observed.filter((diff) => diff.afterToolId !== entry.id);
        for (const diff of after) add(diff, index, at);
      }
    }
  });
  endTurn();
  return edits;
}

/** How long an edit is worth watching: long ones scroll faster. */
function shotSeconds(edit: FilmEdit): number {
  return Math.min(MAX_SHOT, MIN_SHOT + Math.sqrt(edit.rows.length) * 0.34);
}

/** The edits that get a shot: the first, the last and the largest between them, in order. */
function chooseShots(edits: readonly FilmEdit[]): FilmEdit[] {
  const shown = edits.filter((edit) => edit.rows.length > 0);
  if (shown.length <= MAX_SHOTS) return shown;
  const seen = new Set<string>();
  const weight = new Map(
    shown.map((edit, i) => {
      // A file's first edit introduces it: prefer new files over many edits of one file.
      const first = !seen.has(edit.path);
      seen.add(edit.path);
      const edge = i === 0 || i === shown.length - 1 ? 1000 : 0;
      return [edit, edge + Math.sqrt(edit.rows.length) + (first ? 4 : 0)] as const;
    }),
  );
  const kept = new Set([...shown].sort((a, b) => weight.get(b)! - weight.get(a)!).slice(0, MAX_SHOTS));
  return shown.filter((edit) => kept.has(edit));
}

/** Lays the edits out over the film; null when the agent reported no line of code. */
export function storyboard(task: FilmTask, agent: string, edits: readonly FilmEdit[]): Film | null {
  const chosen = chooseShots(edits);
  if (!chosen.length) return null;
  const natural = chosen.reduce((sum, edit) => sum + shotSeconds(edit), 0);
  const scale = Math.min(1, (FILM_SECONDS - OPENING - ENDING) / natural);
  let at = OPENING;
  const shots = chosen.map((edit): FilmShot => {
    const start = at;
    at += shotSeconds(edit) * scale;
    return { edit, start, end: at };
  });

  const files = new Map<string, FilmFile>();
  const progress: Film["progress"] = [];
  let added = 0;
  let removed = 0;
  let worked: number | null = null;
  let shot = 0;
  for (const edit of edits) {
    // An edit without a shot counts with the shot that follows it.
    while (shot < shots.length - 1 && edits.indexOf(shots[shot]!.edit) < edits.indexOf(edit)) shot++;
    const { start, end } = shots[shot]!;
    const settled = start + (end - start) * 0.6;
    added += edit.added;
    removed += edit.removed;
    worked = edit.workedMs ?? worked;
    const file = files.get(edit.path);
    if (file) {
      file.added += edit.added;
      file.removed += edit.removed;
    } else {
      files.set(edit.path, { path: edit.path, name: edit.name, added: edit.added, removed: edit.removed, at: start });
    }
    progress.push({ at: settled, files: files.size, added, removed, workedMs: worked });
  }
  return {
    title: redact(task.title),
    agent,
    // In tenths, so that a slider reaches the end.
    duration: Math.round((at + ENDING) * 10) / 10,
    shots,
    progress,
    files: [...files.values()].slice(0, MAX_FILES),
    totals: { files: files.size, added, removed, workedMs: worked },
  };
}

/** The shot on screen at `time`; the last one stays up under the ending. */
export function shotAt(film: Film, time: number): FilmShot | null {
  let current: FilmShot | null = null;
  for (const shot of film.shots) if (shot.start <= time) current = shot;
  return current;
}

/** The share of a shot's lines typed at `time`: they are all there for its last quarter. */
export function typedShare(shot: FilmShot, time: number): number {
  return Math.max(0, Math.min(1, (time - shot.start) / ((shot.end - shot.start) * 0.75)));
}

export const endingAt = (film: Film) => film.duration - ENDING;
export const OPENING_SECONDS = OPENING;
