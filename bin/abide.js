#!/usr/bin/env node
// abide — did your coding agent actually follow your rules?
import fs from "node:fs";
import path from "node:path";
import { loadRules } from "../src/rules.js";
import { listSessions, digestSession } from "../src/transcripts.js";
import { judgeSession } from "../src/judge.js";
import { aggregate, terminalReport, markdownReport } from "../src/report.js";
import { enforceRule } from "../src/enforce.js";

const argv = process.argv.slice(2);
const cmd = argv[0] || "help";
const flags = {};
const positional = [];
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) { flags[key] = next; i++; }
    else flags[key] = true;
  } else positional.push(a);
}
const cwd = process.cwd();

function loadOrDie() {
  const { files, rules } = loadRules(cwd);
  if (!rules.length) {
    console.error(files.length
      ? `Found ${files.join(", ")} but extracted 0 checkable rules. abide looks for imperative bullets ("Always…", "Never…", "Don't…").`
      : `No CLAUDE.md or AGENTS.md found in ${cwd} (or ~/.claude/). Nothing to audit against.`);
    process.exit(1);
  }
  return { files, rules };
}

if (cmd === "rules") {
  const { files, rules } = loadOrDie();
  console.log(`\n${rules.length} rules extracted from ${files.join(", ")}:\n`);
  for (const r of rules) {
    console.log(`  [${r.id}] (${r.checkable}${r.kind !== "general" ? ":" + r.kind : ""}) ${r.text.slice(0, 110)}`);
  }
  console.log("");
} else if (cmd === "audit") {
  const { files, rules } = loadOrDie();
  const last = parseInt(flags.last || "5", 10);
  const { dir, sessions } = listSessions(cwd, { last, dir: flags["transcript-dir"] || null });
  if (!sessions.length) {
    console.error(`No Claude Code transcripts found in ${dir}.\nRun abide from a project directory you've used Claude Code in, or pass --transcript-dir.`);
    process.exit(1);
  }
  const offline = !!flags.offline;
  console.error(`Auditing ${sessions.length} session(s) against ${rules.length} rules${offline ? " (offline: mechanical checks only)" : " (semantic judging via claude -p)"}…`);
  const sessionResults = [];
  for (const s of sessions) {
    const digest = digestSession(s.path);
    process.stderr.write(`  · ${s.id.slice(0, 8)} (${digest.events.length} actions)\n`);
    const verdicts = judgeSession(rules, digest, { offline, model: flags.model });
    sessionResults.push({ session: s.id.slice(0, 8), verdicts });
  }
  const agg = aggregate(rules, sessionResults);
  const meta = { ruleFiles: files.map(f => path.basename(f)), ruleCount: rules.length, sessionCount: sessions.length };
  console.log(terminalReport(agg, meta, { colors: process.stdout.isTTY }));
  const outPath = flags.out || null;
  if (outPath) {
    fs.writeFileSync(outPath, markdownReport(agg, meta));
    console.log(`\nMarkdown report written to ${outPath}`);
  }
  // persist last audit for `enforce`
  fs.mkdirSync(path.join(cwd, ".abide"), { recursive: true });
  fs.writeFileSync(path.join(cwd, ".abide", "last-audit.json"), JSON.stringify({ rules, meta }, null, 2));
} else if (cmd === "enforce") {
  const id = positional[0];
  if (!id) { console.error("Usage: abide enforce <rule-id>   (get ids from `abide rules` or `abide audit`)"); process.exit(1); }
  const { rules } = loadOrDie();
  const rule = rules.find(r => r.id === id || r.id.startsWith(id));
  if (!rule) { console.error(`No rule with id ${id}.`); process.exit(1); }
  const res = enforceRule(rule, cwd);
  if (!res.ok) { console.error(res.reason); process.exit(1); }
  console.log(`✓ Rule [${rule.id}] is now a deterministic PreToolUse hook.`);
  console.log(`  guard:    ${path.relative(cwd, res.scriptPath)}`);
  console.log(`  config:   ${path.relative(cwd, res.guardsPath)}`);
  console.log(`  settings: ${path.relative(cwd, res.settingsPath)}`);
  console.log(`\nThe model can forget a rule. It cannot forget a hook.`);
} else {
  console.log(`
abide — did your coding agent actually follow your rules?

Usage:
  abide rules                       Extract & list checkable rules from CLAUDE.md / AGENTS.md
  abide audit [--last N]            Audit recent Claude Code sessions against your rules
        [--offline]                 Mechanical checks only (no LLM calls)
        [--model <model>]           Judge model for claude -p (default: sonnet)
        [--out report.md]           Also write a markdown report
        [--transcript-dir <dir>]    Override transcript location
  abide enforce <rule-id>           Convert a violated mechanical rule into a PreToolUse hook

How it works:
  1. Parses your rule files into atomic rules.
  2. Digests your local Claude Code transcripts (~/.claude/projects/…) into action logs.
  3. Judges each rule per session — deterministic checks where possible,
     'claude -p' on your own subscription for the rest. Nothing leaves your machine
     except the claude -p call you already trust.
  4. Reports: violated rules (with evidence), solid rules, and dead-weight rules
     that never applied — pure context-token waste.
  5. 'abide enforce' promotes broken rules into hooks the model cannot ignore.
`);
}
