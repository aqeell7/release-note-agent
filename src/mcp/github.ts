// src/mcp/github.ts — read commits from the GitHub REST API (read-only).
// Used ONLY by the MCP server. The agent never talks to GitHub directly.

import { spawn } from "node:child_process";

const API = process.env.GITHUB_API_URL ?? "https://api.github.com"; // overridable for tests

export type CommitSummary = { sha: string; date: string; author: string; message: string };

type Reply = { status: number; body: string };

// Plan A: Node's own fetch.
async function viaFetch(url: string, headers: Record<string, string>): Promise<Reply> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
  return { status: res.status, body: await res.text() };
}

// Plan B: the curl program. On some networks Node can't connect to GitHub while curl can.
// The token goes to curl through stdin (-K -), so it never shows up in the process list.
function viaCurl(url: string, headers: Record<string, string>): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const curl = spawn("curl", ["-sS", "--max-time", "20", "-w", "\n%{http_code}", "-K", "-"]);
    let out = "";
    let errText = "";
    curl.stdout.on("data", (d) => (out += d));
    curl.stderr.on("data", (d) => (errText += d));
    curl.on("error", (e) => reject(new Error(`curl is not available: ${e.message}`)));
    curl.on("close", (code) => {
      if (code !== 0) return reject(new Error(`curl failed: ${errText.trim() || `exit ${code}`}`));
      const cut = out.lastIndexOf("\n");
      resolve({ status: Number(out.slice(cut + 1)), body: out.slice(0, cut) });
    });
    const config = [`url = "${url}"`, ...Object.entries(headers).map(([k, v]) => `header = "${k}: ${v}"`)];
    curl.stdin.end(config.join("\n") + "\n");
  });
}

// After one failed fetch, go straight to curl for the rest of the run.
// GITHUB_USE_CURL=1 in .env skips fetch from the start (saves the 8 s wait on networks where it always fails).
let useCurl = process.env.GITHUB_USE_CURL === "1";

async function gh(path: string): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "release-note-agent",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const url = `${API}${path}`;

  let res: Reply;
  if (useCurl) {
    res = await viaCurl(url, headers);
  } else {
    try {
      res = await viaFetch(url, headers);
    } catch (err) {
      // Node only says "fetch failed"; the real reason (DNS, timeout, TLS) is in err.cause.
      const cause = (err as { cause?: { code?: string } }).cause;
      console.error(`fetch could not reach ${API} (${cause?.code ?? (err as Error).name}); switching to curl`);
      useCurl = true;
      try {
        res = await viaCurl(url, headers);
      } catch (curlErr) {
        throw new Error(`could not reach ${API} with fetch or curl: ${(curlErr as Error).message}`);
      }
    }
  }

  if (res.status === 404) throw new Error("404: repo or commit not found (check the owner/name spelling)");
  if (res.status === 401) throw new Error("401: GitHub token is invalid or expired");
  if (res.status === 403) throw new Error("403: rate limit hit or the token can't read this repo");
  if (res.status < 200 || res.status >= 300) throw new Error(`GitHub API error ${res.status}`);
  return JSON.parse(res.body);
}

// "owner/name" only — stops the model from sending a full URL or a path trick.
export function checkRepo(repo: string): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`"${repo}" is not in owner/name form, e.g. aqeell7/doc-bot`);
  return repo;
}

export async function listCommits(repo: string, limit: number, since?: string): Promise<CommitSummary[]> {
  const q = new URLSearchParams({ per_page: String(limit) });
  if (since) q.set("since", since);
  const data = (await gh(`/repos/${checkRepo(repo)}/commits?${q}`)) as Array<{
    sha: string;
    commit: { message: string; author: { name: string; date: string } };
  }>;
  return data.map((c) => ({
    sha: c.sha.slice(0, 7),
    date: c.commit.author.date.slice(0, 10),
    author: c.commit.author.name,
    message: c.commit.message.split("\n")[0], // first line = the subject
  }));
}

export async function getCommit(repo: string, sha: string): Promise<string> {
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) throw new Error(`"${sha}" is not a commit sha`);
  const c = (await gh(`/repos/${checkRepo(repo)}/commits/${sha}`)) as {
    commit: { message: string };
    stats?: { additions: number; deletions: number };
    files?: Array<{ filename: string; additions: number; deletions: number }>;
  };
  const files = (c.files ?? []).slice(0, 30).map((f) => `  ${f.filename} (+${f.additions} -${f.deletions})`);
  return [
    `message: ${c.commit.message}`,
    `changes: +${c.stats?.additions ?? 0} -${c.stats?.deletions ?? 0} in ${c.files?.length ?? 0} files`,
    ...files,
  ].join("\n");
}
