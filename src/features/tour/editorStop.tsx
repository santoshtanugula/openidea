/** The current stop in the editors that show its file: the line is lit and the note sits below it. */
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from "@codemirror/view";
import { lineInlays, type LineInlay } from "@/workbench/review/lineInlays";
import { registerEditorContribution, type EditorDocContext } from "@/editor/api";
import { ipcPath } from "@/platform/paths";
import { lineOf } from "./model";
import { StopCard } from "./StopCard";
import { absolute, currentStop, useTour } from "./store";

const setNote = StateEffect.define<readonly LineInlay[]>();
const setLitLine = StateEffect.define<number | null>();
const lit = Decoration.line({ class: "cm-tour-line" });

const litLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects)
      if (e.is(setLitLine))
        return e.value === null ? Decoration.none : Decoration.set(lit.range(tr.state.doc.line(e.value + 1).from));
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.baseTheme({
  // Above the caret line, which is the same one at first.
  "& .cm-line.cm-tour-line": { backgroundColor: "var(--accent-soft)", boxShadow: "inset 2px 0 var(--accent)" },
});

function stopExtension(ctx: EditorDocContext): Extension {
  const path = ipcPath(ctx.path);
  const follow = ViewPlugin.define((view) => {
    let shown: ReturnType<typeof currentStop> = null;
    let alive = true;
    const show = () => {
      if (!alive) return;
      const stop = currentStop();
      const own = stop?.file && absolute(stop.file) === path ? stop : null;
      if (own === shown) return;
      shown = own;
      const { doc } = view.state;
      const line = own && lineOf(own, doc.toString().split("\n"));
      // A tour of the whole file, without a line, has its note at the top.
      const at = own ? (line ?? 0) : null;
      view.dispatch({
        effects: [
          setLitLine.of(line),
          setNote.of(at === null ? [] : [{ key: "tour", line: at, content: <StopCard file={own!.file} /> }]),
        ],
      });
    };
    // An editor can't be changed while it is being made.
    queueMicrotask(show);
    const off = useTour.subscribe(show);
    return {
      destroy() {
        alive = false;
        off();
      },
    };
  });
  return [litLine, theme, lineInlays([], setNote), follow];
}

let installed = false;

/** Adds stops to the editors; from the first tour on, so that nobody else pays for them. */
export function showStopsInEditors() {
  if (installed) return;
  installed = true;
  registerEditorContribution({ id: "tour.stop", order: 130, extensions: stopExtension });
}
