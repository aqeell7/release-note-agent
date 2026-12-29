// src/mcp/client.ts — connect to our MCP server, and turn its tools into tools our agent loop can use.
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { RunTool } from "../agent/loop.js";

// Start src/mcp/server.ts as a child process (node + tsx works the same on Linux and Windows)
// and connect to it. The server inherits our env, so it gets GITHUB_TOKEN; the AI never sees it.
export async function connectMcp(): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/mcp/server.ts"],
    env: { ...process.env } as Record<string, string>,
    stderr: "inherit",
  });
  const client = new Client({ name: "release-note-agent", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

// The MCP tool list (name, description, JSON Schema) becomes the OpenAI tool menu. No hand-written schemas.
export async function mcpToolsForOpenAI(client: Client): Promise<ChatCompletionTool[]> {
  const { tools } = await client.listTools();
  return tools.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description ?? "", parameters: t.inputSchema as Record<string, unknown> },
  }));
}

// A RunTool (same shape as S1's) that sends the call to the MCP server. Never throws.
export function mcpRunTool(client: Client): RunTool {
  return async (name, rawArgs) => {
    try {
      const result = await client.callTool({ name, arguments: JSON.parse(rawArgs) });
      const text = (result.content as Array<{ type: string; text?: string }>)
        .map((c) => (c.type === "text" ? c.text : `[${c.type}]`))
        .join("\n");
      return result.isError ? (text.startsWith("ERROR") ? text : `ERROR: ${text}`) : text;
    } catch (err) {
      return `ERROR: ${(err as Error).message}`;
    }
  };
}
