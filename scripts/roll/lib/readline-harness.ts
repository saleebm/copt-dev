#!/usr/bin/env bun
// PTY test fixture for readline.ts — exercises the exact interactive sequence
// roll.ts runs: line read → choice prompt → raw-mode suppression window →
// line read → sentinel-terminated block. Driven by readline.pty.test.ts under
// `script -q /dev/null` so stdin is a real TTY (the suppression window no-ops
// on pipes, which is precisely where the freewrite hang hid).
//
// Markers are prefixed so the test can wait for each stage deterministically:
// input written while the suppression window is open gets swallowed by design.
import {
  closeInput,
  readBlock,
  readChoice,
  readLine,
  withInputSuppressed,
} from "./readline";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const first = await readLine();
  console.log(`GOT:${first}`);

  const choice = await readChoice("pick", ["k", "r", "q"]);
  console.log(`CHOICE:${choice}`);

  await withInputSuppressed(() => sleep(150));
  console.log("WINDOW-DONE");

  // Before the stdin.resume() fix, this readLine() never resolved: the
  // suppression window leaves stdin explicitly paused, and a fresh readline
  // interface does not un-pause an explicitly paused stream.
  const second = await readLine();
  console.log(`GOT:${second}`);

  const block = await readBlock(["."]);
  console.log(`BLOCK:${block.replaceAll("\n", "|")}`);

  // Freewrite's auto-progress contract: a blank line also ends a block.
  const block2 = await readBlock([".", ""]);
  console.log(`BLOCK2:${block2.replaceAll("\n", "|")}`);

  closeInput();
  process.exit(0);
}

main().catch((err) => {
  console.error("HARNESS-ERROR", err);
  process.exit(1);
});
