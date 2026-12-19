// S6: save a run's progress to disk, so a killed run can continue where it stopped.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Progress } from "./plan-execute.js";

export type SavedRun = Progress & {
  task: string;                   // which task this progress belongs to
  status: "running" | "done";     // "done" runs are never resumed
  updatedAt: string;              // when we last saved (for humans)
};

// Write to a temp file, then rename over the real one.
// A rename is all-or-nothing, so a crash mid-save can never leave half a JSON file.
export async function saveRun(file: string, run: SavedRun): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(run, null, 2), "utf8");
  await fs.rename(tmp, file);
  await fs.writeFile(file.replace(/\.json$/, ".md"), progressMarkdown(run), "utf8");
}

export async function loadRun(file: string): Promise<SavedRun | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as SavedRun;
  } catch {
    return null; // no saved run (or unreadable) → start fresh
  }
}

// A human-readable copy of the same state: the agent's to-do list with ticks.
export function progressMarkdown(run: SavedRun): string {
  const doneLines = run.done.map((d) => `- [${d.ok ? "x" : "!"}] ${d.step}\n      → ${d.result.replace(/\s+/g, " ").slice(0, 200)}`);
  const todoLines = run.remaining.map((s) => `- [ ] ${s}`);
  return [
    `# Agent progress (${run.status})`,
    ``,
    `TASK: ${run.task}`,
    `Updated: ${run.updatedAt} · re-plans: ${run.replans}`,
    ``,
    `## Done`,
    ...(doneLines.length ? doneLines : ["(nothing yet)"]),
    ``,
    `## Still to do`,
    ...(todoLines.length ? todoLines : ["(nothing)"]),
  ].join("\n");
}