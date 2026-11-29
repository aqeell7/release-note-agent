// Hand test for runAgent: a FAKE model that follows a script.
import type {
  ChatCompletionMessage,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import { runAgent, type CallModel, type RunTool } from "../src/agent/loop.js";

// Helpers to build fake model replies.
function asksFor(...calls: [id: string, name: string, args: object][]): ChatCompletionMessage {
  return {
    role: "assistant",
    content: null,
    refusal: null,
    tool_calls: calls.map(([id, name, args]) => ({
      id,
      type: "function" as const,
      function: { name, arguments: JSON.stringify(args) },
    })),
  };
}
function says(text: string): ChatCompletionMessage {
  return { role: "assistant", content: text, refusal: null };
}

// Fake model: returns the scripted replies one by one.
function scriptedModel(script: ChatCompletionMessage[]): CallModel {
  let i = 0;
  return async () => script[i++] ?? says("(script ran out)");
}

// Fake tools: just echo what was asked.
const fakeRunTool: RunTool = async (name, rawArgs) => `ok:${name}:${rawArgs}`;

function startMessages(): ChatCompletionMessageParam[] {
  return [
    { role: "system", content: "fake system" },
    { role: "user", content: "fake task" },
  ];
}

async function main() {
  // T1 — a 4-turn task: list → read 2 files at once → write → final answer.
  console.log("T1 multi-step task");
  const m1 = startMessages();
  const r1 = await runAgent({
    messages: m1,
    callModel: scriptedModel([
      asksFor(["c1", "list_folder", { path: "inbox" }]),
      asksFor(["c2", "read_file", { path: "inbox/a.md" }], ["c3", "read_file", { path: "inbox/b.md" }]),
      asksFor(["c4", "write_file", { path: "notes.md", content: "..." }]),
      says("Done: notes.md written."),
    ]),
    runTool: fakeRunTool,
    maxTurns: 10,
  });
  console.log("  result:", JSON.stringify(r1));
  console.log("  roles:", m1.map((m) => m.role).join(","));

  // T2 — the model answers straight away (no tools).
  console.log("T2 answers immediately");
  const r2 = await runAgent({
    messages: startMessages(),
    callModel: scriptedModel([says("Nothing to do.")]),
    runTool: fakeRunTool,
    maxTurns: 10,
  });
  console.log("  result:", JSON.stringify(r2));

  // T3 — edge case: tool_calls is an EMPTY list. Must count as "done".
  console.log("T3 empty tool_calls list");
  const r3 = await runAgent({
    messages: startMessages(),
    callModel: scriptedModel([{ ...says("Empty list, still done."), tool_calls: [] }]),
    runTool: fakeRunTool,
    maxTurns: 10,
  });
  console.log("  result:", JSON.stringify(r3));

  // T4 — must-not-hang: the model asks for a tool forever. Cap must fire.
  console.log("T4 model never stops");
  const forever: CallModel = async () => asksFor(["cx", "list_folder", { path: "." }]);
  try {
    await runAgent({ messages: startMessages(), callModel: forever, runTool: fakeRunTool, maxTurns: 3 });
    console.log("  ❌ returned normally — the cap did not fire");
  } catch (err) {
    console.log("  caught:", (err as Error).message);
  }
}

main();