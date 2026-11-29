import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { ChatCompletionTool } from "openai/resources/chat/completions";

// The agent may only touch files inside this folder.
export const WORKSPACE = path.resolve("workspace");

// 1) The MENU the model reads: name + description + argument shape (JSON Schema).
export const toolDefinitions: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "list_folder",
      description: "List the files and folders inside a folder of the workspace. Folders end with '/'.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Folder path relative to the workspace, e.g. 'inbox' or '.'" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a text file from the workspace.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "File path relative to the workspace, e.g. 'inbox/pr-101.md'" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a text file in the workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path relative to the workspace, e.g. 'notes.md'" },
          content: { type: "string", description: "The full text to write" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_page",
      description: "Fetch the text of a web page by URL.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "Full URL starting with https://" } },
        required: ["url"],
      },
    },
  },
];

// 2) The runtime GUARDS: check the model's args really have the right shape.
const pathArgs = z.object({ path: z.string().min(1) });
const writeArgs = z.object({ path: z.string().min(1), content: z.string() });
const urlArgs = z.object({ url: z.string().min(1) });

// 3) Keep every path inside WORKSPACE ("../../.ssh" is refused).
function safePath(relative: string): string {
  const full = path.resolve(WORKSPACE, relative);
  if (full !== WORKSPACE && !full.startsWith(WORKSPACE + path.sep)) {
    throw new Error(`Path "${relative}" is outside the workspace`);
  }
  return full;
}

// 4) The fake web: a few pages the agent can "fetch". A mock keeps runs free,
//    fast and repeatable. (Real fetch comes later in the roadmap.)
const MOCK_PAGES: Record<string, string> = {
  "https://docs.nimbus.example/specs/dark-mode":
    "Dark mode spec. Follows the operating system setting by default. Users can override it in Settings > Appearance. All charts get a dark palette.",
  "https://docs.nimbus.example/specs/csv-export":
    "CSV export spec. Exports the current table view, max 50,000 rows. Dates are written as YYYY-MM-DD. Available on Plus and Team plans only.",
};

// 5) The actual work for each tool.
async function listFolder(args: unknown): Promise<string> {
  const { path: rel } = pathArgs.parse(args);
  const entries = await fs.readdir(safePath(rel), { withFileTypes: true });
  if (entries.length === 0) return "(empty folder)";
  return entries
    .map((e) => (e.isDirectory() ? e.name + "/" : e.name))
    .sort()
    .join("\n");
}

async function readFile(args: unknown): Promise<string> {
  const { path: rel } = pathArgs.parse(args);
  const text = await fs.readFile(safePath(rel), "utf8");
  const LIMIT = 4000; // protects the context window from huge files
  return text.length > LIMIT ? text.slice(0, LIMIT) + "\n...(cut: file is longer)" : text;
}

async function writeFile(args: unknown): Promise<string> {
  const { path: rel, content } = writeArgs.parse(args);
  const full = safePath(rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, "utf8");
  return `Wrote ${content.length} characters to ${rel}`;
}

async function fetchPage(args: unknown): Promise<string> {
  const { url } = urlArgs.parse(args);
  const page = MOCK_PAGES[url];
  if (!page) throw new Error(`404: no page at ${url}`);
  return page;
}

const handlers: Record<string, (args: unknown) => Promise<string>> = {
  list_folder: listFolder,
  read_file: readFile,
  write_file: writeFile,
  fetch_page: fetchPage,
};

// 6) The one door the loop uses. NEVER throws: every problem becomes an
//    "ERROR: ..." string the model can read and react to.
export async function runTool(name: string, rawArgs: string): Promise<string> {
  const handler = handlers[name];
  if (!handler) return `ERROR: unknown tool "${name}"`;

  let args: unknown;
  try {
    args = JSON.parse(rawArgs);
  } catch {
    return `ERROR: arguments were not valid JSON: ${rawArgs}`;
  }

  try {
    return await handler(args);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return `ERROR: bad arguments: ${err.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`;
    }
    return `ERROR: ${(err as Error).message}`;
  }
}