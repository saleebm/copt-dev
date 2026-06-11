import { describe, expect, test } from "bun:test";
import { DEFAULT_FRAME_COUNT, diceFrames } from "./dice-anim";

describe("diceFrames", () => {
  test("produces the requested number of 3-line frames", () => {
    const frames = diceFrames(4);
    expect(frames.length).toBe(DEFAULT_FRAME_COUNT);
    for (const frame of frames) {
      expect(frame.length).toBe(3);
    }
  });

  test("no line ever exceeds the given width", () => {
    for (const roll of [1, 2, 3, 4, 5, 6]) {
      for (const width of [20, 32, 44]) {
        for (const frame of diceFrames(roll, DEFAULT_FRAME_COUNT, width)) {
          for (const line of frame) {
            expect(line.length).toBeLessThanOrEqual(width);
          }
        }
      }
    }
  });

  test("frames are plain text — ANSI escapes live only in the player", () => {
    for (const frame of diceFrames(6)) {
      for (const line of frame) {
        expect(line).not.toContain("\x1b");
      }
    }
  });

  test("cube starts at the left edge and lands at the right edge", () => {
    const width = 40;
    const frames = diceFrames(3, DEFAULT_FRAME_COUNT, width);
    expect(frames[0][0].startsWith("╔")).toBe(true);
    const last = frames.at(-1);
    expect(last?.[0].length).toBe(width);
  });

  test("digits flicker while tumbling but settle on the final roll", () => {
    for (const roll of [1, 2, 3, 4, 5, 6]) {
      const frames = diceFrames(roll);
      const digits = frames.map(
        (f) => f[1].match(/[║│░] (\d) [║│]/)?.[1] ?? ""
      );
      expect(digits.every((d) => d !== "")).toBe(true);
      expect(digits.at(-1)).toBe(String(roll));
      expect(digits.some((d) => d !== String(roll))).toBe(true);
    }
  });

  test("crumble frames appear between tumble and settle, settle is intact", () => {
    const frames = diceFrames(5);
    const joined = frames.map((f) => f.join("\n"));
    expect(joined.some((f) => f.includes("▓═══╗"))).toBe(true);
    const last = joined.at(-1) ?? "";
    expect(last).toContain("╔═══╗");
    expect(last).toContain("╚═══╝");
  });
});
