// Black-box PTY e2e for the free-write phase — the phase behind the original
// "doesn't auto progress / hung" report. Verifies all four termination paths
// (blank line, "skip", "." sentinel, "done") advance correctly and the
// collected answers come out shaped right.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const EXPECT_SCRIPT = join(import.meta.dir, "freewrite.exp");
const HAS_EXPECT = Bun.which("expect") !== null;
const TEST_TIMEOUT_MS = 60_000;

describe.skipIf(!HAS_EXPECT)("freewrite phase under a real PTY", () => {
  test(
    "blank line, skip, dot sentinel, and done all advance; answers keep shape",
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
            `freewrite e2e failed (exit ${code}).\noutput:\n${output}`
          );
        }
        expect(output).toContain(
          'ANSWERS:["first answer","","line a|line b",""]'
        );
      } finally {
        proc.kill();
      }
    },
    TEST_TIMEOUT_MS
  );
});
