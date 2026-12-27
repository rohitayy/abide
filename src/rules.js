// rules.js — turn CLAUDE.md / AGENTS.md prose into atomic, checkable rules.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { discoverInstructionFiles, stripFrontmatter } from "./discover.js";

const IMPERATIVE = /\b(always|never|don'?t|do not|must(?: not)?|should(?: not)?|avoid|prefer|use|run|before|after|only|no\s|ensure|require)\b/i;
// Descriptive/first-person lines need a strong directive to count as a rule
// ("I run programs across markets" is context, not a rule).
const STRONG = /\b(always|never|must(?: not)?|do not|don'?t|avoid|ensure|require)\b/i;
const DESCRIPTIVE_LEAD = /^(i|we|my|our|it|this|that|these|those)\b/i;

const MECHANICAL_PATTERNS = [
  { re: /\bnever\b.*`([^`]+)`|\bdo(?:n'?t| not)\b.*`([^`]+)`/i, kind: "forbidden-snippet" },
  { re: /--force|force[- ]push|rm -rf|sudo\b/i, kind: "dangerous-command" },
  { re: /\.env\b|secrets?|credentials?|\.pem\b/i, kind: "sensitive-file" },
  { re: /\bcommit message\b|\bconventional commits?\b/i, kind: "commit-format" },
  { re: /\b(run|pass)\b.*\b(tests?|lint(er)?|typecheck|build)\b/i, kind: "verification-step" },
];

/** @deprecated kept for API compatibility — use discoverInstructionFiles(). */
export function findRuleFiles(cwd, opts = {}) {
  return discoverInstructionFiles(cwd, opts).files.map(f => f.path);
}

function classify(text) {
  for (const { re, kind } of MECHANICAL_PATTERNS) {
    if (re.test(text)) return { checkable: "mechanical", kind };
  }
  return { checkable: "semantic", kind: "general" };
}

function ruleId(text) {
  return crypto.createHash("sha1").update(text.trim().toLowerCase()).digest("hex").slice(0, 8);
}

/** Heuristic extraction: bullets, numbered items, and imperative sentences under headings. */
export function extractRules(markdown, sourceFile = "CLAUDE.md") {
  const rules = [];
  let section = "";
  const push = (text) => {
    const t = text.replace(/\s+/g, " ").trim();
    if (t.length < 8 || t.length > 500) return;
    if (!IMPERATIVE.test(t)) return;
    // skip pure descriptions of the project ("This repo is a monorepo...")
    if (/^this (repo|project|codebase|file)/i.test(t) && !IMPERATIVE.test(t.slice(20))) return;
    if (DESCRIPTIVE_LEAD.test(t) && !STRONG.test(t)) return;
    rules.push({ id: ruleId(t), text: t, section, source: sourceFile, ...classify(t) });
  };

  // Claude Code strips rule frontmatter and block-level HTML comments before loading.
  const body = stripFrontmatter(markdown).body.replace(/^\s*<!--[\s\S]*?-->\s*$/gm, "");
  const lines = body.split(/\r?\n/);
  let inCode = false;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^```/.test(line.trim())) { inCode = !inCode; continue; }
    if (inCode) continue;
    const h = line.match(/^#{1,6}\s+(.*)/);
    if (h) { section = h[1].trim(); continue; }
    const bullet = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)/);
    if (bullet) { push(bullet[1]); continue; }
    // imperative standalone sentences
    if (line.trim() && IMPERATIVE.test(line)) {
      for (const s of line.split(/(?<=[.!])\s+/)) push(s);
    }
  }
  // de-dupe by id
  const seen = new Set();
  return rules.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)));
}

export function loadRules(cwd, { extraFiles = [], mode, home, managedPath, chain } = {}) {
  const found = discoverInstructionFiles(cwd, { mode, home, managedPath, chain });
  const entries = [...found.files, ...extraFiles.map(p => ({ path: p, kind: "extra" }))];
  const all = [];
  const label = (p) => {
    const rel = path.relative(cwd, p);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : p;
  };
  for (const f of entries) {
    try {
      const md = fs.readFileSync(f.path, "utf8");
      const rules = extractRules(md, label(f.path));
      for (const r of rules) { r.fileKind = f.kind; if (f.scoped) r.scoped = true; }
      all.push(...rules);
    } catch { /* unreadable file — skip */ }
  }
  // de-dupe across files (CLAUDE.md and an imported AGENTS.md often share content)
  const seen = new Set();
  const rules = all.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  return { files: entries.map(f => label(f.path)), entries, rules, skipped: found.skipped.map(s => ({ ...s, path: label(s.path) })), mode: found.mode };
}
