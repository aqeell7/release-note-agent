// S4: the same agent, rebuilt with the Vercel AI SDK. Run: npm run sdk
//                                              or: npm run sdk -- "your own task"
import { ToolLoopAgent, tool, isStepCount } from "ai";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";
import { runTool } from "./agent/tool.js";

const DEFAULT_TASK =
  "Summarize every file in the 'inbox' folder into notes.md. " +
  "Give each file a short heading and 2-3 bullet points. " +
  "If a file links to a spec page, fetch it and add one bullet with the key fact from the spec.";

// Same rules as S1's SYSTEM_PROMPT, so the comparison is fair.
const INSTRUCTIONS = [
  "You are a file assistant agent working inside a workspace folder.",
  "You can only see and change files by calling tools. Paths are relative to the workspace.",
  "Work step by step: look first, then read, then write. Never guess a file's content.",
  "If a tool returns an ERROR, read it and adjust instead of repeating the same call.",
  "When the task is fully done, reply with a one-line summary of what you did and call no tools.",
].join("\n");

// The 4 tools. `execute` reuses S1's runTool, so the path guard + Zod checks + ERROR strings stay the same.
const tools = {
  list_folder: tool({
    description: "List the files and folders inside a folder of the workspace. Folders end with '/'.",
    inputSchema: z.object({ path: z.string().describe("Folder path relative to the workspace, e.g. 'inbox' or '.'") }),
    execute: async (input) => runTool("list_folder", JSON.stringify(input)),
  }),
  read_file: tool({
    description: "Read a text file from the workspace.",
    inputSchema: z.object({ path: z.string().describe("File path relative to the workspace") }),
    execute: async (input) => runTool("read_file", JSON.stringify(input)),
  }),
  write_file: tool({
    description: "Create or overwrite a text file in the workspace.",
    inputSchema: z.object({
      path: z.string().describe("File path relative to the workspace, e.g. 'notes.md'"),
      content: z.string().describe("The full text to write"),
    }),
    execute: async (input) => runTool("write_file", JSON.stringify(input)),
  }),
  fetch_page: tool({
    description: "Fetch the text of a web page by URL.",
    inputSchema: z.object({ url: z.string().describe("Full URL starting with https://") }),
    execute: async (input) => runTool("fetch_page", JSON.stringify(input)),
  }),
};

// The whole S1 loop (call model → run tools → push results → repeat → stop) lives inside this object.
const agent = new ToolLoopAgent({
  model: openai("gpt-6-luna"),
  instructions: INSTRUCTIONS,
  tools,
  stopWhen: isStepCount(10), // = S1's maxTurns
  providerOptions: { openai: { reasoningEffort: "low" } },
});

const short = (v: unknown) => {
  const t = (typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").trim();
  return t.length > 70 ? t.slice(0, 70) + "..." : t;
};

async function main() {
  const task = process.argv.slice(2).join(" ") || DEFAULT_TASK;
  console.log(`TASK: ${task}\n`);
  const started = Date.now();

  const result = await agent.stream({ prompt: task });

  // Live events, as they happen.
  let step = 0;
  for await (const part of result.fullStream) {
    switch (part.type) {
      case "start-step":
        step++;
        console.log(`--- step ${step} ---`);
        break;
      case "tool-call":
        console.log(`  call   ${part.toolName}(${short(part.input)})`);
        break;
      case "tool-result":
        console.log(`  result ${part.toolName} → ${short(part.output)}`);
        break;
      case "text-delta":
        process.stdout.write(part.text);
        break;
      case "error":
        console.log(`  ERROR ${String(part.error)}`);
        break;
    }
  }

  const steps = await result.steps;
  const usage = await result.totalUsage;
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  const cost = (input * 0.05 + output * 0.4) / 1_000_000;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    `\n\nsteps: ${steps.length} · time: ${seconds}s · tokens in/out: ${input}/${output}` +
      ` (thinking ${usage.outputTokenDetails?.reasoningTokens ?? 0}) · cost: $${cost.toFixed(5)}`
  );
}

main();