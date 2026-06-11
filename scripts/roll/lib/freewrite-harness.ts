#!/usr/bin/env bun
// PTY test fixture for the free-write phase — the exact phase the original
// "it hung" report came from. Drives freewritePhase() with fixed sparks so
// freewrite.exp can exercise every termination path: blank-line auto-progress,
// "skip", "." sentinel, and "done". Importing roll.ts is side-effect free
// (main() is gated on import.meta.main).
import { freewritePhase } from "../roll";
import { closeInput } from "./readline";

const sparks = ["Spark one?", "Spark two?", "Spark three?", "Spark four?"];

const { answers } = await freewritePhase(sparks);
console.log(
  `ANSWERS:${JSON.stringify(answers.map((a) => a.answer.replaceAll("\n", "|")))}`
);

closeInput();
process.exit(0);
