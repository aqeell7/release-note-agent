import OpenAI from "openai";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { CallModel } from "./loop.js";
import { zodResponseFormat } from "openai/helpers/zod";
import { StepSchema, type CallStep } from "./react.js";

const client = new OpenAI(); // reads OPENAI_API_KEY from the environment

// gpt-6-luna prices, dollars per 1M tokens
const PRICE_IN = 0.1;
const PRICE_OUT = 0.5;

// Running bill for the whole agent run.
export const usage = { calls: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };

export function usageCost(): number {
  return (usage.inputTokens * PRICE_IN + usage.outputTokens * PRICE_OUT) / 1_000_000;
}

// Builds the real "brain" that runAgent calls each turn.
export function makeCallModel(tools: ChatCompletionTool[]): CallModel {
  return async (messages) => {
    const res = await client.chat.completions.create({
      model: "gpt-6-luna",
      messages,
      tools,
      tool_choice: "auto",
      reasoning_effort: "none",      
    });

    usage.calls++;
    usage.inputTokens += res.usage?.prompt_tokens ?? 0;
    usage.outputTokens += res.usage?.completion_tokens ?? 0;
    usage.thinkingTokens += res.usage?.completion_tokens_details?.reasoning_tokens ?? 0;

    return res.choices[0].message;
  };
}

// ── S2: the ReAct brain — returns ONE step {thought, action, action_input} per call ──
export function makeCallStep(): CallStep {
  return async (messages) => {
    const res = await client.chat.completions.parse({
      model: "gpt-6-luna",
      messages,
      response_format: zodResponseFormat(StepSchema, "react_step"),
      reasoning_effort: "low",
    });

    usage.calls++;
    usage.inputTokens += res.usage?.prompt_tokens ?? 0;
    usage.outputTokens += res.usage?.completion_tokens ?? 0;
    usage.thinkingTokens += res.usage?.completion_tokens_details?.reasoning_tokens ?? 0;

    const step = res.choices[0].message.parsed;
    if (!step) {
      throw new Error(`Model returned no step (refusal: ${res.choices[0].message.refusal ?? "none"})`);
    }
    return step;
  };
}