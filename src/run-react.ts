// ReAct entry point. Run: npm run react            (default task)
//                    or: npm run react -- "your own task"
import { promises as fs } from "node:fs";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { runReAct, formatEntry } from "./agent/react.js";
import { makeCallStep, usage, usageCost } from "./agent/model.js";
import { runTool, toolDefinitions } from "./agent/tool.js";

const DEFAULT_TASK =
  "Summarize every file in the 'inbox' folder into notes.md. " +
  "Give each file a short heading and 2-3 bullet points. " +
  "If a file links to a spec page, fetch it and add one bullet with the key fact from the spec.";

// Turns the S1 tool menu into plain text, because ReAct has no native tool list.
function describeTools(): string {
  return toolDefinitions
    .map((t) => {
      if (t.type !== "function") return "";
      const props = (t.function.parameters?.properties ?? {}) as Record<string, { type: string; description?: string }>;
      const args = Object.entries(props)
        .map(([name, p]) => `"${name}": ${p.type}${p.description ? ` (${p.description})` : ""}`)
        .join(", ");
      return `- ${t.function.name}: ${t.function.description} Input: {${args}}`;
    })
    .join("\n");
}

const SYSTEM_PROMPT = [
  "You are a file assistant agent working inside a workspace folder. Paths are relative to the workspace.",
  "You work in steps. At EVERY step you return three fields:",
  "- thought: what you learned from the last Observation, what is still missing, and what you will do next and why.",
  "- action: one tool name, or \"finish\" when the task is fully done.",
  "- action_input: the tool's input as a JSON object string, e.g. {\"path\":\"inbox\"}. For finish: your final answer as plain text.",
  "After each action you will get a message starting with 'Observation:'. Read it before your next thought.",
  "",
  "Tools:",
  describeTools(),
  "",
  "Work step by step: look first, then read, then write. Never guess a file's content.",
  "If an Observation is an ERROR, read it and adjust instead of repeating the same action.",
  "When the task is fully done, use action finish with a one-line summary of what you did.",
].join("\n");

async function main() {
  const task = process.argv.slice(2).join(" ") || DEFAULT_TASK;
  console.log(`TASK: ${task}\n`);

  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: task },
  ];

  const started = Date.now();
  let header = "";
  let trace: Parameters<typeof formatEntry>[0][] = [];
  try {
    const result = await runReAct({ messages, callStep: makeCallStep(), runTool, maxSteps: 12 });
    trace = result.trace;
    header = `ANSWER: ${result.answer}\nsteps: ${result.steps}`;
  } catch (err) {
    header = `STOPPED: ${(err as Error).message}`;
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const bill =
    `time: ${seconds}s · model calls: ${usage.calls} · tokens in/out: ${usage.inputTokens}/${usage.outputTokens}` +
    ` (thinking ${usage.thinkingTokens}) · cost: $${usageCost().toFixed(5)}`;
  console.log(`\n${header}\n${bill}`);

  // Save the full trace as a readable file: traces/react-<time>.md
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const file = `traces/react-${stamp}.md`;
  const body = [`# ReAct trace`, ``, `TASK: ${task}`, ``, ...trace.map(formatEntry), ``, header, bill].join("\n");
  await fs.mkdir("traces", { recursive: true });
  await fs.writeFile(file, body, "utf8");
  console.log(`trace saved: ${file}`);
}

main();