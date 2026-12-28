/** Draws a film's frame at any time: the player, the scrubber and the encoder all use this. */
import {
  endingAt,
  OPENING_SECONDS,
  shotAt,
  typedShare,
  type Film,
  type FilmPicture,
  type FilmRow,
  type FilmShot,
} from "./storyboard";

export type FilmShape = "wide" | "tall";
export const FRAME: Record<FilmShape, { width: number; height: number }> = {
  wide: { width: 1920, height: 1080 },
  tall: { width: 1080, height: 1920 },
};

const TOKEN_COLORS = {
  keyword: "--syn-keyword",
  modifier: "--syn-keyword",
  controlKeyword: "--syn-keyword",
  operatorKeyword: "--syn-keyword",
  string: "--syn-string",
  string2: "--syn-string",
  number: "--syn-number",
  bool: "--syn-number",
  atom: "--syn-number",
  typeName: "--syn-type",
  className: "--syn-type",
  namespace: "--syn-type",
  tagName: "--syn-tag",
  comment: "--syn-comment",
  meta: "--syn-annotation",
  macroName: "--syn-annotation",
  propertyName: "--syn-property",
  definition: "--syn-function",
  punctuation: "--syn-punct",
  operator: "--syn-punct",
  invalid: "--syn-invalid",
} as const;

const COLORS = {
  frame: "--bg-frame",
  island: "--bg-island",
  text: "--fg",
  strong: "--fg-strong",
  muted: "--fg-muted",
  line: "--border",
  inserted: "--diff-inserted",
  added: "--success",
  removed: "--danger",
  accent: "--accent",
  code: "--fg-editor",
} as const;

export interface FilmTheme {
  colors: Record<keyof typeof COLORS, string>;
  tokens: Record<string, string>;
  ui: string;
  mono: string;
}

/** The IDE theme's colours and fonts, as a canvas takes them. */
export function filmTheme(el: Element): FilmTheme {
  const probe = document.createElement("span");
  probe.style.display = "none";
  el.append(probe);
  const color = (token: string) => {
    probe.style.color = `var(${token})`;
    return getComputedStyle(probe).color;
  };
  const font = (token: string) => {
    probe.style.fontFamily = `var(${token})`;
    return getComputedStyle(probe).fontFamily;
  };
  const theme: FilmTheme = {
    colors: Object.fromEntries(
      Object.entries(COLORS).map(([name, token]) => [name, color(token)]),
    ) as FilmTheme["colors"],
    tokens: Object.fromEntries(Object.entries(TOKEN_COLORS).map(([name, token]) => [name, color(token)])),
    ui: font("--font-ui"),
    mono: font("--font-mono"),
  };
  probe.remove();
  return theme;
}

/** The words on screen, already in the user's language. */
export interface FilmWords {
  files: (count: number) => string;
  /** "Worked for {time}". */
  worked: (time: string) => string;
  madeWith: string;
}

