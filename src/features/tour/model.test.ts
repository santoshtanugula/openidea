import { describe, expect, it } from "vitest";
import { formatTour, insideProject, lineOf, parseTour, patternFor, tourFilename, type TourStop } from "./model";

const stop = (extra: Partial<TourStop>): TourStop => ({
  title: "",
  note: "",
  file: "a.ts",
  line: 0,
  pattern: null,
  ...extra,
});

describe("parseTour", () => {
  it("reads a tour written for CodeTour in VS Code", () => {
    const tour = parseTour(
      `{ // a comment
        "$schema": "https://aka.ms/codetour-schema",
        "title": "Basics",
        "steps": [
          { "description": "### Welcome\\nHello." },
          { "file": "src/app.ts", "line": 12, "description": "Starts **here**. Then more." },
          { "file": "src/b.ts", "selection": { "start": { "line": 3, "character": 1 } }, "title": "B", "description": "" },
          { "directory": "src", "description": "The code" },
        ],
      }`,
      "file-name",
    )!;
    expect(tour.title).toBe("Basics");
    expect(tour.stops.map(({ title, file, line }) => [title, file, line])).toEqual([
      ["Welcome", null, null],
      ["Starts here.", "src/app.ts", 11],
      ["B", "src/b.ts", 2],
      ["The code", null, null],
    ]);
  });

  it("is null for anything else", () => {
    for (const source of ["", "[]", "null", "{}", '{"steps": []}', "{"]) expect(parseTour(source, "x")).toBeNull();
  });

  it("reads back what it writes", () => {
    const tour = {
      title: "T",
      description: "D",
      stops: [
        stop({ title: "A", note: "N", line: 4, pattern: "^x$" }),
        stop({ title: "B", note: "M", file: null, line: null }),
      ],
    };
    expect(parseTour(formatTour(tour), "")).toEqual(tour);
  });

  it("never leaves the project", () => {
    for (const path of ["../secret", "/etc/passwd", "C:\\x", "a/../../b", ""]) expect(insideProject(path)).toBeNull();
    expect(insideProject(".\\src\\a.ts")).toBe("src/a.ts");
  });
});

describe("lineOf", () => {
  const lines = ["import x", "", "  pay(total);", "other()", "pay(total);"];

  it("follows the code when lines were added above it", () => {
    const written = stop({ line: 2, pattern: patternFor("pay(total);") });
    expect(lineOf(written, lines)).toBe(2);
    expect(lineOf(written, ["// new", "// new", ...lines])).toBe(4);
  });

  it("falls back to its line, within the file", () => {
    expect(lineOf(stop({ line: 3, pattern: "gone" }), lines)).toBe(3);
    expect(lineOf(stop({ line: 99 }), lines)).toBe(4);
    expect(lineOf(stop({ line: 1, pattern: "(" }), lines)).toBe(1);
    expect(lineOf(stop({ line: null }), lines)).toBeNull();
  });
});

it("names files after the tour", () => {
  expect(tourFilename("First day: Chai & Cart!")).toBe("first-day-chai-cart.tour");
  expect(tourFilename("第一天")).toBe("第一天.tour");
  expect(tourFilename("../..")).toBe("tour.tour");
});
