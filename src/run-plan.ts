// Plan-and-Execute entry point. Run: npm run plan            (default task)
//                              or: npm run plan -- "your own task"
import { promises as fs } from "node:fs";
import { runPlanExecute } from "./agent/plan-execute.js";
import { makeExecutor, makePlanner, makeReplanner } from "./agent/planner.js";
import { usage, usageCost } from "./agent/model.js";

const DEFAULT_TASK =
  "Summarize every file in the 'inbox' folder into notes.md. " +
  "Give each file a short heading and 2-3 bullet points. " +
  "If a file links to a spec page, fetch it and add one bullet with the key fact from the spec.";

async function main() {
  const task = process.argv.slice(2).join(" ") || DEFAULT_TASK;
  console.log(`TASK: ${task}\n`);

  const started = Date.now();
  const lines: string[] = [];
  try {
    const r = await runPlanExecute({
      task,
      planner: makePlanner(),
      executor: makeExecutor(),
      replanner: makeReplanner(),
      maxSteps: 10,
      maxReplans: 2,
    });
    lines.push(`FIRST PLAN:`, ...r.plan.map((s, i) => `  ${i + 1}) ${s}`), ``, `WHAT RAN:`);
    r.done.forEach((d, i) => lines.push(`  ${i + 1}) ${d.ok ? "✔" : "✘"} ${d.step}`, `     → ${d.result}`));
    lines.push(``, `ANSWER: ${r.answer}`, `steps run: ${r.done.length} · re-plans: ${r.replans}`);
  } catch (err) {
    lines.push(`STOPPED: ${(err as Error).message}`);
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  lines.push(
    `time: ${seconds}s · model calls: ${usage.calls} · tokens in/out: ${usage.inputTokens}/${usage.outputTokens}` +
      ` (thinking ${usage.thinkingTokens}) · cost: $${usageCost().toFixed(5)}`
  );
  console.log(`\n${lines.join("\n")}`);

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const file = `traces/plan-${stamp}.md`;
  await fs.mkdir("traces", { recursive: true });
  await fs.writeFile(file, [`# Plan-and-Execute trace`, ``, `TASK: ${task}`, ``, ...lines].join("\n"), "utf8");
  console.log(`trace saved: ${file}`);
}

main();