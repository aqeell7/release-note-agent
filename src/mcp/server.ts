// src/mcp/server.ts — a small MCP server that gives ANY MCP client two read-only GitHub tools.
// Run by itself:  npm run mcp:server   (it then waits for a client on stdin/stdout)
// Our agent starts it for you (src/mcp/client.ts). Claude Desktop could start it the same way.
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { getCommit, listCommits } from "./github.js";

const server = new McpServer({ name: "github-commits", version: "1.0.0" });

// Turn any error into a normal tool result marked isError, so the AI can read it and adapt.
function fail(err: unknown) {
  return { content: [{ type: "text" as const, text: `ERROR: ${(err as Error).message}` }], isError: true };
}

server.registerTool(
  "list_commits",
  {
    description: "List the latest commits of a GitHub repository (newest first): short sha, date, author and subject line.",
    inputSchema: z.object({
      repo: z.string().describe("Repository in owner/name form, e.g. aqeell7/doc-bot"),
      limit: z.number().int().min(1).max(50).describe("How many commits, 1 to 50"),
      since: z.string().optional().describe("Only commits after this date, ISO format, e.g. 2026-12-01"),
    }),
    annotations: { readOnlyHint: true },
  },
  async ({ repo, limit, since }) => {
    try {
      const commits = await listCommits(repo, limit, since);
      if (commits.length === 0) return { content: [{ type: "text", text: "No commits in that range." }] };
      const text = commits.map((c) => `${c.sha} ${c.date} ${c.author}: ${c.message}`).join("\n");
      return { content: [{ type: "text", text }] };
    } catch (err) {
      return fail(err);
    }
  }
);

server.registerTool(
  "get_commit",
  {
    description: "Show one commit in detail: full message, lines added/removed, and the files it changed.",
    inputSchema: z.object({
      repo: z.string().describe("Repository in owner/name form"),
      sha: z.string().describe("Commit sha (7 to 40 characters) from list_commits"),
    }),
    annotations: { readOnlyHint: true },
  },
  async ({ repo, sha }) => {
    try {
      return { content: [{ type: "text", text: await getCommit(repo, sha) }] };
    } catch (err) {
      return fail(err);
    }
  }
);

// stdio = the client starts this file as a child process and talks to it through stdin/stdout.
// So NEVER console.log here: stdout carries the MCP messages. Logs go to stderr.
await server.connect(new StdioServerTransport());
console.error("github-commits MCP server ready (stdio)");
