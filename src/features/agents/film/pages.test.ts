import { describe, expect, it } from "vitest";
import { historyOf, localFile, pageSvg, partialPage, undoPatch } from "./pages";

const patch = (text: string, extra = {}) => ({ patch: text, numbered: true, truncated: false, ...extra });

describe("undoPatch", () => {
  it("undoes a numbered patch with several hunks", () => {
    const change = patch("@@ -1,2 +1,2 @@\n-a\n+A\n b\n@@ -4,1 +4,2 @@\n d\n+e\n");
    expect(undoPatch("A\nb\nc\nd\ne\n", change)).toBe("a\nb\nc\nd\n");
  });

  it("finds a hunk that a later edit moved, when there is only one place for it", () => {
    const change = patch("@@ -1,1 +1,1 @@\n-a\n+A\n");
    expect(undoPatch("new\nA\n", change)).toBe("new\na\n");
    expect(undoPatch("new\nA\nA\n", change)).toBeNull();
  });

  it("undoes a fragment that starts and ends inside a line", () => {
    const change = patch("@@ -1,1 +1,1 @@\n-red\n+blue\n", { numbered: false });
    expect(undoPatch("p { color: blue; }", change)).toBe("p { color: red; }");
  });

  it("doesn't guess a change it can't see in full or find", () => {
    expect(undoPatch("a", patch("@@ -0,0 +1,1 @@\n+a\n", { truncated: true }))).toBeNull();
    expect(undoPatch("a", patch("@@ -0,0 +1,1 @@\n+b\n"))).toBeNull();
  });
});

it("knows every state back to the first change that can't be undone", () => {
  const edits = [
    patch("@@ -0,0 +1,1 @@\n+one\n"),
    patch("@@ -1,1 +1,1 @@\n-one\n+two\n", { truncated: true }),
    patch("@@ -1,1 +1,1 @@\n-two\n+three\n"),
  ];
  expect(historyOf("three\n", edits)).toEqual([null, "two\n", "three\n"]);
});

it("resolves references inside the project only", () => {
  const page = "/dev/shop/pages/index.html";
  expect(localFile(page, "/dev/shop", "../css/a.css?v=2")).toBe("/dev/shop/css/a.css");
  expect(localFile(page, "/dev/shop", "/css/a.css")).toBe("/dev/shop/css/a.css");
  for (const href of ["https://example.com/a.css", "//cdn/a.css", "../../other/a.css", "data:text/css,a", ""])
    expect(localFile(page, "/dev/shop", href)).toBeNull();
});

it("shows a growing page with its head, never half a tag", () => {
  const html = '<head><title>T</title></head>\n<body>\n<p>one</p>\n<p\nclass="x">two</p>\n</body>';
  expect(partialPage(html, 0.6)).toBe("<head><title>T</title></head>\n<body>\n<p>one</p>\n");
  expect(partialPage(html, 1)).toBe(html);
});

it("draws a page without its scripts, with the project's styles and images", async () => {
  const svg = await pageSvg(
    '<link rel="stylesheet" href="a.css"><script>alert(1)</script><img src="logo.png"><img src="https://x.test/t.gif"><p>Hi',
    (href) => (href === "a.css" ? ':root { color: red } @import "b.css";' : null),
    async (src) => (src === "logo.png" ? "data:image/png;base64,AA==" : null),
  );
  expect(svg).not.toContain("<script");
  expect(svg).not.toContain("@import");
  expect(svg).not.toContain("x.test");
  expect(svg).toContain("html { color: red }");
  expect(svg).toContain("data:image/png;base64,AA==");
  expect(new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror")).toBeNull();
});
