// LangGraph release-note agent with a human approval pause.
//   npm run graph                       (aqeell7/doc-bot, last 10 commits)
//   npm run graph -- owner/name 20
// At the pause: type  y  to approve, or type what to change (the agent rewrites the draft, max 2 times).
import readline from "node:readline/promises";
import { Command } from "@langchain/langgraph";
import { connectMcp } from "./mcp/client.js";
import { buildReleaseGraph, MAX_REWRITES, realDeps, type Review } from "./graph/release-graph.js";

const repo = process.argv[2] ?? "aqeell7/doc-bot";
const count = Number(process.argv[3] ?? 10);

async function main() {
  const mcp = await connectMcp();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const graph = buildReleaseGraph(realDeps(mcp));
    const config = { configurable: { thread_id: `release-${repo}-${Date.now()}` }, recursionLimit: 20 };

    // Where is the graph paused? Ask the checkpointer for the saved state of this thread.
    const pendingReview = async () => {
      const snap = await graph.getState(config);
      const pauses = snap.tasks.flatMap((t) => t.interrupts ?? []);
      return pauses[0]?.value as { draft: string; rewritesSoFar: number } | undefined;
    };

    // First run: goes until the first pause.
    await graph.invoke({ repo, count }, config);

    // While the graph is paused at humanReview, show the draft and ask.
    for (let pause = await pendingReview(); pause; pause = await pendingReview()) {
      console.log(`\n================ DRAFT (rewrites so far: ${pause.rewritesSoFar}/${MAX_REWRITES}) ================\n`);
      console.log(pause.draft);
      const answer = (await rl.question("\nApprove? Type y to approve, or type what to change: ")).trim();
      const review: Review = /^(y|yes)$/i.test(answer) ? { approve: true } : { approve: false, feedback: answer };
      // Resume the SAME thread with the person's answer. The checkpointer knows where it stopped.
      await graph.invoke(new Command({ resume: review }), config);
    }

    const final = (await graph.getState(config)).values;
    if (final.savedTo) console.log(`\n✔ Approved and saved to ${final.savedTo}`);
    else console.log(`\n✘ Not approved after ${MAX_REWRITES} rewrites. Nothing was saved.`);
  } finally {
    rl.close();
    await mcp.close();
  }
}

main().catch((err) => {
  console.error("STOPPED:", (err as Error).message);
  process.exit(1);
});
