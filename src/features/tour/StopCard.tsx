/** The note of a stop: below its line in the editor, or in the tool window when it has no code. */
import { useEffect, useRef } from "react";
import { renderMarkup } from "@/editor/lsp/markdown";
import { formatPrettyDay } from "@/platform/dateFormat";
import { useTx } from "@/platform/i18n";
import { Button, IconButton } from "@/ui";
import { maybeAgentsService } from "@/workbench/contributions";
import { askAboutStop, currentStop, endTour, step, useTour } from "./store";
import styles from "./Tour.module.css";

/** `file` is the one it is shown in: the editor of the previous stop may still be there for a moment. */
export function StopCard({ file }: { file: string | null }) {
  const tx = useTx();
  const stop = useTour((s) => (currentStop(s)?.file === file ? currentStop(s) : null));
  const index = useTour((s) => s.index);
  const count = useTour((s) => s.current?.stops.length ?? 0);
  const people = useTour((s) => (s.people?.index === s.index ? s.people.people : null));
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!stop || !useTour.getState().keepFocus) return;
    useTour.setState({ keepFocus: false });
    next.current?.focus();
  }, [stop]);
  if (!stop) return null;
  const go = (by: 1 | -1) => {
    useTour.setState({ keepFocus: true });
    void step(by);
  };
  const names = people
    ?.slice(0, 2)
    .map(({ name, lastMs }) => (lastMs === null ? name : `${name} (${formatPrettyDay(lastMs)})`))
    .join(", ");
  const { title } = stop;
  const number = index + 1;
  const last = index === count - 1;
  return (
    <section className={styles.card} aria-label={tx`Tour stop ${number}: ${title}`}>
      <header className={styles.cardHeader}>
        <h2 className={styles.cardTitle}>{stop.title}</h2>
        <span className={styles.count}>{tx`${number} of ${count}`}</span>
        <IconButton icon="close" size="small" action="tour.end" />
      </header>
      <Note text={stop.note} />
      {names && <p className={styles.people}>{tx`Changed most by ${names}`}</p>}
      <footer className={styles.buttons}>
        <Button ref={next} variant="primary" onClick={() => (last ? endTour() : go(1))}>
          {last ? "Finish" : "Next Stop"}
        </Button>
        {index > 0 && <Button onClick={() => go(-1)}>Back</Button>}
        {file && maybeAgentsService()?.askAbout && <Button onClick={askAboutStop}>Ask</Button>}
      </footer>
    </section>
  );
}

function Note({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.replaceChildren(renderMarkup({ kind: "markdown", value: text }));
  }, [text]);
  return <div ref={ref} className={styles.note} />;
}
