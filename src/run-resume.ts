// S6: a plan-and-execute run that SAVES progress after every step and can be killed and continued.
//   npm run resume                        → start (or continue) the default task
//   npm run resume -- --crash-after 2     → simulate a crash right after step 2 is saved
//   npm run resume -- --fresh             → throw away saved progress and start over
//   npm run resume -- "your own task"     → any task (progress is only reused for the SAME task)
import { promises as fs } from "node:fs";
import { runPlanExecute, type Progress } from "./agent/plan-execute.js";
import { makeExecutor, makePlanner, makeReplanner } from "./agent/planner.js";
import { loadRun, saveRun } from "./agent/checkpoint.js";
import { usage, usageCost } from "./agent/model.js";

const RUN_FILE = "run-state/run.json"; // + run-state/run.md (the readable to-do list)

const DEFAULT_TASK =
  "Summarize every file in the 'inbox' folder into notes.md. " +
  "Give each file a short heading and 2-3 bullet points. " +
  "If a file links to a spec page, fetch it and add one bullet with the key fact from the spec.";

function readArgs() {
  const args = process.argv.slice(2);
  const i = args.indexOf("--crash-after");
  const crashAfter = i >= 0 ? Number(args[i + 1]) : null;
  const words = args.filter((a, j) => !a.startsWith("--") && !(i >= 0 && j === i + 1));
  return { crashAfter, fresh: args.includes("--fresh"), task: words.join(" ") || DEFAULT_TASK };
}

async function main() {
  const { crashAfter, fresh, task } = readArgs();
  if (fresh) await fs.rm("run-state", { recursive: true, force: true });

  // 1) Look for saved progress: same task AND still running → continue it.
  const saved = await loadRun(RUN_FILE);
  const canResume = saved !== null && saved.status === "running" && saved.task === task;
  if (saved && !canResume) console.log(`(ignoring saved run: ${saved.status === "done" ? "it already finished" : "it was for a different task"})`);
  console.log(`TASK: ${task}\nMODE: ${canResume ? "RESUME" : "NEW RUN"}${crashAfter !== null ? ` · will crash after step ${crashAfter}` : ""}\n`);

  const started = Date.now();

  // 2) Save after every step. If asked, "crash" right after saving step N.
  const onProgress = async (p: Progress) => {
    await saveRun(RUN_FILE, { ...p, task, status: "running", updatedAt: new Date().toISOString() });
    if (crashAfter !== null && p.done.length === crashAfter) {
      console.log(`\n💥 simulated crash after step ${crashAfter} (progress is saved in ${RUN_FILE})`);
      process.exit(1);
    }
  };

  const r = await runPlanExecute({
    task,
    planner: makePlanner(),
    executor: makeExecutor(),
    replanner: makeReplanner(),
    maxSteps: 10,
    maxReplans: 2,
    start: canResume ? saved! : undefined,
    onProgress,
  });

  // 3) Mark the run finished, so the next start is a fresh run.
  await saveRun(RUN_FILE, { plan: r.plan, remaining: [], done: r.done, replans: r.replans, task, status: "done", updatedAt: new Date().toISOString() });

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\nFINISHED · steps in total: ${r.done.length} · re-plans: ${r.replans}`);
  console.log(`this run: time ${seconds}s · model calls ${usage.calls} · tokens in/out ${usage.inputTokens}/${usage.outputTokens} · cost $${usageCost().toFixed(5)}`);
}

main();