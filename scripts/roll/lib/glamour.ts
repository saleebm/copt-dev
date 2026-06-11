// Optional `gum` integration for static glamour (banner + totals card).
// Detected once at startup; falls back to hand-drawn ASCII boxes when absent
// or when stdout is piped. Per the tui-glamorous skill's "Graceful Degradation"
// pre-flight item: detect at startup, hide what isn't available.
import { spawnSync } from "node:child_process";
import { env, stdout } from "node:process";
import type { RolledTopic } from "./types";

// One-shot cache — spawnSync is expensive; we only ask once per process.
let cachedHasGum: boolean | null = null;

export function hasGum(): boolean {
  // Escape hatch (tui-glamorous pre-flight): gum probes the terminal with
  // OSC/CSI queries that hang under harnesses nothing answers (expect, some
  // CI PTYs). ROLL_NO_GUM forces the plain-ASCII fallbacks.
  if (env.ROLL_NO_GUM) return false;
  if (cachedHasGum !== null) return cachedHasGum;
  const result = spawnSync("command", ["-v", "gum"], {
    shell: true,
    stdio: ["ignore", "ignore", "ignore"],
  });
  cachedHasGum = result.status === 0;
  return cachedHasGum;
}

// Returns true when gum rendered the body; false signals "fall back to ASCII".
// Skipped on non-TTY because gum emits ANSI that becomes noise when piped/captured.
function runGumStyle(args: string[], body: string): boolean {
  if (!stdout.isTTY) return false;
  // Pipe the body through stdin — passing it as an argv member fights shell quoting.
  const result = spawnSync("gum", ["style", ...args], {
    input: body,
    stdio: ["pipe", "inherit", "inherit"],
  });
  return result.status === 0;
}

export function bannerOrFallback(): void {
  const body = "🎲  roll\none die. one topic. write.";
  if (
    hasGum() &&
    runGumStyle(
      [
        "--border",
        "double",
        "--padding",
        "0 2",
        "--margin",
        "1 1",
        "--align",
        "center",
        "--foreground",
        "212",
      ],
      body
    )
  ) {
    return;
  }

  // Plain template literal (not String.raw) — Bun has a bug where String.raw
  // with characters above U+007F emits them as literal `\uXXXX` escape TEXT
  // instead of the actual glyph. Verified: `bun -e 'console.log(String.raw\`╭\`)'`
  // outputs `╭`, while `bun -e 'console.log(\`╭\`)'` outputs `╭`.
  console.log(`
   ╭──────────────────────────────────╮
   │   🎲  roll                       │
   │      one die. one topic. write.  │
   ╰──────────────────────────────────╯`);
}

// ANSI dim for de-emphasized chrome (counters, hints). Plain text when piped,
// when NO_COLOR is set, or on dumb terminals.
const ANSI_OK = stdout.isTTY && !env.NO_COLOR && env.TERM !== "dumb";

export function faint(text: string): string {
  return ANSI_OK ? `\x1b[2m${text}\x1b[22m` : text;
}

// gum sizes the border to the longest line and never wraps, so a 320-char
// preview would blow the card out past the terminal edge. Wrap by word first.
// Exported for tests; a single word longer than `width` is kept whole.
export function wrapLine(line: string, width: number): string[] {
  if (line.length <= width) return [line];
  const out: string[] = [];
  let current = "";
  for (const word of line.split(" ")) {
    if (current && current.length + 1 + word.length > width) {
      out.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) out.push(current);
  return out;
}

export function topicCard(t: RolledTopic): void {
  const CARD_WIDTH = 72;
  const lines = [`[${t.lane.toUpperCase()}]  ${t.title}`];
  if (t.sourceTitle !== t.title) {
    lines.push(`source:  "${t.sourceTitle}"`);
  }
  if (t.sourceBody) {
    const preview = t.sourceBody.slice(0, 320).replace(/\s+/g, " ").trim();
    lines.push(`preview: ${preview}${t.sourceBody.length > 320 ? "…" : ""}`);
  }
  if (t.relatedHlexicons.length > 0) {
    lines.push("", "related hlexicons:");
    for (const h of t.relatedHlexicons) {
      lines.push(`  · ${h.term} := ${h.definition.slice(0, 80)}`);
    }
  }
  const wrapped = lines.flatMap((l) => wrapLine(l, CARD_WIDTH));

  if (
    hasGum() &&
    runGumStyle(
      ["--border", "rounded", "--padding", "0 2", "--margin", "0 1"],
      wrapped.join("\n")
    )
  ) {
    return;
  }

  // Plain fallback — the original pre-gum layout.
  console.log(`\n  [${t.lane.toUpperCase().padEnd(8)}]  ${t.title}`);
  if (t.sourceTitle !== t.title) {
    console.log(`  source:  "${t.sourceTitle}"`);
  }
  if (t.sourceBody) {
    const preview = t.sourceBody.slice(0, 320).replace(/\s+/g, " ").trim();
    console.log(`  preview: ${preview}${t.sourceBody.length > 320 ? "…" : ""}`);
  }
  if (t.relatedHlexicons.length > 0) {
    console.log("  related hlexicons:");
    for (const h of t.relatedHlexicons) {
      console.log(`    · ${h.term} := ${h.definition.slice(0, 80)}`);
    }
  }
  console.log("");
}

export function totalsCard(
  rows: readonly { label: string; value: string }[]
): void {
  // Two-column alignment: pad each label out to widest label, each value out
  // to widest value, so "✨  sparks  4.2s" and "🎲  total  1m 24s" line up.
  const widestLabel = rows.reduce((n, r) => Math.max(n, r.label.length), 0);
  const widestValue = rows.reduce((n, r) => Math.max(n, r.value.length), 0);
  const lines = rows.map((r) => {
    const pad = widestLabel - r.label.length;
    const valPad = widestValue - r.value.length;
    return `${r.label}${" ".repeat(pad)}   ${" ".repeat(valPad)}${r.value}`;
  });
  const body = ["session totals", "", ...lines].join("\n");

  if (
    hasGum() &&
    runGumStyle(
      [
        "--border",
        "rounded",
        "--padding",
        "0 2",
        "--margin",
        "1 1",
        "--foreground",
        "212",
      ],
      body
    )
  ) {
    return;
  }

  const innerWidth = Math.max(
    "session totals".length,
    ...lines.map((l) => l.length)
  );
  const horiz = "─".repeat(innerWidth + 2);
  console.log("");
  console.log(` ╭${horiz}╮`);
  console.log(
    ` │ session totals${" ".repeat(innerWidth - "session totals".length)} │`
  );
  console.log(` │${" ".repeat(innerWidth + 2)}│`);
  for (const line of lines) {
    console.log(` │ ${line}${" ".repeat(innerWidth - line.length)} │`);
  }
  console.log(` ╰${horiz}╯`);
}
