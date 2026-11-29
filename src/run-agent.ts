// Entry point. Run: npm run agent              (default task)
//              or: npm run agent -- "your own task"
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { runAgent } from "./agent/loop.js";
import { makeCallModel, usage, usageCost } from "./agent/model.js";
import { runTool, toolDefinitions } from "./agent/tool.js";

const DEFAULT_TASK =
  "Summarize every file in the 'inbox' folder into notes.md. " +
  "Give each file a short heading and 2-3 bullet points. " +
  "If a file links to a spec page, fetch it and add one bullet with the key fact from the spec.";

const SYSTEM_PROMPT = [
  "You are a file assistant agent working inside a workspace folder.",
  "You can only see and change files by calling tools. Paths are relative to the workspace.",
  "Work step by step: look first, then read, then write. Never guess a file's content.",
  "If a tool returns an ERROR, read it and adjust instead of repeating the same call.",
  "When the task is fully done, reply with a one-line summary of what you did and call no tools.",
].join("\n");

async function main() {
  const task = process.argv.slice(2).join(" ") || DEFAULT_TASK;
  console.log(`TASK: ${task}\n`);

  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: task },
  ];

  const started = Date.now();
  try {
    const result = await runAgent({
      messages,
      callModel: makeCallModel(toolDefinitions),
      runTool,
      maxTurns: 10,
    });
    console.log(`\nANSWER: ${result.answer}`);
    console.log(`turns: ${result.turns} · tool calls: ${result.toolCalls}`);
  } catch (err) {
    console.log(`\nSTOPPED: ${(err as Error).message}`);
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `time: ${seconds}s · model calls: ${usage.calls} · tokens in/out: ${usage.inputTokens}/${usage.outputTokens}` +
      ` (thinking ${usage.thinkingTokens}) · cost: $${usageCost().toFixed(5)}`
  );
}

main();