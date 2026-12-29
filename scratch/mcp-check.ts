// Quick check of the MCP server: start it, list its tools, call them once. No AI involved.
//   npm run mcp:check                 (uses aqeell7/doc-bot)
//   npm run mcp:check -- owner/name
import { connectMcp, mcpRunTool, mcpToolsForOpenAI } from "../src/mcp/client.js";

const repo = process.argv[2] ?? "aqeell7/doc-bot";
const client = await connectMcp();
const tools = await mcpToolsForOpenAI(client);
console.log("tools:", tools.map((t) => (t.type === "function" ? t.function.name : "?")).join(", "));

const run = mcpRunTool(client);
const list = await run("list_commits", JSON.stringify({ repo, limit: 3 }));
console.log(`\nlist_commits(${repo}, 3):\n${list}`);

const firstSha = list.split("\n")[0]?.split(" ")[0];
if (firstSha && !list.startsWith("ERROR")) console.log(`\nget_commit(${firstSha}):\n${await run("get_commit", JSON.stringify({ repo, sha: firstSha }))}`);

console.log(`\nbad repo name:\n${await run("list_commits", JSON.stringify({ repo: "https://evil.example/x", limit: 3 }))}`);
console.log(`\nlimit too big:\n${(await run("list_commits", JSON.stringify({ repo, limit: 500 }))).slice(0, 160)}`);
await client.close();
