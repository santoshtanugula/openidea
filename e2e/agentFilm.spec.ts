import type { AgentEntry, AgentTask } from "../src/bindings";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import type { Page } from "@playwright/test";

const task: AgentTask = {
  id: "film-e2e-1",
  title: "Bakery page",
  provider: "claude",
  status: "ready",
  isolation: "local",
  model: "claude-sonnet-4-5",
  cwd: "/dev/bakery",
  branch: null,
  base: null,
  baseCommit: null,
  error: null,
  createdMs: 1766400000000,
  updatedMs: 1766400120000,
  config: [],
  commands: [],
  usage: null,
  queue: [],
};

const html = '<body style="margin:0;background:rgb(200,40,90);height:2000px">\n<h1>Cakes</h1>\n</body>\n';
const entries: AgentEntry[] = [
  { type: "user", text: "Build a page for the bakery", attachments: [], sentMs: 1766400000000, doneMs: 1766400120000 },
  {
    type: "tool",
    id: "t1",
    title: "Write index.html",
    kind: "edit",
    status: "completed",
    locations: [],
    output: null,
    endedMs: 1766400060000,
    diffs: [
      {
        path: "/dev/bakery/index.html",
        added: 3,
        removed: 0,
        preview: {
          patch: `@@ -0,0 +1,3 @@\n${html
            .trimEnd()
            .split("\n")
            .map((line) => `+${line}\n`)
            .join("")}`,
          numbered: true,
          truncated: false,
        },
      },
    ],
  },
];

async function watch(page: Page, conversation: AgentEntry[]) {
  await stubDesktop(page);
  await page.evaluate(
    async ({ sampleTask, sampleEntries, source }) => {
      const h = window.__ipc.handlers;
      h.file_dialog_needs_gtk = () => false;
      h["plugin:dialog|save"] = () => "/tmp/film.mp4";
      h.agent_entries = () => sampleEntries;
      h.agent_changes = () => [];
      h.fs_probe = () => ({ binary: false, size: source.length, tooLarge: false });
      h.fs_read_text = () => source;
      h.fs_replace_file_bytes = () => null;
      const storePath = "/src/features/agents/store.ts";
      const contribPath = "/src/workbench/contributions.ts";
      const [store, { toolWindowService }] = await Promise.all([
        import(/* @vite-ignore */ storePath),
        import(/* @vite-ignore */ contribPath),
      ]);
      store.useAgents.setState({
        loaded: true,
        error: null,
        providers: [{ id: "claude", name: "Claude Code", installed: true } as never],
        tasks: new Map([[sampleTask.id, sampleTask]]),
        entries: new Map(),
        unread: new Set(),
        docked: null,
        homeOpen: false,
        sessionLocation: "editor",
      });
      toolWindowService().show("agents", true);
    },
    { sampleTask: task, sampleEntries: conversation, source: html },
  );
  await page
    .getByRole("tree", { name: "Agent tasks" })
    .getByText(task.title, { exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Watch as Film", exact: true }).click();
}

test("a task plays as a film of its code and page, and is saved as a video", async ({ workbench: page }) => {
  await watch(page, entries);
  const film = page.getByRole("img", { name: "Film of Bakery page" });
  await expect(film).toBeVisible();
  const position = page.getByRole("slider", { name: "Film position" });
  const seconds = async () => Number(await position.inputValue());
  await expect.poll(seconds).toBeGreaterThan(0.3);
  await page.getByRole("button", { name: "Pause", exact: true }).click();

  // From the keyboard: the end shows the page the task wrote.
  await position.focus();
  await page.keyboard.press("End");
  await expect
    .poll(() =>
      film.evaluate((canvas: HTMLCanvasElement) =>
        Array.from(canvas.getContext("2d")!.getImageData(1300, 700, 1, 1).data.slice(0, 3)),
      ),
    )
    .toEqual([200, 40, 90]);
  await expect(page.getByRole("button", { name: "Play Again" })).toBeVisible();

  await page.getByRole("button", { name: "Save Video…" }).click();
  await expect(page.getByText("Film saved")).toBeVisible({ timeout: 30_000 });
  const [{ data }] = (await ipcCalls(page, "fs_replace_file_bytes")) as [{ data: string }];
  const file = Buffer.from(data, "base64");
  // MP4, or WebM in a browser without an MP4 encoder.
  expect(file.subarray(4, 8).toString() === "ftyp" || file.readUInt32BE(0) === 0x1a45dfa3).toBe(true);
  expect(file.length).toBeGreaterThan(10_000);
});

test("a task without edits says why there is no film", async ({ workbench: page }) => {
  await watch(page, entries.slice(0, 1));
  await expect(page.getByText("Nothing to show yet")).toBeVisible();
});
