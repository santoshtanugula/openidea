/** The Tour tool window: the stops of the tour being taken, or the tours to take and a way to make one. */
import { useEffect, useState } from "react";
import { onIdeEvent } from "@/platform/ipc";
import { ipcPath } from "@/platform/paths";
import { useTx } from "@/platform/i18n";
import { Button, EmptyState, Icon, Input, List, Spinner } from "@/ui";
import { maybeAgentsService } from "@/workbench/contributions";
import { StopCard } from "./StopCard";
import {
  cancelCreating,
  createTour,
  draft,
  endTour,
  forgetDraft,
  goTo,
  loadTours,
  saveTour,
  startTour,
  useTour,
  type SavedTour,
} from "./store";
import type { TourStop } from "./model";
import styles from "./Tour.module.css";

export function TourView() {
  const current = useTour((s) => s.current);
  useEffect(() => {
    void loadTours();
    return onIdeEvent("fsChanged", (e) => {
      if ([...e.created, ...e.modified, ...e.removed].some((path) => /\.tour$|\/\.tours$/.test(ipcPath(path))))
        void loadTours();
    });
  }, []);
  return <div className={styles.root}>{current ? <Stops /> : <Tours />}</div>;
}

function Stops() {
  const tx = useTx();
  const tour = useTour((s) => s.current)!;
  const index = useTour((s) => s.index);
  const visited = useTour((s) => s.visited);
  const path = useTour((s) => s.path);
  const [discarding, setDiscarding] = useState(false);
  return (
    <>
      <div className={styles.intro}>
        <h2 className={styles.tourTitle}>{tour.title}</h2>
        {tour.description && <p className={styles.muted}>{tour.description}</p>}
      </div>
      <List<TourStop>
        className={styles.list}
        aria-label={tx("Tour stops")}
        items={tour.stops}
        rowHeight={40}
        getKey={(_, i) => String(i)}
        activeIndex={index}
        onActiveChange={(i) => void goTo(i)}
        onActivate={(_, i) => void goTo(i, true)}
        renderItem={(stop, { index: i }) => (
          <div className={styles.stop}>
            <span className={styles.number} data-visited={(visited.has(i) && i !== index) || undefined}>
              {visited.has(i) && i !== index ? <Icon name="check" size={12} /> : i + 1}
            </span>
            <span className={styles.stopText}>
              <span className={styles.stopTitle}>{stop.title}</span>
              <span className={styles.stopFile}>{stop.file ?? tx("No code to open")}</span>
            </span>
          </div>
        )}
      />
      {!tour.stops[index]?.file && <StopCard file={null} />}
      <div className={styles.buttons}>
        {!path && <Button onClick={() => void saveTour()}>Save Tour</Button>}
        {path ? (
          <Button onClick={endTour}>End Tour</Button>
        ) : (
          // It took an agent several minutes: one click doesn't throw it away.
          <Button
            onClick={() => (discarding ? forgetDraft() : setDiscarding(true))}
            onBlur={() => setDiscarding(false)}
          >
            {discarding ? "Discard for Good" : "Discard"}
          </Button>
        )}
      </div>
    </>
  );
}

function Tours() {
  const tx = useTx();
  const saved = useTour((s) => s.saved);
  const creating = useTour((s) => s.creating);
  const topic = useTour((s) => s.topic);
  const [unsaved] = useState(draft);
  if (creating)
    return (
      <div className={styles.creating} role="status">
        <Spinner />
        <p>{tx`${creating.agent} is reading the project`}</p>
        <p className={styles.muted}>
          {tx("It picks the places worth seeing first. This can take a few minutes; you can keep working.")}
        </p>
        <Button onClick={cancelCreating}>Cancel</Button>
      </div>
    );
  const agent = maybeAgentsService()?.answeringAgent?.() ?? null;
  const tours: SavedTour[] = [...(unsaved ? [{ path: "", tour: unsaved }] : []), ...saved];
  return (
    <>
      {tours.length > 0 && (
        <List<SavedTour>
          className={styles.list}
          aria-label={tx("Tours of this project")}
          items={tours}
          rowHeight={40}
          getKey={({ path }) => path}
          onActivate={({ path, tour }) => void startTour(tour, path || null)}
          renderItem={({ path, tour }) => {
            const count = tour.stops.length;
            return (
              <div className={styles.stop}>
                <Icon name="toolwindow-tour" />
                <span className={styles.stopText}>
                  <span className={styles.stopTitle}>{tour.title}</span>
                  <span className={styles.stopFile}>{path ? tx`${count} stops` : tx`${count} stops, not saved`}</span>
                </span>
              </div>
            );
          }}
        />
      )}
      <EmptyState
        className={styles.create}
        title={tours.length ? undefined : tx("New to this code?")}
        actions={
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              void createTour(topic);
            }}
          >
            {agent && (
              <Input
                value={topic}
                maxLength={200}
                aria-label={tx("What to understand (optional)")}
                placeholder={tx("Whole project, or a topic")}
                onChange={(e) => useTour.setState({ topic: e.target.value })}
              />
            )}
            <Button type="submit" variant={tours.length ? "secondary" : "primary"}>
              {agent ? "Create Tour" : "Set Up an Agent…"}
            </Button>
          </form>
        }
      >
        {agent
          ? tx`${agent} walks you through it, stop by stop: where it starts, what matters most, what breaks often and what to change first. It reads your code and changes nothing.`
          : tx("A coding agent can walk you through it, stop by stop. Tours saved in the project are listed here too.")}
      </EmptyState>
    </>
  );
}
