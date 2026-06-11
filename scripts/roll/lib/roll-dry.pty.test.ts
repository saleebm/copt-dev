// E2E of roll.ts --dry-run on a real PTY: dice tumble + topic card + the
// re-roll loop + the keep→dry-run exit, with zero AI calls or file writes.
// Catches regressions where animation/card rendering corrupts the interactive
// prompt flow — exactly the class of failure piped-stdin tests can't see.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const EXPECT_SCRIPT = join(import.meta.dir, "roll-dry.exp");
const HAS_EXPECT = Bun.which("expect") !== null;
const TEST_TIMEOUT_MS = 60_000;

describe.skipIf(!HAS_EXPECT)("roll --dry-run under a real PTY", () => {
  test(
    "tumble → card → re-roll → keep → dry-run exit",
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
            `roll --dry-run e2e failed (exit ${code}).\noutput:\n${output}`
          );
        }
        expect(output).toContain("dry-run — stopping before AI + save");
        // The settled die face from the tumble's final frame.
        expect(output).toMatch(/║ [1-6] ║/);
      } finally {
        proc.kill();
      }
    },
    TEST_TIMEOUT_MS
  );
});
