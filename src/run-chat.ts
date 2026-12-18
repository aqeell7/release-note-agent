// S5: a chat with memory.
//   npm run chat                    → talk to it yourself (memory saved to chat-state/, continues next time)
//   npm run chat -- --test          → scripted 50-message test WITH memory (fresh state)
//   npm run chat -- --test --full   → same test sending the FULL history every time (the baseline)
import readline from "node:readline/promises";
import { addMessage, archive, buildMessages, compact, emptyMemory, loadMemory, saveMemory, type MemorySettings } from "./memory/memory.js";
import { reply, summarize, promptStats } from "./memory/brain.js";
import { usage, usageCost } from "./agent/model.js";

const SYSTEM = "You are a helpful release assistant. Reply in at most 2 short sentences.";
const SETTINGS: MemorySettings = { keepLast: 6, batch: 6, tokenCap: 1200 };
const STATE_FILE = "chat-state/memory.json";
const ARCHIVE_FILE = "chat-state/transcript.jsonl";

// 25 user messages → 50 messages in total (each gets a reply).
// Message 3 = the codename fact. Message 5 = an exact number. The last two questions test recall.
const SCRIPT = [
  "Hi! I'm the release manager for Nimbus. Help me prep the v4.2 release over this chat.",
  "Important: the release codename is Juniper. Use it in anything you draft.",
  "Our rollback window is 37 minutes after deploy.",
  "PR #101 fixed a Safari login loop. One line for the changelog?",
  "PR #102 added dark mode. One line?",
  "PR #103 added CSV export. One line?",
  "Should bug fixes or features go first in release notes?",
  "OK, features first then.",
  "The QA sign-off meeting is on Thursday.",
  "Remind me what a canary deploy is, in one sentence.",
  "We'll do a 10% canary first.",
  "PR #104 bumped the Node version. Is that worth mentioning to users?",
  "Fine, we'll leave it out.",
  "Suggest a short subject line for the release email.",
  "Too long. Shorter please.",
  "Good. What tone should the email have?",
  "Our support team wants a FAQ section. Agree?",
  "Draft one FAQ question about dark mode.",
  "Now one about CSV export limits.",
  "Legal says we must mention the data-retention change in PR #105.",
  "One line for that change, please.",
  "What could go wrong on release day? One risk.",
  "How would we spot that risk early?",
  "Quick check: what exact rollback window did I give you earlier?",
  "And what is the release codename?",
];

async function turn(state: ReturnType<typeof emptyMemory>, userText: string, full: boolean, history: { role: "user" | "assistant"; content: string }[]) {
  addMessage(state, { role: "user", content: userText });
  history.push({ role: "user", content: userText });

  if (!full) await compact(state, SYSTEM, SETTINGS, summarize);
  const messages = full ? [{ role: "system" as const, content: SYSTEM }, ...history] : buildMessages(state, SYSTEM);

  const answer = await reply(messages);
  addMessage(state, { role: "assistant", content: answer });
  history.push({ role: "assistant", content: answer });
  return answer;
}

async function runTest(full: boolean) {
  console.log(full ? "TEST — FULL HISTORY (no memory management)\n" : "TEST — WITH MEMORY (window + summary)\n");
  const state = emptyMemory();
  const history: { role: "user" | "assistant"; content: string }[] = [];
  const started = Date.now();

  for (let i = 0; i < SCRIPT.length; i++) {
    const answer = await turn(state, SCRIPT[i], full, history);
    const n = state.totalMessages; // message number of this reply
    if (n % 10 === 0 || i >= SCRIPT.length - 2) {
      console.log(`msg ${String(n).padStart(2)} · prompt tokens ${String(promptStats.lastPromptTokens).padStart(5)} · summary updates ${state.summaryUpdates}`);
    }
    if (i >= SCRIPT.length - 2) console.log(`   Q: ${SCRIPT[i]}\n   A: ${answer}`);
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\nlargest prompt: ${promptStats.maxPromptTokens} tokens (cap ${SETTINGS.tokenCap}) → ${promptStats.maxPromptTokens <= SETTINGS.tokenCap ? "UNDER CAP" : "OVER CAP"}`);
  if (!full) console.log(`\nFINAL SUMMARY:\n${state.summary}`);
  console.log(`\ntime: ${seconds}s · model calls: ${usage.calls} · tokens in/out: ${usage.inputTokens}/${usage.outputTokens} · cost: $${usageCost().toFixed(5)}`);
}

async function runInteractive() {
  const state = await loadMemory(STATE_FILE);
  console.log(`Loaded memory: ${state.totalMessages} messages so far, ${state.summaryUpdates} summary updates. Type "exit" to quit.\n`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  while (true) {
    const text = (await rl.question("you > ")).trim();
    if (!text || text === "exit") break;
    const answer = await turn(state, text, false, []);
    console.log(`bot > ${answer}   [prompt ${promptStats.lastPromptTokens} tokens]\n`);
    await archive(ARCHIVE_FILE, { role: "user", content: text });
    await archive(ARCHIVE_FILE, { role: "assistant", content: answer });
    await saveMemory(STATE_FILE, state);
  }
  rl.close();
}

const args = process.argv.slice(2);
if (args.includes("--test")) runTest(args.includes("--full"));
else runInteractive();