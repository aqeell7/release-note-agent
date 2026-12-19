# Release-Note Agent — log

## Wk 4 · S2 — ReAct vs S1 (same task: summarize inbox into notes.md)

| | S1 native tool calls | S2 ReAct |
|---|---|---|
| Model calls | 5 | 10 |
| Time | 13.2 s | 23.0 s |
| Input tokens | 3,795 | 11,014 |
| Cost | $0.00072 | $0.00200 (2.8×) |
| Spec facts in notes | yes | yes |

- ReAct allows one action per step (schema), S1 batched 3 reads in one call → ReAct needs 2× the calls.
- Input tokens grew 2.9×: more calls, each re-sending a longer history (notes.md rewritten in full 3 times).
- ReAct changed the strategy: read → write per file, instead of read all → write once.
- Quality was the same this run. S1's missing facts in its first run were run-to-run variance.

### Where the written Thought changed the action
Task: "Summarize inbox/pr-103.md into csv-notes.md" (trace: traces/react-2026-12-07-09-11-11.md)
- Steps 3–5: write_file failed 3× with "arguments were not valid JSON" (CSV quotes inside JSON inside JSON).
  Steps 4–5 thoughts named the problem ("escaping issue") but repeated the same move.
- Step 6 thought: "escaping complexity → use single quotes instead" → new approach → write succeeded.
- Lesson: a Thought can diagnose without changing the plan; the fix came when it changed the approach.
- Side note: "csv-notes.md" made it write CSV format. The agent follows names literally.

## Wk 4 · S4 — Vercel AI SDK: what it hides, mapped to my hand-written code

| My code (S1) | AI SDK | Hidden from me now |
|---|---|---|
| JSON Schema in toolDefinitions + JSON.parse + Zod in runTool | tool({ inputSchema: z.object(...) }) | schema generation, arg parsing and validation |
| for-loop, callModel, exit on no tool_calls, throw at maxTurns | ToolLoopAgent + stopWhen: isStepCount(10) | the whole loop — and the cap now stops SILENTLY instead of throwing |
| push assistant reply, then one role:"tool" message per tool_call_id | (nothing) | all message bookkeeping; I can't print messages unless I ask for result.response |
| usage counter in model.ts | result.totalUsage | token totals across steps |
| openai.chat.completions.create | openai("gpt-6-luna") | the provider API (it even uses a different OpenAI endpoint by default) |

Run (same inbox task): steps __ · time __ s · tokens __/__ · cost $__  (S1: 5 · 13.2 s · 3,795/1,316 · $0.00072)
Takeaway: the SDK is faster to write and harder to debug — writing the loop by hand first is why I can read what it does.

## Wk 4 · S3 — Plan-and-Execute

- Inbox task (gpt-5-nano): 13 calls, 37.4 s, $0.00316, the most expensive of S1 / ReAct / plan-execute. Executors did extra work (fetched specs twice) and pasted whole files into their DONE: hand-offs.
- Broken-link task, first try: the re-planner kept guessing other billing URLs → gave up after 2 re-plans (the maxReplans cap worked).
- Fix (one change, in the re-planner prompt): "404 means the page doesn't exist — don't guess URLs; drop it and note it missing."
- Retry (gpt-6-luna): 404 → 1 re-plan → specs.md with the dark-mode fact + "billing unavailable". Recovered.
- Lesson: re-planning only helps with TASK failures. A SYSTEM error (a 400 from a bad API setting) can't be planned around: it should stop the run.

## Wk 4 · S6 — Kill and resume

Saved after the plan, after every step and after every re-plan → run-state/run.json (+ run.md checklist):
- task — so progress is only reused for the SAME task
- plan, remaining, done (with each step's result text), replans — the loop's 4 variables; enough to continue
- status running/done — a finished run is never "resumed"

Why: a crash only costs the step that was in progress; finished steps (and the planner call) are never paid for twice.
Not saved: each executor's inner conversation, the token bill. A crash mid-step re-runs that step (fine for read/write,
risky for actions like sending email → would need a "did I already do this?" check).

Run: crash after step 2 → resumed, finished in __ steps total; run 1 __ calls $__, run 2 __ calls $__.