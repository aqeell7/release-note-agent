// Conversation memory: keep the RECENT messages word for word, fold OLDER ones
// into a running summary, and save everything to disk.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

export type Msg = { role: "user" | "assistant"; content: string };

export type MemoryState = {
  summary: string;        // running summary of everything older than `recent`
  recent: Msg[];          // the last few messages, word for word
  totalMessages: number;  // how many messages the chat has had in total
  summaryUpdates: number; // how many times we folded old messages into the summary
};

// Turns old summary + messages being dropped into a NEW summary (an LLM call in real life).
export type Summarize = (oldSummary: string, dropping: Msg[]) => Promise<string>;

export type MemorySettings = {
  keepLast: number;  // window: always keep this many recent messages word for word
  batch: number;     // fold this many old messages at a time (so we don't summarize every turn)
  tokenCap: number;  // the prompt we send must stay under this many (estimated) tokens
};

export function emptyMemory(): MemoryState {
  return { summary: "", recent: [], totalMessages: 0, summaryUpdates: 0 };
}

export function addMessage(state: MemoryState, msg: Msg): void {
  state.recent.push(msg);
  state.totalMessages++;
}

// What we actually send to the model: rules + summary (if any) + recent messages.
export function buildMessages(state: MemoryState, system: string): ChatCompletionMessageParam[] {
  const out: ChatCompletionMessageParam[] = [{ role: "system", content: system }];
  if (state.summary) {
    out.push({ role: "system", content: `Summary of the earlier conversation (older messages were removed):\n${state.summary}` });
  }
  return [...out, ...state.recent];
}

// Rough token count without calling the API: ~4 characters per token for English.
export function estimateTokens(messages: ChatCompletionMessageParam[]): number {
  const chars = messages.reduce((n, m) => n + String(m.content ?? "").length + 8, 0);
  return Math.ceil(chars / 4);
}

// Fold old messages into the summary when the window is full OR the prompt is getting too big.
export async function compact(
  state: MemoryState,
  system: string,
  settings: MemorySettings,
  summarize: Summarize
): Promise<boolean> {
  const tooMany = state.recent.length >= settings.keepLast + settings.batch;
  const tooBig = estimateTokens(buildMessages(state, system)) > settings.tokenCap * 0.8;
  if (!tooMany && !tooBig) return false;

  const cut = Math.max(0, state.recent.length - settings.keepLast);
  if (cut === 0) return false; // nothing old enough to fold

  const dropping = state.recent.slice(0, cut);
  state.summary = await summarize(state.summary, dropping);
  state.recent = state.recent.slice(cut);
  state.summaryUpdates++;
  return true;
}

// Save / load the memory, so a chat can continue after the program stops.
export async function saveMemory(file: string, state: MemoryState): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(state, null, 2), "utf8");
}

export async function loadMemory(file: string): Promise<MemoryState> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as MemoryState;
  } catch {
    return emptyMemory(); // no file yet = new chat
  }
}

// Lossless archive: every message, appended forever (one JSON per line).
export async function archive(file: string, msg: Msg): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, JSON.stringify(msg) + "\n", "utf8");
}