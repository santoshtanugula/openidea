/**
 * Code tours: stops in the project's code, each with a note. The files are CodeTour's
 * (https://aka.ms/codetour-schema), so tours written for VS Code play here and the other way round.
 */
import { stripJsonc } from "@/platform/jsonc";

export interface TourStop {
  title: string;
  /** Markdown. */
  note: string;
  /** Project-relative, `/` separated; null for a stop that is only a note. */
  file: string | null;
  /** 0-based line it was written for; null without one. */
  line: number | null;
  /** The text of that line (or a regular expression for it): finds the line again after edits. */
  pattern: string | null;
}

export interface Tour {
  title: string;
  description: string;
  stops: TourStop[];
}

const SCHEMA = "https://aka.ms/codetour-schema";
const MAX_STOPS = 200;
/** A line longer than this is generated code, and a slow match for somebody else's pattern. */
const MAX_LINE = 2_000;
const MAX_PATTERN = 500;

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** `path` as a project-relative one; null when it would leave the project. */
export function insideProject(path: string): string | null {
  const parts: string[] = [];
  const clean = path.replace(/\\/g, "/");
  if (/^[a-z]:|^\//i.test(clean)) return null;
  for (const part of clean.split("/")) {
    if (part === "..") {
      if (!parts.pop()) return null;
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/") || null;
}

/** The first heading or sentence of a note: CodeTour's steps often have no title. */
function titleOf(note: string, fallback: string): string {
  const first = note.split("\n").find((line) => line.trim()) ?? "";
  const plain = first
    .replace(/^#+\s*/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain;
  return (sentence.length > 60 ? `${sentence.slice(0, 57).trimEnd()}…` : sentence) || fallback;
}

export function parseTour(source: string, name: string): Tour | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonc(source));
  } catch {
    return null;
  }
  const { title, description, steps } = (raw ?? {}) as Record<string, unknown>;
  if (!Array.isArray(steps)) return null;
  const stops = steps.slice(0, MAX_STOPS).flatMap((step: unknown): TourStop[] => {
    if (!step || typeof step !== "object") return [];
    const s = step as Record<string, unknown>;
    const note = text(s.description);
    const file = insideProject(text(s.file));
    const selection = s.selection as { start?: { line?: unknown } } | undefined;
    const line = typeof s.line === "number" ? s.line : selection?.start?.line;
    return [
      {
        title: text(s.title) || titleOf(note, file ?? ""),
        note,
        file,
        line: file && typeof line === "number" && line >= 1 ? Math.floor(line) - 1 : null,
        pattern: file && text(s.pattern) ? text(s.pattern) : null,
      },
    ];
  });
  return stops.length ? { title: text(title) || name, description: text(description), stops } : null;
}

const escaped = (line: string) => line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A pattern for exactly this line, whatever its indentation. */
export const patternFor = (line: string): string | null =>
  line.trim() && line.trim().length <= 200 ? `^\\s*${escaped(line.trim())}\\s*$` : null;

export function formatTour(tour: Tour): string {
  const steps = tour.stops.map(({ title, note, file, line, pattern }) => ({
    ...(file ? { file } : {}),
    ...(line === null ? {} : { line: line + 1 }),
    ...(pattern ? { pattern } : {}),
    title,
    description: note,
  }));
  return `${JSON.stringify({ $schema: SCHEMA, title: tour.title, description: tour.description, steps }, null, 2)}\n`;
}

/** The line a stop is about in a file's current text: where its pattern matches, nearest to where it was. */
export function lineOf(stop: TourStop, lines: readonly string[]): number | null {
  if (stop.pattern && stop.pattern.length <= MAX_PATTERN) {
    let pattern: RegExp | null = null;
    try {
      pattern = new RegExp(stop.pattern);
    } catch {
      // Written for another engine: its line number is what is left.
    }
    if (pattern) {
      let best: number | null = null;
      const from = stop.line ?? 0;
      lines.forEach((line, i) => {
        if (
          line.length <= MAX_LINE &&
          pattern.test(line) &&
          (best === null || Math.abs(i - from) < Math.abs(best - from))
        )
          best = i;
      });
      if (best !== null) return best;
    }
  }
  return stop.line === null ? null : Math.min(stop.line, Math.max(0, lines.length - 1));
}

/** `Checkout basics` → `checkout-basics.tour`. */
export function tourFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "tour"}.tour`;
}
