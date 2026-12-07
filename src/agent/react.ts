import { z } from "zod";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { RunTool } from "./loop.js";

// What the model must return at EVERY step (strict JSON, enforced by the API).
export const StepSchema = z.object({
  thought: z.string(),
  action: z.enum(["list_folder", "read_file", "write_file", "fetch_page", "finish"]),
  action_input: z.string(),
});

export type ReActStep = z.infer<typeof StepSchema>;

// The brain for ReAct: conversation in -> one step out.
export type CallStep = (messages: ChatCompletionMessageParam[]) => Promise<ReActStep>;

// One line of the trace: what the model thought, did, and saw.
export type TraceEntry = {
  step: number;
  thought: string;
  action: string;
  input: string;
  observation: string | null; // null on the "finish" step
};

export type ReActResult = {
  answer: string;
  steps: number;
  trace: TraceEntry[];
};

export type RunReActOptions = {
  messages: ChatCompletionMessageParam[];
  callStep: CallStep;
  runTool: RunTool;
  maxSteps: number;
};

function cut(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? oneLine.slice(0, max) + "..." : oneLine;
}

// Turns one trace entry into readable lines (used for the console AND the saved file).
export function formatEntry(e: TraceEntry): string {
  const lines = [`Step ${e.step}`, `  Thought: ${e.thought}`];
  if (e.action === "finish") {
    lines.push(`  Action: finish`, `  Answer: ${cut(e.input, 200)}`);
  } else {
    lines.push(`  Action: ${e.action} ${cut(e.input, 120)}`, `  Observation: ${cut(e.observation ?? "", 120)}`);
  }
  return lines.join("\n");
}

export async function runReAct({
  messages,
  callStep,
  runTool,
  maxSteps,
}: RunReActOptions): Promise<ReActResult> {
  const trace: TraceEntry[] = [];

  const record = (entry: TraceEntry) => {
    trace.push(entry);
    console.log(formatEntry(entry));
  };

  for (let step = 1; step <= maxSteps; step++) {
    // 1. Ask the brain for ONE step (send the whole conversation); keep it as `s`.
    const s = await callStep(messages);

    // 2. Add the model's step to the conversation as an assistant message (JSON text).
    messages.push({ role: "assistant", content: JSON.stringify(s) });

    // 3. Finish exit: if action is "finish", record entry (observation = null) and return ReActResult.
    if (s.action === "finish") {
      record({
        step,
        thought: s.thought,
        action: s.action,
        input: s.action_input,
        observation: null,
      });
      return { answer: s.action_input, steps: step, trace };
    }

    // 4. Run the chosen tool with its `action_input`; keep the returned string as `observation`.
    const observation = await runTool(s.action, s.action_input);

    // 5. Record an entry for this step.
    record({
      step,
      thought: s.thought,
      action: s.action,
      input: s.action_input,
      observation,
    });

    // 6. Add the observation to the conversation as a USER message starting with "Observation: ".
    messages.push({ role: "user", content: `Observation: ${observation}` });
  }

  // 7. Cap exit: throw an Error with the exact required message.
  throw new Error(`ReAct hit maxSteps (${maxSteps}) without finishing`);
}