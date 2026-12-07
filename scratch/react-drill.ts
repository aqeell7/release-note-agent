// Hand test for runReAct: a FAKE model that follows a script. No API.
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { runReAct, type CallStep, type ReActStep } from "../src/agent/react.js";
import type { RunTool } from "../src/agent/loop.js";

function scripted(steps: ReActStep[]): CallStep {
  let i = 0;
  return async () =>
    steps[i++] ?? { thought: "script ran out", action: "finish", action_input: "(script ran out)" };
}

// Fake tools: an unknown file gives an ERROR, like the real tool would.
const fakeRunTool: RunTool = async (name, rawArgs) =>
  rawArgs.includes("missing.md") ? `ERROR: ENOENT no such file` : `ok:${name}:${rawArgs}`;

function start(): ChatCompletionMessageParam[] {
  return [
    { role: "system", content: "fake system" },
    { role: "user", content: "fake task" },
  ];
}

async function main() {
  // T1 — error → thought reacts → new action → finish
  console.log("=== T1 error, then recover");
  const m1 = start();
  const r1 = await runReAct({
    messages: m1,
    callStep: scripted([
      { thought: "Read the file the user named.", action: "read_file", action_input: '{"path":"inbox/missing.md"}' },
      { thought: "Not found. List the folder to find the real name.", action: "list_folder", action_input: '{"path":"inbox"}' },
      { thought: "I have what I need.", action: "finish", action_input: "Done." },
    ]),
    runTool: fakeRunTool,
    maxSteps: 10,
  });
  console.log("result:", JSON.stringify({ answer: r1.answer, steps: r1.steps, traceLength: r1.trace.length }));
  console.log("roles:", m1.map((m) => m.role).join(","));
  console.log("message 4:", m1[3].content);

  // T2 — finish on step 1
  console.log("=== T2 finish immediately");
  const r2 = await runReAct({
    messages: start(),
    callStep: scripted([{ thought: "Nothing to do.", action: "finish", action_input: "Nothing to do." }]),
    runTool: fakeRunTool,
    maxSteps: 10,
  });
  console.log("result:", JSON.stringify({ answer: r2.answer, steps: r2.steps, lastObservation: r2.trace[0].observation }));

  // T3 — must-not-hang: never finishes, cap must throw
  console.log("=== T3 never finishes");
  const forever: CallStep = async () => ({ thought: "Again.", action: "list_folder", action_input: '{"path":"."}' });
  try {
    await runReAct({ messages: start(), callStep: forever, runTool: fakeRunTool, maxSteps: 2 });
    console.log("❌ returned normally — the cap did not fire");
  } catch (err) {
    console.log("caught:", (err as Error).message);
  }
}

main();