// Stages uploaded image bytes outside the git workspace so the route can finish
// quickly and the worker can move them into posts/sight/<batch>/ at commit time.
// Lives at INGEST_STAGING_DIR (default /tmp/copt-ingest).
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

// The staging dir is a runtime absolute path outside the project, so the
// `turbopackIgnore` hints stop output tracing from bundling the whole repo.

const DEFAULT_DIR = "/tmp/copt-ingest";

export function getStagingDir(): string {
  return process.env.INGEST_STAGING_DIR?.trim() || DEFAULT_DIR;
}

export function ensureStagingDir(): string {
  const dir = getStagingDir();
  if (!existsSync(/*turbopackIgnore: true*/ dir)) {
    mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
  }
  return dir;
}

export async function stageBytes(
  submissionId: string,
  bytes: ArrayBuffer | Uint8Array,
  extension: string
): Promise<string> {
  const dir = ensureStagingDir();
  const filePath = join(
    /*turbopackIgnore: true*/ dir,
    `${submissionId}.${extension}`
  );
  const buffer = Buffer.isBuffer(bytes)
    ? bytes
    : Buffer.from(bytes as ArrayBuffer);
  await writeFile(/*turbopackIgnore: true*/ filePath, buffer);
  return filePath;
}

export function removeStagedFile(filePath: string | null | undefined): void {
  if (!filePath) {
    return;
  }
  try {
    if (existsSync(/*turbopackIgnore: true*/ filePath)) {
      rmSync(/*turbopackIgnore: true*/ filePath, { force: true });
    }
  } catch {
    // best-effort cleanup; staged files are not load-bearing once committed
  }
}
