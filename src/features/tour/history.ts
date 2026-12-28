/** What Git knows that the code doesn't say: which files keep needing fixes, and who knows them. */
import type { Commit_Serialize as Commit } from "@/bindings";
import { getContext } from "@/platform/context";
import { call, commands } from "@/platform/ipc";

const RECENT = 400;
const MAX_FIXES = 40;
const MAX_HOT = 8;
const FIX = /\b(?:fix(?:e[sd])?|bug|hotfix|regression|revert|crash)\b|修复|修正/i;
/** Changed with everything else, so no sign of trouble. */
const NOISE =
  /(?:^|\/)(?:package-lock\.json|[^/]*\.lock|[^/]*lock\.ya?ml|go\.sum|CHANGELOG[^/]*)$|\.(?:md|svg|png|snap)$/i;

export interface Person {
  name: string;
  commits: number;
  lastMs: number | null;
}

export interface HotFile {
  file: string;
  fixes: number;
}

/** Automated accounts can't be asked. */
const isBot = (name: string) => /\[bot\]|^(?:dependabot|renovate|github-actions)\b/i.test(name);

/** The people behind `commits`, those with most of them first. */
export function peopleOf(commits: ReadonlyArray<Pick<Commit, "author" | "timeMs">>): Person[] {
  const people = new Map<string, Person>();
  for (const { author, timeMs } of commits) {
    if (!author || isBot(author)) continue;
    const person = people.get(author);
    if (!person) people.set(author, { name: author, commits: 1, lastMs: timeMs });
    else {
      person.commits++;
      if (timeMs !== null && (person.lastMs ?? 0) < timeMs) person.lastMs = timeMs;
    }
  }
  return [...people.values()].sort((a, b) => b.commits - a.commits || (b.lastMs ?? 0) - (a.lastMs ?? 0));
}

export function hotFiles(fixes: ReadonlyArray<readonly string[]>): HotFile[] {
  const counts = new Map<string, number>();
  for (const files of fixes)
    for (const file of new Set(files)) if (!NOISE.test(file)) counts.set(file, (counts.get(file) ?? 0) + 1);
  return [...counts]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_HOT)
    .map(([file, count]) => ({ file, fixes: count }));
}

const log = (path: string | null, limit: number) =>
  call(
    commands.vcsLog(null, {
      branch: "HEAD",
      path,
      author: null,
      text: null,
      range: null,
      skip: 0,
      limit,
      ...(path ? { follow: true } : {}),
    }),
  );

export interface ProjectHistory {
  hot: HotFile[];
  people: Person[];
}

const NOTHING: ProjectHistory = { hot: [], people: [] };

/** Empty outside a repository, or when Git can't answer. */
export async function projectHistory(): Promise<ProjectHistory> {
  if (!getContext().vcsAvailable) return NOTHING;
  try {
    const commits = await log(null, RECENT);
    const fixes = commits.filter((c) => c.parents.length < 2 && FIX.test(c.summary)).slice(0, MAX_FIXES);
    const changed: string[][] = [];
    // A few at a time: each one is a Git process.
    for (let i = 0; i < fixes.length; i += 6) {
      const some = fixes
        .slice(i, i + 6)
        .map(async (c) =>
          (await call(commands.vcsCommitFiles(null, c.id)).catch(() => []))
            .filter((f) => f.kind !== "deleted")
            .map((f) => f.path),
        );
      // oxlint-disable-next-line no-await-in-loop -- see above
      changed.push(...(await Promise.all(some)));
    }
    return { hot: hotFiles(changed), people: peopleOf(commits) };
  } catch {
    return NOTHING;
  }
}

/** Who changed `path` most, for "who can I ask about this?". */
export async function peopleBehind(path: string): Promise<Person[]> {
  if (!getContext().vcsAvailable) return [];
  return peopleOf(await log(path, 60).catch(() => []));
}
