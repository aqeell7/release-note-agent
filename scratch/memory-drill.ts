// Hand test for the memory logic: fake summarizer, no API.
import { addMessage, buildMessages, compact, emptyMemory, estimateTokens, type Summarize } from "../src/memory/memory.js";

// Fake summarizer: just lists which messages it absorbed.
const fakeSummarize: Summarize = async (old, dropping) =>
  [old, ...dropping.map((m) => `${m.role[0]}:${m.content}`)].filter(Boolean).join(" | ");

const settings = { keepLast: 4, batch: 4, tokenCap: 10_000 };

async function main() {
  const s = emptyMemory();
  for (let i = 1; i <= 10; i++) {
    addMessage(s, { role: i % 2 ? "user" : "assistant", content: `m${i}` });
    const folded = await compact(s, "sys", settings, fakeSummarize);
    if (folded) console.log(`after m${i}: folded → summary = "${s.summary}"`);
  }
  console.log("recent:", s.recent.map((m) => m.content).join(","));
  console.log("total:", s.totalMessages, "· summary updates:", s.summaryUpdates);
  console.log("prompt roles:", buildMessages(s, "sys").map((m) => m.role).join(","));

  // Token cap: a huge message forces a fold even though the window isn't full.
  const t = emptyMemory();
  addMessage(t, { role: "user", content: "x".repeat(400) });
  addMessage(t, { role: "assistant", content: "ok" });
  const shortSummarize: Summarize = async (_old, dropping) => `(${dropping.length} old message folded)`;
  const folded = await compact(t, "sys", { keepLast: 1, batch: 10, tokenCap: 100 }, shortSummarize);
  console.log("cap fold:", folded, "· recent left:", t.recent.length, "· est. tokens now:", estimateTokens(buildMessages(t, "sys")));

  // Edge: empty memory never folds.
  console.log("empty fold:", await compact(emptyMemory(), "sys", settings, fakeSummarize));
}

main();