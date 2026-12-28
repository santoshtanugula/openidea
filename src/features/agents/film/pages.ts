/**
 * The web pages a task built, as they looked along the way. The conversation keeps each edit's
 * lines and the disk has the result, so undoing the edits from the last one back gives every state
 * in between. A page is drawn as an SVG image: in one, the webview runs no script and loads nothing.
 */
import type { AgentEntry, AgentImage } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { dirname } from "@/platform/project";
import { parsePreview } from "../session/EditPreview";
import { redact } from "./privacy";
import type { Film, FilmEdit, FilmPicture, FilmShot } from "./storyboard";

export const PAGE_WIDTH = 1200;
export const PAGE_HEIGHT = 1240;
const MAX_SOURCE = 512 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
/** How often a page that is being written is drawn again. */
const STEPS = 6;

// oxlint-disable-next-line no-control-regex -- they are what it removes
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

type Patch = Pick<FilmEdit, "patch" | "numbered" | "truncated">;

/** `text` without the change of `patch`; null when the change isn't there or isn't known in full. */
export function undoPatch(text: string, { patch, numbered, truncated }: Patch): string | null {
  if (!patch || truncated) return null;
  const { rows } = parsePreview(patch);
  if (!numbered) return undoFragment(text, rows);
  const lines = text.split("\n");
  for (let hunk = rows.at(-1)?.hunk ?? -1; hunk >= 0; hunk--) {
    const own = rows.filter((row) => row.hunk === hunk);
    const after = own.filter((row) => row.prefix !== "-").map((row) => row.text);
    const before = own.filter((row) => row.prefix !== "+").map((row) => row.text);
    const matches = (at: number) => at >= 0 && after.every((line, i) => lines[at + i] === line);
    let at = own[0]?.target ?? -1;
    if (!matches(at)) {
      // Something else moved it since: take the only place it fits.
      if (!after.some((line) => line.trim())) return null;
      const places = lines.flatMap((_, i) => (matches(i) ? [i] : []));
      if (places.length !== 1) return null;
      at = places[0]!;
    }
    lines.splice(at, after.length, ...before);
  }
  return lines.join("\n");
}

/** A replaced fragment has no line numbers and can start or end inside a line. */
function undoFragment(text: string, rows: ReturnType<typeof parsePreview>["rows"]): string | null {
  for (let hunk = rows.at(-1)?.hunk ?? -1; hunk >= 0; hunk--) {
    const own = rows.filter((row) => row.hunk === hunk);
    const side = (other: string) => own.flatMap((row) => (row.prefix === other ? [] : [row.text])).join("\n");
    const after = side("-");
    const at = after.trim() ? text.indexOf(after) : -1;
    if (at < 0 || text.indexOf(after, at + 1) >= 0) return null;
    text = text.slice(0, at) + side("+") + text.slice(at + after.length);
  }
  return text;
}

/** A file's text after each of its edits, last one first known; null where it can't be told. */
export function historyOf(final: string, edits: readonly Patch[]): Array<string | null> {
  const states: Array<string | null> = Array.from({ length: edits.length }, () => null);
  let text: string | null = final;
  for (let i = edits.length - 1; i >= 0 && text !== null; i--) {
    states[i] = text;
    text = undoPatch(text, edits[i]!);
  }
  return states;
}

const isPage = (path: string) => /\.x?html?$/i.test(path);
const isStyle = (path: string) => /\.css$/i.test(path);

async function readText(path: string): Promise<string | null> {
  try {
    const { binary, size } = await call(commands.fsProbe(path));
    if (binary || size > MAX_SOURCE) return null;
    return (await call(commands.fsReadText(path))).replace(/\r\n?/g, "\n");
  } catch {
    return null;
  }
}

