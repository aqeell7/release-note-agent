// Hand test for resume: fake brains, a fake "crash", then a second run that continues. No API.
import { promises as fs } from "node:fs";
import { runPlanExecute, type Executor, type Planner, type Replanner } from "../src/agent/plan-execute.js";
import { loadRun, saveRun } from "../src/agent/checkpoint.js";

const FILE = "scratch/tmp-run/run.json";
const TASK = "fake task";

let plannerCalls = 0;
const planner: Planner = async () => { plannerCalls++; return ["A", "B", "C", "D"]; };
const ran: string[] = [];
const executor: Executor = async (_t, step) => { ran.push(step); return { ok: true, result: `did ${step}` }; };
const replanner: Replanner = async () => [];

// Saves after each step; "crashes" (throws) once `crashAfter` steps are done.
function saver(crashAfter: number | null) {
  return async (p: Parameters<NonNullable<Parameters<typeof runPlanExecute>[0]["onProgress"]>>[0]) => {
    await saveRun(FILE, { ...p, task: TASK, status: "running", updatedAt: "now" });
    if (crashAfter !== null && p.done.length === crashAfter) throw new Error("CRASH");
  };
}

async function main() {
  await fs.rm("scratch/tmp-run", { recursive: true, force: true });

  console.log("=== run 1 (crashes after 2 steps)");
  try {
    await runPlanExecute({ task: TASK, planner, executor, replanner, maxSteps: 10, maxReplans: 1, onProgress: saver(2) });
  } catch (err) {
    console.log("stopped:", (err as Error).message);
  }
  const saved = await loadRun(FILE);
  console.log("saved:", JSON.stringify({ done: saved?.done.map((d) => d.step), remaining: saved?.remaining }));

  console.log("=== run 2 (resumes)");
  const r = await runPlanExecute({ task: TASK, planner, executor, replanner, maxSteps: 10, maxReplans: 1, start: saved!, onProgress: saver(null) });
  console.log("result:", JSON.stringify({ answer: r.answer, steps: r.done.length }));
  console.log("executor ran:", ran.join(","), "· planner calls:", plannerCalls);

  await fs.rm("scratch/tmp-run", { recursive: true, force: true });
}

main();