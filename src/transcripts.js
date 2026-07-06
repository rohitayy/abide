// transcripts.js — find and digest Claude Code session transcripts (~/.claude/projects/**.jsonl).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

/** Claude Code stores transcripts per project dir, with the cwd path encoded as a folder name. */
export function projectTranscriptDir(cwd) {
  const encoded = path.resolve(cwd).replace(/[\/\\.:]/g, "-");
  return path.join(os.homedir(), ".claude", "projects", encoded);
}

export function listSessions(cwd, { last = 5, dir = null } = {}) {
  const d = dir || projectTranscriptDir(cwd);
  if (!fs.existsSync(d)) return { dir: d, sessions: [] };
  const files = fs.readdirSync(d)
    .filter(f => f.endsWith(".jsonl"))
    .map(f => {
      const p = path.join(d, f);
      return { path: p, mtime: fs.statSync(p).mtimeMs, id: f.replace(/\.jsonl$/, "") };
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, last);
  return { dir: d, sessions: files };
}

function safeParse(line) { try { return JSON.parse(line); } catch { return null; } }

/**
 * Digest a session into the compact evidence log the judge sees.
 * We keep: user prompts (truncated), bash commands, file writes/edits, git commits, web fetches.
 */
export function digestSession(file, { maxChars = 24000 } = {}) {
  const events = [];
  const raw = fs.readFileSync(file, "utf8").split(/\r?\n/);
  for (const line of raw) {
    if (!line.trim()) continue;
    const j = safeParse(line);
    if (!j) continue;
    const msg = j.message || j;
    const role = msg.role || j.type;
    const content = Array.isArray(msg.content) ? msg.content : [];

    if (role === "user" && typeof msg.content === "string") {
      events.push({ t: "prompt", v: msg.content.slice(0, 400) });
      continue;
    }
    for (const c of content) {
      if (c.type === "text" && role === "user") {
        events.push({ t: "prompt", v: String(c.text || "").slice(0, 400) });
      }
      if (c.type === "tool_use") {
        const name = c.name || "";
        const input = c.input || {};
        if (/bash/i.test(name)) events.push({ t: "bash", v: String(input.command || "").slice(0, 500) });
        else if (/^(write|create_file)/i.test(name)) events.push({ t: "write", v: String(input.file_path || input.path || "") });
        else if (/^(edit|str_replace|multiedit)/i.test(name)) events.push({ t: "edit", v: String(input.file_path || input.path || "") });
        else if (/webfetch|websearch/i.test(name)) events.push({ t: "web", v: String(input.url || input.query || "").slice(0, 200) });
        else events.push({ t: "tool", v: name });
      }
    }
  }
  // Collapse and cap for token economy.
  const lines = [];
  for (const e of events) {
    if (e.t === "prompt") lines.push(`USER: ${e.v}`);
    else if (e.t === "bash") lines.push(`BASH: ${e.v}`);
    else if (e.t === "write") lines.push(`WRITE_FILE: ${e.v}`);
    else if (e.t === "edit") lines.push(`EDIT_FILE: ${e.v}`);
    else if (e.t === "web") lines.push(`WEB: ${e.v}`);
    else lines.push(`TOOL: ${e.v}`);
  }
  let text = lines.join("\n");
  if (text.length > maxChars) text = text.slice(0, maxChars / 2) + "\n...[truncated]...\n" + text.slice(-maxChars / 2);
  return { events, text, counts: countBy(events, "t") };
}

function countBy(arr, key) {
  return arr.reduce((m, x) => ((m[x[key]] = (m[x[key]] || 0) + 1), m), {});
}