/** Resolves a relative or root-relative reference; null for anything that isn't a file of the project. */
export function localFile(page: string, root: string, href: string): string | null {
  const clean = href.replace(/[?#].*$/, "");
  if (!clean || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(clean)) return null;
  const parts = (clean.startsWith("/") ? root : dirname(page)).split(/[\\/]/);
  for (const part of clean.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") {
      try {
        parts.push(decodeURIComponent(part));
      } catch {
        return null;
      }
    }
  }
  const path = parts.join("/");
  return path.startsWith(`${root.replace(/\\/g, "/").replace(/\/+$/, "")}/`) ? path : null;
}

/** A style sheet for the drawn page: its root there is the `html` element, not the document's. */
const pageStyles = (css: string) => css.replace(/:root\b/g, "html").replace(/@import[^;]*;/g, "");

/** `html` as a self-contained SVG image. `style` and `image` give the project files the page links to. */
export async function pageSvg(
  html: string,
  style: (href: string) => string | null | Promise<string | null>,
  image: (src: string) => Promise<string | null>,
): Promise<string> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, noscript, iframe, object, embed, template").forEach((el) => el.remove());
  await Promise.all(
    [...doc.querySelectorAll("link")].map(async (link) => {
      const css = link.relList.contains("stylesheet") ? await style(link.getAttribute("href") ?? "") : null;
      if (css === null) return link.remove();
      const el = doc.createElement("style");
      el.textContent = css;
      link.replaceWith(el);
    }),
  );
  doc.querySelectorAll("style").forEach((el) => {
    el.textContent = pageStyles(el.textContent ?? "");
  });
  await Promise.all(
    [...doc.querySelectorAll("img")].map(async (el) => {
      const src = el.getAttribute("src") ?? "";
      el.removeAttribute("srcset");
      el.removeAttribute("loading");
      if (src.startsWith("data:")) return;
      const data = await image(src);
      if (data) el.setAttribute("src", data);
      else el.removeAttribute("src");
    }),
  );
  const root = doc.documentElement;
  const base = doc.createElement("style");
  base.textContent = "html{display:block;min-height:100%;background:Canvas;color-scheme:light;overflow:hidden}";
  doc.head.prepend(base);
  // Control characters are valid in HTML and not in XML.
  const xhtml = new XMLSerializer().serializeToString(root).replace(CONTROL_CHARACTERS, "");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_WIDTH}" height="${PAGE_HEIGHT}">` +
    `<foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`
  );
}

export async function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

