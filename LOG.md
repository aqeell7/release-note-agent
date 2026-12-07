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