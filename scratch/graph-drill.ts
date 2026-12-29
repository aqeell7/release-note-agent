// Hand test for the LangGraph flow: fake commits + fake writer + scripted reviewer. No API, no GitHub.
import { Command } from "@langchain/langgraph";
import { promises as fs } from "node:fs";
import { buildReleaseGraph, type GraphDeps, type Review } from "../src/graph/release-graph.js";

const OUT = "scratch/tmp-graph/release-notes.md";
let writes = 0;
const deps: GraphDeps = {
  getCommits: async () => "abc1234 2026-11-24 aqeel: Add semantic cache",
  writeNotes: async ({ feedback }) => `draft #${++writes}${feedback.length ? ` (after feedback: ${feedback.join(" | ")})` : ""}`,
  outFile: OUT,
};

async function run(label: string, answers: Review[]) {
  console.log(`=== ${label}`);
  writes = 0;
  const graph = buildReleaseGraph(deps);
  const config = { configurable: { thread_id: label } };
  await graph.invoke({ repo: "aqeell7/doc-bot", count: 1 }, config);
  for (const answer of answers) {
    const snap = await graph.getState(config);
    const pause = snap.tasks.flatMap((t) => t.interrupts ?? [])[0]?.value as { draft: string } | undefined;
    if (!pause) break;
    console.log(`paused with: ${pause.draft} → reviewer: ${answer.approve ? "approve" : `reject ("${answer.feedback}")`}`);
    await graph.invoke(new Command({ resume: answer }), config);
  }
  const v = (await graph.getState(config)).values;
  console.log(`result: saved=${v.savedTo || "no"} · rewrites=${v.rewrites} · writer calls=${writes}`);
}

await fs.rm("scratch/tmp-graph", { recursive: true, force: true });
await run("T1 approve first draft", [{ approve: true }]);
await run("T2 reject once, then approve", [{ approve: false, feedback: "group by feature" }, { approve: true }]);
await run("T3 reject every time (must stop, not loop)", [
  { approve: false, feedback: "a" }, { approve: false, feedback: "b" }, { approve: false, feedback: "c" }, { approve: false, feedback: "d" },
]);
console.log("file written:", (await fs.readFile(OUT, "utf8")).trim());
await fs.rm("scratch/tmp-graph", { recursive: true, force: true });
