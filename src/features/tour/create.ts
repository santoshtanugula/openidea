/**
 * Create Tour: the coding agent the user works with reads the project and picks the stops for
 * somebody's first day on it. What it says about a place is only shown when that line is there.
 */
import { insideProject, lineOf, patternFor, type Tour, type TourStop } from "./model";
import type { ProjectHistory } from "./history";

export interface TourWish {
  project: string;
  /** What the reader wants to understand; empty for the whole project. */
  topic: string;
  /** English name of the language to write in. */
  language: string;
}

export function tourPrompt({ project, topic, language }: TourWish, { hot }: ProjectHistory): string {
  const lines = [
    `Plan a guided tour of the project "${project}" for somebody who has never seen it and starts work on it today.`,
    "",
    topic
      ? `They want to understand this: ${topic}. Pick 4 to 7 stops that explain it in the order it happens.`
      : [
          "Pick 5 to 7 stops, in this order:",
          "1. The front door: where the program starts, or where a request or a user comes in.",
          "2. One to three stops at the heart of it: the code the product can't live without. Name them for what happens there (such as where money moves, or where an order is saved).",
          "3. What breaks often: code that is easy to get wrong.",
          "4. Your first change: a small, safe place to change something, and how to check that it worked.",
        ].join("\n"),
    "",
    "Read the code first. Only read: don't edit files and don't run commands.",
  ];
  if (hot.length)
    lines.push(
      "",
      "Files that needed the most fixes lately, from Git:",
      ...hot.map(({ file, fixes }) => `- ${file} (${fixes} fixes)`),
    );
  lines.push(
    "",
    `Write the titles and notes in ${language}, for a person, not for a compiler:`,
    "- title: at most 5 plain words.",
    "- note: 1 to 3 short sentences. Say what happens here and why it matters, then what to watch out for. Use words a newcomer knows and explain the project's own terms.",
    "- Say only what the code shows. Don't guess about people, history or business rules.",
    "",
    "Reply with one JSON object only, without commentary or a code fence:",
    '{"title": "…", "description": "one sentence on what the project does", "stops": [{"title": "…", "file": "path from the project root", "line": 12, "code": "the exact text of that line", "note": "…"}]}',
    "`line` is 1-based. Choose the line that does the thing, not an import, a comment or a blank line.",
  );
  return lines.join("\n");
}

interface Reply {
  title: string;
  description: string;
  stops: Array<{ title: string; file: string; line: number; code: string; note: string }>;
}

/** The JSON object in an agent's reply, also when it wrapped it in a fence or a sentence. */
export function replyJson(reply: string): Reply | null {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from < 0 || to < from) return null;
  let raw: Partial<Reply>;
  try {
    raw = JSON.parse(reply.slice(from, to + 1)) as Partial<Reply>;
  } catch {
    return null;
  }
  if (!Array.isArray(raw.stops)) return null;
  const string = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  return {
    title: string(raw.title),
    description: string(raw.description),
    stops: raw.stops.flatMap((stop) =>
      stop && typeof stop === "object" && string(stop.file) && string(stop.note)
        ? [
            {
              title: string(stop.title),
              file: string(stop.file),
              line: Number.isFinite(stop.line) ? Math.max(1, Math.floor(stop.line)) : 1,
              code: string(stop.code),
              note: string(stop.note),
            },
          ]
        : [],
    ),
  };
}

/** The stops whose code is really there, on the line where it is. `read` gives a file's lines, null without one. */
export async function checkedStops(
  reply: Reply,
  read: (file: string) => Promise<readonly string[] | null>,
): Promise<TourStop[]> {
  const checked = await Promise.all(
    reply.stops.map(async (stop): Promise<TourStop | null> => {
      const file = insideProject(stop.file);
      const lines = file ? await read(file) : null;
      if (!file || !lines) return null;
      // An agent often miscounts lines and seldom misquotes them.
      const found: TourStop = {
        title: stop.title || file,
        note: stop.note,
        file,
        line: null,
        pattern: patternFor(stop.code),
      };
      if (!found.pattern || !lines.some((line) => line.trim() === stop.code)) return null;
      return { ...found, line: lineOf({ ...found, line: stop.line - 1 }, lines) };
    }),
  );
  return checked.filter((stop) => stop !== null);
}

export const tourOf = (reply: Reply, stops: TourStop[], project: string): Tour => ({
  title: reply.title || project,
  description: reply.description,
  stops,
});
