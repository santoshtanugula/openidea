import { expect, it } from "vitest";
import { mp4 } from "./mp4";

const text = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

it("writes an index before the video that points at its first sample", () => {
  const file = mp4({
    width: 1920,
    height: 1080,
    fps: 30,
    config: new Uint8Array([1, 100, 0, 40]),
    samples: [
      { data: new Uint8Array([10, 11, 12]), key: true, frame: 0 },
      { data: new Uint8Array([13]), key: false, frame: 1 },
    ],
  });
  const view = new DataView(file.buffer);
  const boxes: string[] = [];
  for (let at = 0; at < file.length; at += view.getUint32(at)) boxes.push(text(file.slice(at + 4, at + 8)));
  expect(boxes).toEqual(["ftyp", "moov", "mdat"]);
  const all = text(file);
  const offset = view.getUint32(all.indexOf("stco") + 12);
  expect([...file.slice(offset, offset + 4)]).toEqual([10, 11, 12, 13]);
  // In order, frames need no composition offsets.
  expect(all).not.toContain("ctts");
});

it("records the display order when the encoder reorders frames", () => {
  const frame = (n: number, key = false) => ({ data: new Uint8Array([n]), key, frame: n });
  const file = mp4({
    width: 16,
    height: 16,
    fps: 30,
    config: new Uint8Array([1]),
    samples: [frame(0, true), frame(2), frame(1)],
  });
  const at = text(file).indexOf("ctts") + 4;
  const view = new DataView(file.buffer);
  const values = Array.from({ length: 7 }, (_, i) => view.getInt32(at + 4 + i * 4));
  expect(values).toEqual([3, 1, 0, 1, 1000, 1, -1000]);
});
