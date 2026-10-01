import { spawn } from "node:child_process";
import os from "node:os";
import { resolveClaudeCliPath } from "../agent/claudeCliPath.js";

export type CitationSource = {
  url: string;
  domain: string;
  title: string;
  /** Appears in the answer's own text/Sources list, i.e. Claude actually relied on it. */
  cited: boolean;
  /** 1-based position in the web search results it came back in. */
  rank: number;
};

export type CitationProbeResult = {
  answer: string;
  queries: string[];
  sources: CitationSource[];
};

const DISALLOWED = ["Bash", "PowerShell", "Read", "Write", "Edit", "WebFetch", "Task"];
// Appended to the prompt only to get a parseable source list; the user's own wording is left untouched
// and nothing about the client is ever included, so the run stays unbiased.
const SOURCES_SUFFIX = "\n\nUse web search to answer. End your answer with a 'Sources:' list of the pages you relied on, as markdown links.";

/** Lowercase host without www, plus path without trailing slash; query/hash dropped so tracking params don't split one page in two. */
export function normalizeUrl(raw: string): { key: string; domain: string } | null {
  try {
    const u = new URL(raw);
    const domain = u.hostname.toLowerCase().replace(/^www\./, "");
    return { key: `${domain}${u.pathname.replace(/\/+$/, "")}`, domain };
  } catch {
    return null;
  }
}

/** Pulls the `Links: [...]` JSON array out of a WebSearch tool result text. */
function parseSearchLinks(text: string): Array<{ title: string; url: string }> {
  const start = text.indexOf("Links: [");
  if (start < 0) return [];
  const jsonStart = start + "Links: ".length;
  // The array ends at the last "]" of the links block; try progressively shorter slices until it parses.
  for (let end = text.lastIndexOf("]"); end > jsonStart; end = text.lastIndexOf("]", end - 1)) {
    try {
      const arr = JSON.parse(text.slice(jsonStart, end + 1));
      return Array.isArray(arr) ? arr.filter((l) => l && typeof l.url === "string") : [];
    } catch {
      /* try a shorter slice */
    }
  }
  return [];
}

/**
 * One headless Claude run with web search only, parsed from the stream-json transcript into what was
 * searched, what came back, and which of those pages the final answer actually cites.
 */
export function runCitationProbe(userPrompt: string, timeoutMs = 240_000): Promise<CitationProbeResult> {
  const { command, useShell } = resolveClaudeCliPath();
  const args = [
    "-p", "--output-format", "stream-json", "--verbose", "--dangerously-skip-permissions",
    "--model", "claude-sonnet-5", "--effort", "low",
    "--allowedTools", "WebSearch", "--disallowedTools", ...DISALLOWED,
  ];

  return new Promise((resolve, reject) => {
    // Neutral cwd: the nearest CLAUDE.md would otherwise bias the run toward one client.
    const child = spawn(command, args, { shell: useShell, windowsHide: true, cwd: os.tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.stdin.on("error", () => {});
    child.stdin.end(userPrompt + SOURCES_SUFFIX);

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Claude timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`claude CLI failed to start: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const queries: string[] = [];
      const surfaced: Array<{ title: string; url: string }> = [];
      let answer = "";
      let failure = "";
      for (const line of stdout.trim().split("\n")) {
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.type === "result") {
          if (msg.is_error) failure = String(msg.result ?? "");
          else answer = String(msg.result ?? "");
        }
        const content = msg?.message?.content;
        if (!Array.isArray(content)) continue;
        for (const b of content) {
          if (b.type === "tool_use" && b.name === "WebSearch" && typeof b.input?.query === "string") queries.push(b.input.query);
          if (b.type === "tool_result") {
            const text = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((c: any) => c?.text ?? "").join("\n") : "";
            surfaced.push(...parseSearchLinks(text));
          }
        }
      }
      if (failure) return reject(new Error(failure));
      if (code !== 0 && !answer) return reject(new Error(`claude CLI exited with code ${code}${stderr ? `: ${stderr.trim().slice(0, 300)}` : ""}`));

      const answerKeys = new Set<string>();
      for (const m of answer.matchAll(/https?:\/\/[^\s)\]>"']+/g)) {
        const n = normalizeUrl(m[0].replace(/[.,;]+$/, ""));
        if (n) answerKeys.add(n.key);
      }
      const seen = new Set<string>();
      const sources: CitationSource[] = [];
      surfaced.forEach((l, i) => {
        const n = normalizeUrl(l.url);
        if (!n || seen.has(n.key)) return;
        seen.add(n.key);
        sources.push({ url: l.url, domain: n.domain, title: l.title ?? n.domain, cited: answerKeys.has(n.key), rank: i + 1 });
      });
      // A cited page the search results didn't list (the model can cite from memory of an earlier hit) still counts.
      for (const m of answer.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
        const n = normalizeUrl(m[2]);
        if (!n || seen.has(n.key)) continue;
        seen.add(n.key);
        sources.push({ url: m[2], domain: n.domain, title: m[1], cited: true, rank: sources.length + 1 });
      }
      resolve({ answer, queries, sources });
    });
  });
}
