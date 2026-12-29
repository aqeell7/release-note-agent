// MCP + the S1 agent loop: release notes from REAL GitHub commits.
//   npm run mcp:agent                          (aqeell7/doc-bot, last 10 commits)
//   npm run mcp:agent -- owner/name 20
// The GitHub tools come from our MCP server (src/mcp/server.ts); write_file is our own local tool.
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { runAgent } from "./agent/loop.js";
import { makeCallModel, usage, usageCost } from "./agent/model.js";
import { runTool as runLocalTool, toolDefinitions } from "./agent/tool.js";
import { connectMcp, mcpRunTool, mcpToolsForOpenAI } from "./mcp/client.js";

const repo = process.argv[2] ?? "aqeell7/doc-bot";
const count = Number(process.argv[3] ?? 10);

async function main() {
  const mcp = await connectMcp();
  try {
    // Tool menu = what the MCP server offers + our own write_file.
    const mcpTools = await mcpToolsForOpenAI(mcp);
    const mcpNames = new Set(mcpTools.map((t) => (t.type === "function" ? t.function.name : "")));
    const writeTool = toolDefinitions.filter((t) => t.type === "function" && t.function.name === "write_file");
    const callMcp = mcpRunTool(mcp);

    console.log(`MCP tools: ${[...mcpNames].join(", ")} · local tools: write_file\n`);

    const messages: ChatCompletionMessageParam[] = [
      {
        role: "system",
        content: [
          "You write release notes for a software project from its real git commits.",
          "Use list_commits to get the commits, and get_commit only when a subject line is unclear.",
          "Group the changes under headings: New features, Improvements, Fixes, Docs and chores. Skip empty groups.",
          "One short bullet per change, in plain words a user understands, with the short sha in brackets.",
          "Never invent a change that is not in the commits.",
          "Save the notes with write_file to release-notes.md, then reply with a one-line summary and call no tools.",
        ].join("\n"),
      },
      { role: "user", content: `Write release notes for the last ${count} commits of ${repo}.` },
    ];

    const started = Date.now();
    const result = await runAgent({
      messages,
      callModel: makeCallModel([...mcpTools, ...writeTool]),
      // Route each call: GitHub tools go to the MCP server, write_file runs locally.
      runTool: (name, args) => (mcpNames.has(name) ? callMcp(name, args) : runLocalTool(name, args)),
      maxTurns: 12,
    });

    console.log(`\nANSWER: ${result.answer}`);
    console.log(`turns: ${result.turns} · tool calls: ${result.toolCalls} · time ${((Date.now() - started) / 1000).toFixed(1)}s · cost $${usageCost().toFixed(5)} (${usage.calls} model calls)`);
    const saved = await import("node:fs").then((fs) => fs.existsSync("workspace/release-notes.md"));
    console.log(saved ? "notes saved in workspace/release-notes.md" : "no notes file was written");
  } finally {
    await mcp.close();
  }
}

main().catch((err) => {
  console.error("STOPPED:", (err as Error).message);
  process.exit(1);
});
