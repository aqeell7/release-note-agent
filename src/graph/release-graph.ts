// src/graph/release-graph.ts — the release-note agent as a LangGraph graph.
//
//   START → fetchCommits → writeDraft → humanReview ──approved──→ save → END
//                              ▲               │
//                              └──rejected─────┘   (max 2 rewrites, then stop)
//
// fetchCommits uses our MCP server. humanReview PAUSES the graph (interrupt) until a person answers.
// The checkpointer saves the state after every step, under a thread_id.
import { Annotation, END, MemorySaver, START, StateGraph, interrupt } from "@langchain/langgraph";
import { promises as fs } from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import type { Client } from "@modelcontextprotocol/client";
import { mcpRunTool } from "../mcp/client.js";

// Created on first use, so the drill (which never calls the model) needs no API key.
let openai: OpenAI | null = null;
const MODEL = "gpt-6-luna";
export const MAX_REWRITES = 2;

// The shared state every node reads and updates. Each field: its type + its starting value.
export const ReleaseState = Annotation.Root({
  repo: Annotation<string>(),
  count: Annotation<number>(),
  commits: Annotation<string>({ reducer: (_old, next) => next, default: () => "" }),
  draft: Annotation<string>({ reducer: (_old, next) => next, default: () => "" }),
  feedback: Annotation<string[]>({ reducer: (old, next) => [...old, ...next], default: () => [] }), // adds up
  rewrites: Annotation<number>({ reducer: (_old, next) => next, default: () => 0 }),
  approved: Annotation<boolean>({ reducer: (_old, next) => next, default: () => false }),
  savedTo: Annotation<string>({ reducer: (_old, next) => next, default: () => "" }),
});
type State = typeof ReleaseState.State;

// What the person answers at the pause.
export type Review = { approve: boolean; feedback?: string };

// The two outside jobs the graph needs. Passed in, so a drill can use fakes (no API, no GitHub).
export type GraphDeps = {
  getCommits: (repo: string, count: number) => Promise<string>;
  writeNotes: (input: { repo: string; commits: string; feedback: string[]; lastDraft: string }) => Promise<string>;
  outFile?: string;
};

// The real parts: commits through our MCP server, notes from the model.
export function realDeps(mcp: Client): GraphDeps {
  const callMcp = mcpRunTool(mcp);
  return {
    getCommits: async (repo, count) => {
      const text = await callMcp("list_commits", JSON.stringify({ repo, limit: count }));
      if (text.startsWith("ERROR")) throw new Error(text); // nothing to write about: stop the run
      return text;
    },
    writeNotes,
  };
}

async function writeNotes({ repo, commits, feedback, lastDraft }: { repo: string; commits: string; feedback: string[]; lastDraft: string }) {
  const notes = feedback.length ? `\n\nThe reviewer rejected the last draft. Their feedback:\n- ${feedback.join("\n- ")}\n\nLast draft:\n${lastDraft}` : "";
  openai ??= new OpenAI();
  const res = await openai.chat.completions.create({
      model: MODEL,
      reasoning_effort: "low",
      messages: [
        {
          role: "system",
          content:
            "Write release notes in Markdown from these git commits. Group under: New features, Improvements, Fixes, Docs and chores (skip empty groups). " +
            "One short plain-language bullet per change with the short sha in brackets. Never invent changes. Output only the notes.",
        },
        { role: "user", content: `Repository: ${repo}\nCommits (newest first):\n${commits}${notes}` },
      ],
    });
  return res.choices[0]?.message?.content ?? "";
}

export function buildReleaseGraph(deps: GraphDeps) {
  const outFile = deps.outFile ?? "workspace/release-notes.md";

  // 1) Get the real commits (through MCP in the real run).
  async function fetchCommits(s: State) {
    return { commits: await deps.getCommits(s.repo, s.count) };
  }

  // 2) Write (or rewrite) the draft. On a rewrite, the person's feedback is included.
  async function writeDraft(s: State) {
    const draft = await deps.writeNotes({ repo: s.repo, commits: s.commits, feedback: s.feedback, lastDraft: s.draft });
    return { draft, rewrites: s.feedback.length ? s.rewrites + 1 : s.rewrites };
  }

  // 3) PAUSE and ask a person. interrupt() saves the state and stops the run here.
  //    When the run is resumed with an answer, this node starts again from its FIRST line,
  //    and interrupt() returns that answer instead of pausing.
  async function humanReview(s: State) {
    const review = interrupt({ draft: s.draft, rewritesSoFar: s.rewrites }) as Review;
    if (review.approve) return { approved: true };
    return { approved: false, feedback: [review.feedback?.trim() || "Please improve the draft."] };
  }

  // 4) Only after approval: write the file.
  async function save(s: State) {
    await fs.mkdir(path.dirname(outFile), { recursive: true });
    await fs.writeFile(outFile, s.draft + "\n", "utf8");
    return { savedTo: outFile };
  }

  // After the review: approved → save; rejected → rewrite, unless we already rewrote MAX_REWRITES times.
  function afterReview(s: State): "save" | "writeDraft" | typeof END {
    if (s.approved) return "save";
    return s.rewrites >= MAX_REWRITES ? END : "writeDraft";
  }

  return new StateGraph(ReleaseState)
    .addNode("fetchCommits", fetchCommits)
    .addNode("writeDraft", writeDraft)
    .addNode("humanReview", humanReview)
    .addNode("save", save)
    .addEdge(START, "fetchCommits")
    .addEdge("fetchCommits", "writeDraft")
    .addEdge("writeDraft", "humanReview")
    .addConditionalEdges("humanReview", afterReview, ["save", "writeDraft", END])
    .addEdge("save", END)
    .compile({ checkpointer: new MemorySaver() });
}
