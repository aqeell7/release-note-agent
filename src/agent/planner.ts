import OpenAI from "openai";
import { z } from "zod";
import { zodResponseFormat } from "openai/helpers/zod";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { runAgent } from "./loop.js";
import { makeCallModel, usage } from "./model.js";
import { runTool, toolDefinitions } from "./tool.js";
import type { Executor, Planner, Replanner, StepRecord } from "./plan-execute.js";

const client = new OpenAI();

// Planner and re-planner both return a plain list of steps.
const PlanSchema = z.object({ steps: z.array(z.string()) });

// The tool menu as text (same idea as describeTools in run-react.ts).
function toolMenu(): string {
  return toolDefinitions
    .map((t) => (t.type === "function" ? `- ${t.function.name}: ${t.function.description}` : ""))
    .join("\n");
}

// "1. step → result" lines, so later steps can see what earlier steps found.
function doneSoFar(done: StepRecord[]): string {
  if (done.length === 0) return "(none yet)";
  return done.map((d, i) => `${i + 1}. [${d.ok ? "DONE" : "FAILED"}] ${d.step}\n   Result: ${d.result}`).join("\n");
}

// One strict-JSON call that returns a list of steps.
async function askForSteps(system: string, user: string): Promise<string[]> {
  const res = await client.chat.completions.parse({
    model: "gpt-6-luna",
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: zodResponseFormat(PlanSchema, "plan"),
    reasoning_effort: "low",
  });
  usage.calls++;
  usage.inputTokens += res.usage?.prompt_tokens ?? 0;
  usage.outputTokens += res.usage?.completion_tokens ?? 0;
  usage.thinkingTokens += res.usage?.completion_tokens_details?.reasoning_tokens ?? 0;

  const parsed = res.choices[0].message.parsed;
  if (!parsed) throw new Error(`No plan returned (refusal: ${res.choices[0].message.refusal ?? "none"})`);
  return parsed.steps;
}

// ── 1. PLANNER: task in → to-do list out (no tools, nothing seen yet) ──
export function makePlanner(): Planner {
  return (task) =>
    askForSteps(
      [
        "You are the planner. Break the user's task into a short ordered plan of 3-6 steps.",
        "A worker will do each step with these tools, working inside a workspace folder:",
        toolMenu(),
        "You have NOT seen any files yet: never guess file names or contents, add a step to look first.",
        "Each step is one clear sentence. Group similar work (e.g. 'Read every file in inbox') instead of one step per file.",
        "The last step must produce what the task asks for. No extra 'report back' step.",
      ].join("\n"),
      `Task: ${task}`
    );
}

// ── 2. EXECUTOR: one step → a small S1 agent loop with fresh, short context ──
export function makeExecutor(): Executor {
  const callModel = makeCallModel(toolDefinitions);
  return async (task, step, done) => {
    const messages: ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: [
          "You are the executor. You carry out ONE step of a bigger plan inside a workspace folder, using tools.",
          "Do ONLY your step. Never do later steps.",
          "When finished, reply with ONE message that starts with 'DONE:' and then everything later steps will need:",
          "file names, key facts, and the content you read (keep facts, drop filler).",
          "If the step cannot be done, reply with ONE message that starts with 'FAILED:' and the reason.",
        ].join("\n"),
      },
      {
        role: "user",
        content: `Overall task: ${task}\n\nEarlier steps and their results:\n${doneSoFar(done)}\n\nYour step now: ${step}`,
      },
    ];

    try {
      const { answer } = await runAgent({ messages, callModel, runTool, maxTurns: 6 });
      const text = answer.trim();
      if (text.startsWith("FAILED:")) return { ok: false, result: text.slice(7).trim() };
      if (text.startsWith("DONE:")) return { ok: true, result: text.slice(5).trim() };
      return { ok: true, result: text }; // no prefix: treat as done, keep the whole text
    } catch (err) {
      return { ok: false, result: `executor gave up: ${(err as Error).message}` };
    }
  };
}

// ── 3. RE-PLANNER: a step failed → rewrite the REMAINING steps ──
export function makeReplanner(): Replanner {
  return (task, done, failed, remaining) =>
    askForSteps(
      [
        "You are the re-planner. A step of the plan just FAILED. Write the new list of REMAINING steps.",
        "The worker has these tools:",
        toolMenu(),
        "Keep remaining steps that still make sense, change or drop ones that cannot work, and add steps that work around the failure.",
        "A 404 or 'not found' error means that page does not exist. Do NOT guess other URLs or paths for it.",
        "Instead, drop that item, keep going with the rest of the task, and note in the final output that it was unavailable.",
        "Never repeat the exact step that failed.",
        "If the task cannot be fully done, plan to finish what is possible and to say clearly what is missing in the output.",
        "Return an empty list only if nothing useful is left to do.",
      ].join("\n"),
      [
        `Task: ${task}`,
        ``,
        `Steps so far:`,
        doneSoFar(done),
        ``,
        `The step that failed: ${failed.step}`,
        `Why it failed: ${failed.result}`,
        ``,
        `Remaining steps of the old plan:`,
        remaining.length ? remaining.map((s, i) => `${i + 1}. ${s}`).join("\n") : "(none)",
      ].join("\n")
    );
}