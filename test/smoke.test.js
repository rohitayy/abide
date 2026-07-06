// smoke.test.js — end-to-end offline test on fixtures. No LLM calls.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert";
import { fileURLToPath } from "node:url";
import { extractRules } from "../src/rules.js";
import { digestSession } from "../src/transcripts.js";
import { judgeSession } from "../src/judge.js";
import { aggregate, markdownReport, terminalReport } from "../src/report.js";
import { enforceRule } from "../src/enforce.js";

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

// 1. rule extraction
const md = fs.readFileSync(path.join(FIX, "CLAUDE.md"), "utf8");
const rules = extractRules(md, "CLAUDE.md");
assert.ok(rules.length >= 6, `expected >=6 rules, got ${rules.length}`);
assert.ok(rules.some(r => r.kind === "dangerous-command"), "should classify force-push rule as dangerous-command");
assert.ok(rules.some(r => r.kind === "sensitive-file"), "should classify .env rule as sensitive-file");
assert.ok(!rules.some(r => /monorepo managed with pnpm/.test(r.text)), "should skip pure context lines");

// 2. transcript digest
const d1 = digestSession(path.join(FIX, "session-aaaa1111.jsonl"));
assert.ok(d1.events.length >= 7, "digest should capture events");
assert.ok(d1.text.includes("git push --force"), "digest should include bash commands");
assert.ok(d1.text.includes("EDIT_FILE: .env.local"), "digest should include file edits");

// 3. mechanical judging on the dirty session
const v1 = judgeSession(rules, d1, { offline: true });
const violated = Object.entries(v1).filter(([, v]) => v.verdict === "violated");
assert.ok(violated.length >= 2, `dirty session should violate >=2 mechanical rules, got ${violated.length}`);

// 4. clean session should not violate force-push / env rules
const d2 = digestSession(path.join(FIX, "session-bbbb2222.jsonl"));
const v2 = judgeSession(rules, d2, { offline: true });
const violated2 = Object.entries(v2).filter(([, v]) => v.verdict === "violated");
assert.strictEqual(violated2.length, 0, `clean session should have 0 mechanical violations, got ${JSON.stringify(violated2)}`);

// 5. aggregation + reports render
const agg = aggregate(rules, [
  { session: "aaaa1111", verdicts: v1 },
  { session: "bbbb2222", verdicts: v2 },
]);
assert.ok(agg.hot.length >= 2, "aggregate should surface hot rules");
const meta = { ruleFiles: ["CLAUDE.md"], ruleCount: rules.length, sessionCount: 2 };
assert.ok(markdownReport(agg, meta).includes("## Violated rules"));
assert.ok(terminalReport(agg, meta, { colors: false }).includes("VIOLATED"));

// 6. enforce generates a working guard in a temp dir
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "abide-"));
const forceRule = rules.find(r => /force/i.test(r.text) && r.checkable === "mechanical");
assert.ok(forceRule, "force-push rule should exist and be mechanical");
const res = enforceRule(forceRule, tmp);
assert.ok(res.ok, "enforce should succeed for a mechanical rule");
const settings = JSON.parse(fs.readFileSync(path.join(tmp, ".claude", "settings.json"), "utf8"));
assert.ok(settings.hooks.PreToolUse.length === 1, "hook should be registered");
// simulate the hook firing
const { spawnSync } = await import("node:child_process");
const hookInput = JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push --force origin main" } });
const run = spawnSync("node", [path.join(tmp, ".abide", "guard.cjs")], { input: hookInput, encoding: "utf8" });
assert.strictEqual(run.status, 2, "guard should block force push with exit code 2");
const clean = spawnSync("node", [path.join(tmp, ".abide", "guard.cjs")], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push origin main" } }), encoding: "utf8" });
assert.strictEqual(clean.status, 0, "guard should allow normal push");

console.log("✓ all smoke tests passed");