export interface FrameOptions {
  shape: FilmShape;
  theme: FilmTheme;
  words: FilmWords;
  pictures: readonly FilmPicture[];
  messages: boolean;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const ease = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

function roundedPath(ctx: Ctx, { x, y, w, h }: Box, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function island(ctx: Ctx, box: Box, theme: FilmTheme) {
  roundedPath(ctx, box, 20);
  ctx.fillStyle = theme.colors.island;
  ctx.fill();
}

/** `text` cut with an ellipsis to `width`; `head` keeps its end instead, for paths. */
function fit(ctx: Ctx, text: string, width: number, head = false): string {
  if (ctx.measureText(text).width <= width) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  const cut = (n: number) =>
    head ? `…${chars.slice(chars.length - n).join("")}` : `${chars.slice(0, n).join("").trimEnd()}…`;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (ctx.measureText(cut(mid)).width <= width) low = mid;
    else high = mid - 1;
  }
  return cut(low);
}

/** Lines of at most `width`, breaking between words, or inside a run without spaces. */
function wrap(ctx: Ctx, text: string, width: number, max: number): string[] {
  const lines: string[] = [];
  let rest = text;
  while (rest && lines.length < max) {
    if (lines.length === max - 1 || ctx.measureText(rest).width <= width) {
      lines.push(fit(ctx, rest, width));
      break;
    }
    const chars = Array.from(rest);
    let n = 1;
    while (n < chars.length && ctx.measureText(chars.slice(0, n + 1).join("")).width <= width) n++;
    const line = chars.slice(0, n).join("");
    const space = line.lastIndexOf(" ");
    const cut = space > 0 ? space : line.length;
    lines.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  return lines;
}

function drawRow(ctx: Ctx, row: FilmRow, x: number, y: number, limit: number, chars: number, theme: FilmTheme) {
  const shown = row.text.slice(0, Math.max(0, Math.floor(chars)));
  let left = x;
  let at = 0;
  const piece = (to: number, color: string) => {
    const text = shown.slice(at, to).replace(/\t/g, "    ");
    if (text && left < limit) {
      ctx.fillStyle = color;
      ctx.fillText(text, left, y);
      left += ctx.measureText(text).width;
    }
    at = Math.max(at, Math.min(to, shown.length));
  };
  for (const token of row.tokens) {
    if (token.from >= shown.length) break;
    if (token.to <= at) continue;
    if (token.from > at) piece(token.from, theme.colors.code);
    const cls = token.cls.split(" ").map((name) => name.replace(/^tok-/, ""));
    piece(token.to, theme.tokens[cls.at(-1)!] ?? theme.tokens[cls[0]!] ?? theme.colors.code);
  }
  piece(shown.length, theme.colors.code);
  return left;
}

function drawCode(ctx: Ctx, box: Box, shot: FilmShot, time: number, { theme, shape }: FrameOptions) {
  const pad = 36;
  const { edit } = shot;
  island(ctx, box, theme);
  ctx.save();
  roundedPath(ctx, box, 20);
  ctx.clip();

  ctx.textBaseline = "middle";
  ctx.font = `500 26px ${theme.ui}`;
  const counts: Array<[string, string]> = [];
  if (edit.added) counts.push([`+${edit.added}`, theme.colors.added]);
  if (edit.removed) counts.push([`−${edit.removed}`, theme.colors.removed]);
  let right = box.x + box.w - pad;
  for (const [text, color] of [...counts].reverse()) {
    right -= ctx.measureText(text).width;
    ctx.fillStyle = color;
    ctx.fillText(text, right, box.y + 40);
    right -= 18;
  }
  ctx.fillStyle = theme.colors.muted;
  ctx.fillText(fit(ctx, edit.name, right - box.x - pad, true), box.x + pad, box.y + 40);
  ctx.fillStyle = theme.colors.line;
  ctx.fillRect(box.x, box.y + 78, box.w, 2);

  const area = { x: box.x, y: box.y + 80, w: box.w, h: box.h - 80 };
  ctx.beginPath();
  ctx.rect(area.x, area.y, area.w, area.h);
  ctx.clip();
  const size = shape === "wide" ? 25 : 27;
  const height = Math.round(size * 1.66);
  ctx.font = `400 ${size}px ${theme.mono}`;

  // Typed by character over the added lines, so long and short lines take a fair share.
  const lengths = edit.rows.map((row) => (row.sign === "+" ? row.text.length + 6 : 0));
  const total = lengths.reduce((a, b) => a + b, 0);
  let typed = typedShare(shot, time) * total;
  let caret = 0;
  const visible: Array<{ row: FilmRow; chars: number }> = [];
  for (const [i, row] of edit.rows.entries()) {
    if (row.sign !== "+") {
      // What comes after the typed text is on screen already, below it.
      visible.push({ row, chars: row.text.length });
      continue;
    }
    if (typed <= 0) continue;
    visible.push({ row, chars: Math.min(typed, row.text.length) });
    typed -= lengths[i]!;
    caret = visible.length - 1;
  }
  const fits = Math.floor((area.h - 40) / height);
  const scroll = Math.max(0, Math.min(visible.length - fits, caret - fits + 4));
  visible.forEach(({ row, chars }, i) => {
    const y = area.y + 20 + (i - scroll) * height;
    if (y < area.y - height || y > area.y + area.h) return;
    if (row.sign !== " ") {
      ctx.globalAlpha = row.sign === "+" ? 0.6 : 0.14;
      ctx.fillStyle = row.sign === "+" ? theme.colors.inserted : theme.colors.removed;
      ctx.fillRect(area.x + 14, y, area.w - 28, height);
      ctx.globalAlpha = row.sign === "-" ? 0.6 : 1;
    }
    const end = drawRow(ctx, row, area.x + pad, y + height / 2, area.x + area.w, chars, theme);
    ctx.globalAlpha = 1;
    if (i === caret && row.sign === "+" && chars < row.text.length) {
      ctx.fillStyle = theme.colors.accent;
      ctx.fillRect(end + 2, y + 5, 4, height - 10);
    }
  });
  ctx.restore();
}

/** Fits a picture's width and shows its top, as a browser window would; a phone's picture is shown whole. */
function drawPicture(ctx: Ctx, box: Box, { image, width, height }: FilmPicture) {
  const narrow = width / height < (box.w / box.h) * 0.7;
  const pad = narrow ? 36 : 0;
  const scale = narrow ? Math.min((box.w - 2 * pad) / width, (box.h - 2 * pad) / height) : box.w / width;
  const w = width * scale;
  const h = height * scale;
  const x = box.x + (box.w - w) / 2;
  const y = h < box.h ? box.y + (box.h - h) / 2 : box.y;
  ctx.save();
  if (narrow) {
    roundedPath(ctx, { x, y, w, h }, 20);
    ctx.clip();
  }
  ctx.drawImage(image, x, y, w, h);
  ctx.restore();
}

function drawFiles(ctx: Ctx, box: Box, film: Film, time: number, { theme }: FrameOptions) {
  const pad = 36;
  const height = 58;
  const shown = film.files.filter((file) => file.at <= time);
  const fits = Math.floor((box.h - 2 * pad) / height);
  const largest = Math.max(1, ...film.files.map((file) => file.added + file.removed));
  ctx.textBaseline = "middle";
  shown.slice(-fits).forEach((file, i) => {
    const y = box.y + pad + i * height;
    const grown = ease((time - file.at) / 0.9);
    ctx.globalAlpha = ease((time - file.at) / 0.25);
    ctx.font = `400 25px ${theme.ui}`;
    const count = `+${Math.round(file.added * grown)}`;
    const width = ctx.measureText(count).width;
    ctx.fillStyle = theme.colors.added;
    ctx.fillText(count, box.x + box.w - pad - width, y + 16);
    ctx.fillStyle = theme.colors.text;
    ctx.fillText(fit(ctx, file.name, box.w - 2 * pad - width - 24, true), box.x + pad, y + 16);
    const full = box.w - 2 * pad;
    ctx.fillStyle = theme.colors.line;
    ctx.fillRect(box.x + pad, y + 38, full, 4);
    ctx.fillStyle = theme.colors.added;
    // The square root keeps small files visible beside a large one.
    ctx.fillRect(box.x + pad, y + 38, full * Math.sqrt((file.added + file.removed) / largest) * grown, 4);
    ctx.globalAlpha = 1;
  });
}

const FADE = 0.3;

/** `40s`, `50m`, `2h 05m`: nobody counts the seconds of an hour's work. */
export function workingTime(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))}s`;
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function drawResult(ctx: Ctx, box: Box, film: Film, time: number, options: FrameOptions) {
  const { pictures, theme } = options;
  island(ctx, box, theme);
  ctx.save();
  roundedPath(ctx, box, 20);
  ctx.clip();
  const current = pictures.findLastIndex((picture) => picture.at <= time);
  if (current < 0 || time - pictures[current]!.at < FADE) {
    if (current > 0) drawPicture(ctx, box, pictures[current - 1]!);
    else drawFiles(ctx, box, film, time, options);
  }
  if (current >= 0) {
    ctx.globalAlpha = ease((time - pictures[current]!.at) / FADE);
    ctx.fillStyle = theme.colors.island;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    drawPicture(ctx, box, pictures[current]!);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawFooter(ctx: Ctx, box: Box, film: Film, time: number, shot: FilmShot, options: FrameOptions) {
  const { theme, words, messages, shape } = options;
  const past = film.progress.filter((step) => step.at <= time);
  const now = past.at(-1);
  const facts = [
    now?.workedMs != null ? workingTime(now.workedMs) : null,
    now ? words.files(now.files) : null,
    now ? `+${now.added}` : null,
  ].filter((fact) => fact !== null);
  const stacked = shape === "tall";
  ctx.textBaseline = "middle";
  ctx.font = `500 28px ${theme.ui}`;
  ctx.fillStyle = theme.colors.muted;
  const text = facts.join("   ");
  const width = ctx.measureText(text).width;
  const y = box.y + box.h / 2;
  ctx.fillText(text, stacked ? box.x : box.x + box.w - width, stacked ? y + 26 : y);
  if (!messages || !shot.edit.message) return;
  ctx.font = `500 30px ${theme.ui}`;
  ctx.fillStyle = theme.colors.strong;
  ctx.fillText(fit(ctx, shot.edit.message, stacked ? box.w : box.w - width - 80), box.x, stacked ? y - 22 : y);
}

function drawOpening(ctx: Ctx, film: Film, time: number, { shape, theme }: FrameOptions) {
  const { width, height } = FRAME[shape];
  const margin = shape === "wide" ? 220 : 90;
  ctx.fillStyle = theme.colors.frame;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "alphabetic";
  const size = shape === "wide" ? 92 : 84;
  ctx.font = `600 ${size}px ${theme.ui}`;
  const lines = wrap(ctx, film.title, width - 2 * margin, 3);
  const top = height / 2 - ((lines.length - 1) * size * 1.18) / 2;
  ctx.globalAlpha = ease(time / 0.4);
  ctx.fillStyle = theme.colors.strong;
  lines.forEach((line, i) => ctx.fillText(line, margin, top + i * size * 1.18));
  ctx.font = `500 38px ${theme.ui}`;
  ctx.fillStyle = theme.colors.muted;
  ctx.globalAlpha = ease((time - 0.3) / 0.4);
  ctx.fillText(film.agent, margin, top + (lines.length - 1) * size * 1.18 + 84);
  ctx.globalAlpha = 1;
}

function drawEnding(ctx: Ctx, film: Film, time: number, options: FrameOptions) {
  const { shape, theme, words, pictures } = options;
  const { width, height } = FRAME[shape];
  const shown = ease(time / 0.5);
  const picture = pictures.at(-1);
  const wide = shape === "wide";
  const margin = wide ? 100 : 70;
  ctx.globalAlpha = shown;
  ctx.fillStyle = theme.colors.frame;
  ctx.fillRect(0, 0, width, height);
  let text: Box = { x: wide ? 220 : 90, y: 0, w: width - (wide ? 440 : 180), h: height };
  if (picture) {
    const box: Box = wide
      ? { x: 720, y: margin, w: width - 720 - margin, h: height - 2 * margin }
      : { x: margin, y: margin, w: width - 2 * margin, h: 1060 };
    island(ctx, box, theme);
    ctx.save();
    roundedPath(ctx, box, 20);
    ctx.clip();
    drawPicture(ctx, box, picture);
    ctx.restore();
    text = wide ? { x: margin, y: 0, w: 540, h: height } : { x: margin, y: 1160, w: width - 2 * margin, h: 700 };
  }
  const { totals } = film;
  const title = picture ? 52 : 72;
  ctx.textBaseline = "alphabetic";
  ctx.font = `600 ${title}px ${theme.ui}`;
  const lines = wrap(ctx, film.title, text.w, picture ? 4 : 3);
  const facts: Array<[string, string]> = [
    ...(totals.workedMs ? [[words.worked(workingTime(totals.workedMs)), theme.colors.text] as [string, string]] : []),
    [words.files(totals.files), theme.colors.text],
    [`+${totals.added}`, theme.colors.added],
  ];
  const block = lines.length * title * 1.2 + 40 + facts.length * 52 + 70;
  let y = text.y + (text.h - block) / 2 + title;
  ctx.fillStyle = theme.colors.strong;
  for (const line of lines) {
    ctx.fillText(line, text.x, y);
    y += title * 1.2;
  }
  y += 16;
  ctx.font = `500 36px ${theme.ui}`;
  for (const [fact, color] of facts) {
    ctx.fillStyle = color;
    ctx.fillText(fit(ctx, fact, text.w), text.x, y);
    y += 52;
  }
  if (totals.removed) {
    const added = ctx.measureText(`+${totals.added}  `).width;
    ctx.fillStyle = theme.colors.removed;
    ctx.fillText(`−${totals.removed}`, text.x + added, y - 52);
  }
  ctx.font = `400 28px ${theme.ui}`;
  ctx.fillStyle = theme.colors.muted;
  ctx.fillText(fit(ctx, words.madeWith, text.w), text.x, y + 30);
  ctx.globalAlpha = 1;
}

export function drawFrame(ctx: Ctx, film: Film, time: number, options: FrameOptions): void {
  const { shape, theme } = options;
  const { width, height } = FRAME[shape];
  const margin = 44;
  const shot = shotAt(film, time);
  if (shot) {
    ctx.fillStyle = theme.colors.frame;
    ctx.fillRect(0, 0, width, height);
    const footer = shape === "wide" ? 84 : 150;
    const inner = height - 2 * margin - footer;
    if (shape === "wide") {
      const half = (width - 3 * margin) / 2;
      drawCode(ctx, { x: margin, y: margin, w: half, h: inner }, shot, time, options);
      drawResult(ctx, { x: 2 * margin + half, y: margin, w: half, h: inner }, film, time, options);
    } else {
      const half = (inner - margin) / 2;
      const w = width - 2 * margin;
      drawResult(ctx, { x: margin, y: margin, w, h: half }, film, time, options);
      drawCode(ctx, { x: margin, y: 2 * margin + half, w, h: half }, shot, time, options);
    }
    drawFooter(
      ctx,
      { x: margin, y: height - footer - margin / 2, w: width - 2 * margin, h: footer },
      film,
      time,
      shot,
      options,
    );
  }
  if (time < OPENING_SECONDS + FADE) {
    ctx.save();
    // Fades out over the first shot.
    if (time > OPENING_SECONDS) {
      const canvas = opening(film, options);
      ctx.globalAlpha = 1 - ease((time - OPENING_SECONDS) / FADE);
      ctx.drawImage(canvas, 0, 0);
    } else drawOpening(ctx, film, time, options);
    ctx.restore();
  }
  if (time > endingAt(film)) drawEnding(ctx, film, time - endingAt(film), options);
}

let openingCache: { film: Film; options: FrameOptions; canvas: HTMLCanvasElement } | null = null;

/** The finished title card, to fade as one picture. */
function opening(film: Film, options: FrameOptions): HTMLCanvasElement {
  if (openingCache?.film === film && openingCache.options === options) return openingCache.canvas;
  const canvas = document.createElement("canvas");
  Object.assign(canvas, FRAME[options.shape]);
  drawOpening(canvas.getContext("2d")!, film, OPENING_SECONDS, options);
  openingCache = { film, options, canvas };
  return canvas;
}
