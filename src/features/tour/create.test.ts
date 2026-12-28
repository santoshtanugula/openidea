import { describe, expect, it } from "vitest";
import { checkedStops, replyJson, tourPrompt } from "./create";
import { hotFiles, peopleOf } from "./history";

const wish = { project: "shop", topic: "", language: "English" };
const files: Record<string, string[]> = { "src/pay.ts": ["import x", "", "  charge(total);", "", "  charge(total);"] };
const read = async (file: string) => files[file] ?? null;
const reply = (stop: object) =>
  replyJson(
    `Here it is:\n\`\`\`json\n${JSON.stringify({ title: "T", stops: [{ title: "S", note: "N", ...stop }] })}\n\`\`\``,
  )!;

describe("tourPrompt", () => {
  it("asks for the first day, with what Git says needed fixing", () => {
    const prompt = tourPrompt(wish, { hot: [{ file: "src/pay.ts", fixes: 4 }], people: [] });
    expect(prompt).toContain("The front door");
    expect(prompt).toContain("- src/pay.ts (4 fixes)");
  });

  it("asks about a topic instead when there is one", () => {
    const prompt = tourPrompt({ ...wish, topic: "refunds" }, { hot: [], people: [] });
    expect(prompt).toContain("refunds");
    expect(prompt).not.toContain("The front door");
  });
});

describe("checkedStops", () => {
  it("corrects a line the agent miscounted", async () => {
    const [stop] = await checkedStops(reply({ file: "src/pay.ts", line: 9, code: "charge(total);" }), read);
    expect(stop).toMatchObject({ file: "src/pay.ts", line: 4 });
  });

  it.each([
    ["a file that isn't there", { file: "src/refund.ts", line: 1, code: "x" }],
    ["code that isn't there", { file: "src/pay.ts", line: 3, code: "refund(total);" }],
    ["a file outside the project", { file: "../src/pay.ts", line: 3, code: "charge(total);" }],
    ["no code at all", { file: "src/pay.ts", line: 3 }],
  ])("drops a stop with %s", async (_, stop) => {
    expect(await checkedStops(reply(stop), read)).toEqual([]);
  });
});

it("takes no stops from a reply that isn't a tour", () => {
  for (const text of ["", "I can't do that.", "{broken", '{"a": 1}']) expect(replyJson(text)).toBeNull();
  expect(replyJson('{"stops": [null, 3, {"file": "a"}]}')?.stops).toEqual([]);
});

describe("history", () => {
  it("finds the files fixed again and again, without lock files and docs", () => {
    expect(
      hotFiles([["a.ts", "pnpm-lock.yaml"], ["a.ts", "b.ts", "pnpm-lock.yaml"], ["README.md"], ["README.md"]]),
    ).toEqual([{ file: "a.ts", fixes: 2 }]);
  });

  it("counts people, not bots", () => {
    const by = (author: string, timeMs: number) => ({ author, timeMs });
    expect(peopleOf([by("Meera", 3), by("dependabot[bot]", 4), by("Farhan", 5), by("Meera", 9)])).toEqual([
      { name: "Meera", commits: 2, lastMs: 9 },
      { name: "Farhan", commits: 1, lastMs: 5 },
    ]);
  });
});
