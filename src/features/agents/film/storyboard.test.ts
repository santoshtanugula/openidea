import { describe, expect, it } from "vitest";
import type { AgentEntry, AgentToolDiff } from "@/bindings";
import { FILM_SECONDS, filmEdits, shotAt, storyboard, typedShare } from "./storyboard";

const task = { cwd: "/dev/shop", title: "Shop" };
const start = 1_766_400_000_000;

const diff = (path: string, lines: string[], extra: Partial<AgentToolDiff> = {}): AgentToolDiff => ({
  path,
  added: lines.length,
  removed: 0,
  preview: {
    patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}\n`).join("")}`,
    numbered: true,
    truncated: false,
  },
  ...extra,
});

let id = 0;
const edit = (diffs: AgentToolDiff[], minutes: number, status = "completed") =>
  ({
    type: "tool",
    id: `t${id++}`,
    title: "Edit",
    kind: "edit",
    status,
    locations: [],
    output: null,
    endedMs: start + minutes * 60_000,
    diffs,
  }) as AgentEntry;
const user = (text: string, from: number, to: number): AgentEntry => ({
  type: "user",
  text,
  attachments: [],
  sentMs: start + from * 60_000,
  doneMs: start + to * 60_000,
});

describe("filmEdits", () => {
  it("keeps the order, the message and the working time, without the time between turns", () => {
    const edits = filmEdits(task, [
      user("Build it", 0, 10),
      edit([diff("/dev/shop/a.ts", ["one"])], 4),
      user("Polish it", 100, 110),
      edit([diff("/dev/shop/b.ts", ["two"])], 103),
    ]);
    expect(edits.map(({ name, message, workedMs }) => [name, message, workedMs])).toEqual([
      ["a.ts", "Build it", 4 * 60_000],
      ["b.ts", "Polish it", 13 * 60_000],
    ]);
  });

  it("leaves out failed calls and private files", () => {
    const edits = filmEdits(task, [
      edit([diff("/dev/shop/a.ts", ["one"])], 1, "failed"),
      edit([diff("/dev/shop/.env", ["KEY=1"]), diff("/dev/shop/.env.example", ["KEY="])], 2),
    ]);
    expect(edits.map((e) => e.name)).toEqual([".env.example"]);
  });

  it("puts changes seen after a command at that command", () => {
    const command = { ...edit([], 1), id: "cmd" } as AgentEntry;
    const edits = filmEdits(task, [
      { ...user("Go", 0, 5), turnDiffs: [diff("/dev/shop/gen.ts", ["x"], { afterToolId: "cmd" })] } as AgentEntry,
      command,
      edit([diff("/dev/shop/a.ts", ["one"])], 2),
    ]);
    expect(edits.map((e) => e.name)).toEqual(["gen.ts", "a.ts"]);
  });
});

describe("storyboard", () => {
  it("is null without a line of code to show", () => {
    expect(storyboard(task, "Agent", [])).toBeNull();
    const unknown = filmEdits(task, [edit([diff("/dev/shop/a.ts", [], { preview: null })], 1)]);
    expect(storyboard(task, "Agent", unknown)).toBeNull();
  });

  it("fits any number of edits in 30 seconds and still counts all of them", () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      edit(
        [
          diff(
            `/dev/shop/f${i % 20}.ts`,
            Array.from({ length: 1 + (i % 40) }, (_l, n) => `line ${n}`),
          ),
        ],
        i,
      ),
    );
    const edits = filmEdits(task, many);
    const film = storyboard(task, "Agent", edits)!;
    expect(film.duration).toBeLessThanOrEqual(FILM_SECONDS + 0.001);
    expect(film.shots[0]!.edit).toBe(edits[0]);
    expect(film.shots.at(-1)!.edit).toBe(edits.at(-1));
    expect(film.totals.files).toBe(20);
    expect(film.totals.added).toBe(edits.reduce((sum, e) => sum + e.added, 0));
    const times = film.progress.map((step) => step.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("types a shot's lines and holds them before the next one", () => {
    const edits = filmEdits(task, [
      edit([diff("/dev/shop/a.ts", ["one"])], 1),
      edit([diff("/dev/shop/b.ts", ["two"])], 2),
    ]);
    const film = storyboard(task, "Agent", edits)!;
    const [first, second] = film.shots;
    expect(shotAt(film, 0)).toBeNull();
    expect(shotAt(film, first!.start)).toBe(first);
    expect(shotAt(film, film.duration)).toBe(second);
    expect(typedShare(first!, first!.start)).toBe(0);
    expect(typedShare(first!, first!.start + (first!.end - first!.start) * 0.8)).toBe(1);
  });
});
