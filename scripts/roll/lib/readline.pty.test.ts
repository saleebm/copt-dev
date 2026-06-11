// Black-box PTY regression test for the freewrite hang: after a
// withInputSuppressed() raw-mode window, readLine() must still receive input.
// Drives readline-harness.ts through expect(1) so the harness sees a real TTY
// (stdin.isTTY) — with plain piped stdin the suppression window no-ops and the
// bug can't reproduce. macOS script(1) is unusable here: it tcgetattr()s its
// own stdin, which fails on the socketpair Bun.spawn provides.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const EXPECT_SCRIPT = join(import.meta.dir, "readline-harness.exp");
const HAS_EXPECT = Bun.which("expect") !== null;
const TEST_TIMEOUT_MS = 60_000;

describe.skipIf(!HAS_EXPECT)("readline under a real PTY", () => {
  test(
    "input still flows after a withInputSuppressed raw-mode window",
    async () => {
      const proc = Bun.spawn(["expect", "-f", EXPECT_SCRIPT], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      try {
        const code = await proc.exited;
        const output = await new Response(proc.stdout).text();
        if (code !== 0) {
          throw new Error(
            `expect-driven harness failed (exit ${code}).\noutput:\n${output}`
          );
        }
        // Belt and braces: every stage marker actually appeared.
        for (const marker of [
          "GOT:hello",
          "CHOICE:k",
          "WINDOW-DONE",
          "GOT:world",
          "BLOCK:line a|line b",
          "BLOCK2:auto progress",
        ]) {
          expect(output).toContain(marker);
        }
      } finally {
        proc.kill();
      }
    },
    TEST_TIMEOUT_MS
  );
});
