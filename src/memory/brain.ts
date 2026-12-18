// The two LLM calls conversation memory needs: a reply, and a summary update.
import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { usage } from "../agent/model.js";
import type { Msg, Summarize } from "./memory.js";

const client = new OpenAI();
const MODEL = "gpt-6-luna";

// Biggest prompt we have sent so far (real tokens, from the API) — this is what the cap test checks.
export const promptStats = { lastPromptTokens: 0, maxPromptTokens: 0 };

function count(res: OpenAI.Chat.Completions.ChatCompletion, isReply: boolean) {
  usage.calls++;
  usage.inputTokens += res.usage?.prompt_tokens ?? 0;
  usage.outputTokens += res.usage?.completion_tokens ?? 0;
  usage.thinkingTokens += res.usage?.completion_tokens_details?.reasoning_tokens ?? 0;
  if (isReply) {
    promptStats.lastPromptTokens = res.usage?.prompt_tokens ?? 0;
    promptStats.maxPromptTokens = Math.max(promptStats.maxPromptTokens, promptStats.lastPromptTokens);
  }
}

// 1) The normal chat reply.
export async function reply(messages: ChatCompletionMessageParam[]): Promise<string> {
  const res = await client.chat.completions.create({ model: MODEL, messages, reasoning_effort: "none" });
  count(res, true);
  return res.choices[0].message.content ?? "";
}

// 2) Fold the messages being dropped into the running summary.
export const summarize: Summarize = async (oldSummary: string, dropping: Msg[]) => {
  const transcript = dropping.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n");
  const res = await client.chat.completions.create({
    model: MODEL,
    reasoning_effort: "low",
    messages: [
      {
        role: "system",
        content: [
          "You maintain the running summary of a long conversation.",
          "Merge the OLD SUMMARY and the NEW MESSAGES into one updated summary of at most 120 words.",
          "Keep every name, codename, number, date, decision and instruction EXACTLY as written.",
          "Drop greetings, small talk and anything already answered that won't matter later.",
          "Write plain bullet points. Output only the summary.",
        ].join("\n"),
      },
      { role: "user", content: `OLD SUMMARY:\n${oldSummary || "(empty)"}\n\nNEW MESSAGES:\n${transcript}` },
    ],
  });
  count(res, false);
  return (res.choices[0].message.content ?? oldSummary).trim();
};