/** Whether the webview lets the film read back what it drew: some call any SVG image foreign. */
function readable(image: HTMLImageElement): boolean {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.drawImage(image, 0, 0, 1, 1);
  try {
    ctx.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

/** The first `share` of a page's body: what a reader has seen typed so far. */
export function partialPage(html: string, share: number): string {
  if (share >= 1) return html;
  const body = /<body[^>]*>/i.exec(html);
  // The head is there from the start: a page without its styles isn't what anybody saw.
  const from = body ? body.index + body[0].length : 0;
  const lines = html.slice(from).split("\n");
  const cut = lines.slice(0, Math.ceil(lines.length * share)).join("\n");
  // Never end inside a tag.
  return html.slice(0, from) + cut.replace(/<[^>]*$/, "");
}

/** The state of each page and style sheet after every edit of the task. */
async function pageStates(edits: readonly FilmEdit[]) {
  const states = new Map<string, Array<{ edit: number; text: string | null }>>();
  const byPath = new Map<string, number[]>();
  edits.forEach((edit, i) => {
    if (isPage(edit.path) || isStyle(edit.path)) byPath.set(edit.path, [...(byPath.get(edit.path) ?? []), i]);
  });
  await Promise.all(
    [...byPath].map(async ([path, own]) => {
      const final = await readText(path);
      if (final === null) return;
      const history = historyOf(
        final,
        own.map((i) => edits[i]!),
      );
      states.set(
        path,
        own.map((edit, i) => ({ edit, text: history[i]! })),
      );
    }),
  );
  return states;
}

/** Pictures of the pages the task wrote, drawn again as each shot changes them. */
export async function pagePictures(film: Film, edits: readonly FilmEdit[], root: string): Promise<FilmPicture[]> {
  const states = await pageStates(edits);
  const untouched = new Map<string, Promise<string | null>>();
  const images = new Map<string, Promise<string | null>>();
  const now = (path: string) => {
    if (!untouched.has(path)) untouched.set(path, readText(path));
    return untouched.get(path)!;
  };
  const stateAt = (path: string, edit: number): string | null | undefined => {
    const own = states.get(path);
    if (!own) return undefined;
    return own.filter((state) => state.edit <= edit).at(-1)?.text ?? null;
  };
  const image = (page: string) => (src: string) => {
    const path = localFile(page, root, src);
    if (!path) return Promise.resolve(null);
    if (!images.has(path)) {
      images.set(
        path,
        (async () => {
          if ((await call(commands.fsProbe(path))).size > MAX_IMAGE) return null;
          return call(commands.fsReadImage(path));
        })().catch(() => null),
      );
    }
    return images.get(path)!;
  };

  /** The page a style sheet belongs to: the last one edited, else the index beside or above it. */
  const pageOf = async (shot: FilmShot, edit: number): Promise<string | null> => {
    if (isPage(shot.edit.path)) return shot.edit.path;
    if (!isStyle(shot.edit.path)) return null;
    const last = edits.slice(0, edit).findLast((e) => isPage(e.path) && states.has(e.path));
    if (last) return last.path;
    const dir = dirname(shot.edit.path);
    for (const candidate of [`${dir}/index.html`, `${dirname(dir)}/index.html`]) {
      // oxlint-disable-next-line no-await-in-loop -- the nearest page wins
      if (candidate.startsWith(root) && (await now(candidate)) !== null) return candidate;
    }
    return null;
  };

  const pictures: FilmPicture[] = [];
  const written = new Set<string>();
  for (const shot of film.shots) {
    const edit = edits.indexOf(shot.edit);
    // oxlint-disable-next-line no-await-in-loop -- in film order, one page in memory at a time
    const page = await pageOf(shot, edit);
    if (!page) continue;
    // oxlint-disable-next-line no-await-in-loop -- see above
    const html = stateAt(page, edit) ?? (states.has(page) ? null : await now(page));
    if (html === null) continue;
    const isNew = page === shot.edit.path && !written.has(page) && shot.edit.removed === 0;
    written.add(page);
    const steps = isNew ? STEPS : 1;
    for (let step = 1; step <= steps; step++) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- see above
        const svg = await pageSvg(
          redact(partialPage(html, step / steps)),
          async (href) => {
            const path = localFile(page, root, href);
            if (!path) return null;
            const state = stateAt(path, edit);
            return state === undefined ? now(path) : state;
          },
          image(page),
        );
        // oxlint-disable-next-line no-await-in-loop -- see above
        const drawn = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
        if (!readable(drawn)) return [];
        pictures.push({
          at: shot.start + (shot.end - shot.start) * (isNew ? (step / steps) * 0.75 : 0.5),
          image: drawn,
          width: PAGE_WIDTH,
          height: PAGE_HEIGHT,
        });
      } catch {
        // A page the webview can't draw has no picture; the film shows the files instead.
      }
    }
  }
  return pictures;
}

/** A screenshot the agent took, rather than a picture it read from the project. */
function isScreenshot(tool: Extract<AgentEntry, { type: "tool" }>, root: string): boolean {
  if (tool.kind !== "read") return true;
  return tool.locations.every((path) => /screen-?shot/i.test(path) || !path.startsWith(root));
}

/** The agent's own screenshots of what it built, each after the edit it came from. */
export async function screenshotPictures(
  film: Film,
  entries: readonly AgentEntry[],
  root: string,
): Promise<FilmPicture[]> {
  const byShot = new Map<FilmShot, AgentImage>();
  entries.forEach((entry, index) => {
    if (entry.type !== "tool" || entry.status !== "completed" || !entry.images?.length) return;
    if (!isScreenshot(entry, root)) return;
    const shot = film.shots.findLast((s) => s.edit.entry <= index);
    if (shot) byShot.set(shot, entry.images.at(-1)!);
  });
  const pictures = await Promise.all(
    [...byShot].map(async ([shot, { mimeType, data }]): Promise<FilmPicture[]> => {
      try {
        const image = await loadImage(`data:${mimeType};base64,${data}`);
        const { naturalWidth: width, naturalHeight: height } = image;
        if (width < 200 || height < 120) return [];
        return [{ at: shot.start + (shot.end - shot.start) * 0.7, image, width, height }];
      } catch {
        return [];
      }
    }),
  );
  return pictures.flat();
}
