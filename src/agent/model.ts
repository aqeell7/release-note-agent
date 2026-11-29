import OpenAI from "openai";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { CallModel } from "./loop.js";

const client = new OpenAI(); // reads OPENAI_API_KEY from the environment

// gpt-5-nano prices, dollars per 1M tokens
const PRICE_IN = 0.05;
const PRICE_OUT = 0.4;

// Running bill for the whole agent run.
export const usage = { calls: 0, inputTokens: 0, outputTokens: 0, thinkingTokens: 0 };

export function usageCost(): number {
  return (usage.inputTokens * PRICE_IN + usage.outputTokens * PRICE_OUT) / 1_000_000;
}

// Builds the real "brain" that runAgent calls each turn.
export function makeCallModel(tools: ChatCompletionTool[]): CallModel {
  return async (messages) => {
    const res = await client.chat.completions.create({
      model: "gpt-5-nano",
      messages,
      tools,
      tool_choice: "auto",
      reasoning_effort: "low",
    });

    usage.calls++;
    usage.inputTokens += res.usage?.prompt_tokens ?? 0;
    usage.outputTokens += res.usage?.completion_tokens ?? 0;
    usage.thinkingTokens += res.usage?.completion_tokens_details?.reasoning_tokens ?? 0;

    return res.choices[0].message;
  };
}