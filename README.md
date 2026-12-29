# Release-Note Agent

An AI agent that reads a GitHub repo's real commits and writes grouped release notes. It's built one pattern at a time in TypeScript, from a hand-written tool loop up to **MCP** and **LangGraph**.

> ### Highlights
> - **MCP server + client:** GitHub access lives in a separate [Model Context Protocol](https://modelcontextprotocol.io) server (`list_commits`, `get_commit`). The agent finds the tools at startup and calls them over stdio. It never holds GitHub code itself, and any MCP-capable app could use the same server.
> - **LangGraph with a human in the loop:** fetch → draft → **you review** → save. The graph pauses for your approval, rewrites from your feedback, stops after 2 rejected drafts, and can continue a paused run from its checkpoint.
> - **Every agent pattern built by hand first:** tool loop, ReAct, plan-and-execute, memory, and kill-and-resume, then the same agent rebuilt with the Vercel AI SDK to see what a framework hides.

## MCP: GitHub as a tool server

```mermaid
flowchart LR
  A["Agent<br/>(run-mcp-agent / graph)"] -- "listTools, callTool<br/>(stdio)" --> S["MCP server<br/>github-commits"]
  S -- "REST, read-only" --> G[("GitHub API")]
  A -- "local tool" --> W["write_file<br/>workspace/"]
```

| Piece | File | What it does |
|---|---|---|
| Server | `src/mcp/server.ts` | registers `list_commits(repo, limit 1–50, since?)` and `get_commit(repo, sha)` with Zod input checks; failures come back as `isError` results, not crashes |
| GitHub calls | `src/mcp/github.ts` | REST calls with clear errors for 401 / 403 / 404 / network problems; checks the repo is `owner/name` |
| Client | `src/mcp/client.ts` | starts the server as a child process, turns its tool list into OpenAI tool definitions, and never throws (errors go back to the model as `ERROR: ...`) |
| Agent | `src/run-mcp-agent.ts` | the Week-4 tool loop using MCP tools + a local `write_file`; writes `workspace/release-notes.md` grouped into New features, Improvements, Fixes, Docs and chores |

Why MCP: the agent only knows tool names and descriptions. Swapping GitHub for GitLab means a new server, not a new agent.

## LangGraph: draft, review, rewrite

```mermaid
flowchart LR
  START((start)) --> F["fetchCommits<br/>(MCP list_commits)"]
  F --> D["writeDraft<br/>gpt-6-luna"]
  D --> R{"humanReview<br/>interrupt()"}
  R -- "approve" --> SV["save"] --> END((end))
  R -- "feedback, under 2 rewrites" --> D
  R -- "2 rewrites used" --> END
```

- **State** (`src/graph/release-graph.ts`): repo, commits, draft, feedback (each round is added, not replaced), rewrite count, approved, saved path.
- **Pause and resume:** `interrupt()` stops the graph and shows you the draft. Your answer goes back in with `new Command({ resume })`. A `MemorySaver` checkpointer keyed by `thread_id` stores the paused run.
- **Limits:** at most 2 rewrites, and `recursionLimit: 20` as a backstop against loops.
- **Testable:** the model and GitHub are passed in as dependencies, so `npm run drill:graph` runs every path offline with fakes.

Drill results (`npm run drill:graph`):

| Test | Result |
|---|---|
| Approve the first draft | saved, 0 rewrites |
| Reject once, then approve | saved, 1 rewrite, 2 writer calls |
| Reject every time | stops after 2 rewrites, nothing saved |

## Real run (Dec 30 2026, on this author's `doc-bot` repo)

| Command | Result |
|---|---|
| `npm run mcp:agent -- aqeell7/doc-bot` | read the last 10 commits through MCP and wrote notes grouped into New features / Docs and chores: 3 model calls, 29.6 s, $0.00039 |
| `npm run graph -- aqeell7/doc-bot` | first draft had 10 bullets; feedback "make it shorter" gave a 6-bullet rewrite (1 of 2 allowed); approved with `y` and saved |

## All the patterns

| Week 4 session | Pattern | Run | Main file |
|---|---|---|---|
| S1 | Tool-calling loop | `npm run agent` | `src/agent/loop.ts` |
| S2 | ReAct (written thought → one action) | `npm run react` | `src/agent/react.ts` |
| S3 | Plan-and-execute with re-planning | `npm run plan` | `src/agent/plan-execute.ts` |
| S4 | The same agent on the Vercel AI SDK | `npm run sdk` | `src/run-sdk.ts` |
| S5 | Chat with memory (summary + recent turns) | `npm run chat` | `src/memory/` |
| S6 | Kill and resume from a saved checkpoint | `npm run resume` | `src/agent/checkpoint.ts` |
| Sprint | MCP server + client | `npm run mcp:agent` | `src/mcp/` |
| Sprint | LangGraph with human review | `npm run graph` | `src/graph/release-graph.ts` |

Measured comparisons (from [LOG.md](LOG.md)):

| Same inbox task | Model calls | Time | Cost |
|---|---|---|---|
| S1 tool loop | 5 | 13.2 s | $0.00072 |
| S2 ReAct | 10 | 23.0 s | $0.00200 |
| S3 plan-and-execute | 13 | 37.4 s | $0.00316 |

ReAct allows one action per step, so it needs about twice the calls. Plan-and-execute pays for a planner plus separate executors. Each pattern buys something (a readable reasoning trail, recovery from failed steps) and costs calls for it.

## Quick start

**You need:** Node.js 20 or newer, an [OpenAI API key](https://platform.openai.com/api-keys), and a [GitHub token](https://github.com/settings/tokens) (a fine-grained token with read-only access to public repos is enough).

```bash
git clone https://github.com/aqeell7/release-note-agent.git
cd release-note-agent
npm install
cp .env.example .env        # Windows cmd: copy .env.example .env
```

Fill in `OPENAI_API_KEY` and `GITHUB_TOKEN` in `.env`. Never commit `.env`; it is in `.gitignore`.

```bash
npm run mcp:check                                   # server starts, lists tools, reads 3 commits
npm run mcp:agent -- aqeell7/doc-bot                # agent writes workspace/release-notes.md
npm run graph -- aqeell7/doc-bot                    # draft → your review → save
npm run drill:graph                                 # offline tests, no keys needed
```

In `npm run graph`, type `y` to approve a draft, or type what to change ("shorter", "group the docs commits together") to get a rewrite.

## Tech stack

TypeScript · Node.js · OpenAI SDK (`gpt-6-luna`) · Model Context Protocol TypeScript SDK (`@modelcontextprotocol/server`, `@modelcontextprotocol/client`) · LangGraph.js · Vercel AI SDK · Zod

## Project structure

```
src/agent/      loop, ReAct, planner, plan-and-execute, checkpoint, model + cost meter
src/memory/     conversation memory (summary + recent turns)
src/mcp/        MCP server, GitHub REST helper, MCP client
src/graph/      LangGraph release-notes graph
src/run-*.ts    one entry point per pattern
scratch/        offline drills for each pattern (fake model, no keys)
LOG.md          before/after numbers and lessons from each session
```

## Known limitations

- Notes are only as good as the commit messages: "fix stuff" stays vague.
- The graph's checkpoint is in memory (`MemorySaver`), so a paused review is lost if the process exits. A database checkpointer would fix that.
- `list_commits` reads at most 50 commits per call; there's no paging through a long release yet.
- Tested on small personal repos.
- On some networks Node's built-in `fetch` can't connect to GitHub even though `curl` can. The MCP server then falls back to `curl` automatically (set `GITHUB_USE_CURL=1` in `.env` to skip the first attempt).
