// ASCII dice tumble: a small cube rides across the line — digits dialing
// 1–6 as it wobbles — then its edges crumble into ░▒▓ dust as it lands,
// settling on the final face. Frame generation (diceFrames) is pure and
// separated from rendering (playDiceTumble) so tests never need a TTY.
import { env, stdout } from "node:process";

const CUBE_WIDTH = 5;
const FRAME_LINES = 3;
const FRAME_MS = 55;
export const DEFAULT_FRAME_COUNT = 16;
const DEFAULT_WIDTH = 44;

const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

// crumble 0 = intact; 1–2 = corners flaking to dust mid-landing. The two
// intact forms alternate per frame to read as a wobble while tumbling.
function cube(digit: number, crumble: 0 | 1 | 2, square: boolean): string[] {
  if (crumble === 1) {
    return ["▓═══╗", `║ ${digit} ║`, "╚═══▓"];
  }
  if (crumble === 2) {
    return ["▒═══▓", `░ ${digit} ║`, "╚═══▒"];
  }
  return square
    ? ["╔═══╗", `║ ${digit} ║`, "╚═══╝"]
    : ["╭───╮", `│ ${digit} │`, "╰───╯"];
}

// Fading dust kicked up behind the cube on the middle line only.
function trail(pos: number): string {
  const chars: string[] = Array(Math.max(0, pos)).fill(" ");
  const marks: Array<[number, string]> = [
    [pos - 2, "▓"],
    [pos - 4, "▒"],
    [pos - 6, "░"],
  ];
  for (const [at, ch] of marks) {
    if (at >= 0 && at < chars.length) {
      chars[at] = ch;
    }
  }
  return chars.join("");
}

export function diceFrames(
  finalRoll: number,
  frameCount: number = DEFAULT_FRAME_COUNT,
  width: number = DEFAULT_WIDTH
): string[][] {
  const frames: string[][] = [];
  const maxPos = Math.max(0, width - CUBE_WIDTH);
  const tumbleCount = Math.max(1, Math.round(frameCount * 0.7));
  const settleIndex = frameCount - 1;

  for (let i = 0; i < frameCount; i++) {
    const tumbling = i < tumbleCount;
    // Decelerating ease so the cube coasts into its landing spot.
    const t = tumbling ? i / Math.max(1, tumbleCount - 1) : 1;
    const pos = Math.round(maxPos * (1 - (1 - t) ** 2));
    // Digits dial deterministically while tumbling, then lock to the roll.
    // Step by 5 (coprime with 6) so the flicker visits every face.
    const digit = tumbling ? ((finalRoll + i * 5) % 6) + 1 : finalRoll;
    const crumble = (
      tumbling || i === settleIndex ? 0 : clamp(i - tumbleCount + 1, 1, 2)
    ) as 0 | 1 | 2;
    const face = cube(digit, crumble, i % 2 === 0 || !tumbling);
    const pad = " ".repeat(pos);
    frames.push([
      pad + face[0],
      (tumbling ? trail(pos) : pad) + face[1],
      pad + face[2],
    ]);
  }
  return frames;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Renders the tumble in place over three lines, then erases itself so the
// topic card prints where the dice landed. Skips entirely off-TTY, on dumb
// terminals, in CI, or when ROLL_NO_ANIM is set — and total runtime stays
// under a second, so there's no need for a skip key. No color is emitted,
// which makes NO_COLOR trivially honored.
export async function playDiceTumble(finalRoll: number): Promise<void> {
  if (!stdout.isTTY || env.TERM === "dumb" || env.CI || env.ROLL_NO_ANIM) {
    return;
  }

  const width = clamp((stdout.columns ?? DEFAULT_WIDTH) - 4, 20, DEFAULT_WIDTH);
  const frames = diceFrames(finalRoll, DEFAULT_FRAME_COUNT, width);

  // Ctrl+C during the ~0.9s window must not leave the cursor hidden.
  const onSigint = () => {
    stdout.write(SHOW_CURSOR);
    process.exit(130);
  };
  process.once("SIGINT", onSigint);
  stdout.write(HIDE_CURSOR);
  try {
    for (const frame of frames) {
      stdout.write(frame.map((l) => `\x1b[2K  ${l}`).join("\n"));
      await sleep(FRAME_MS);
      stdout.write(`\r\x1b[${FRAME_LINES - 1}A`);
    }
    // Leave no trace: clear the three frame lines, park back at the top.
    stdout.write(`\x1b[2K\n\x1b[2K\n\x1b[2K\r\x1b[${FRAME_LINES - 1}A`);
  } finally {
    process.off("SIGINT", onSigint);
    stdout.write(SHOW_CURSOR);
  }
}
