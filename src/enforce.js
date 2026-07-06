// enforce.js — promote a mechanically-checkable rule into a deterministic Claude Code hook.
// A rule the model "forgets" becomes a PreToolUse hook the model cannot forget.
import fs from "node:fs";
import path from "node:path";

function guardFor(rule) {
  // Returns { matcher, pattern, message } for PreToolUse Bash guarding, or null.
  switch (rule.kind) {
    case "dangerous-command": {
      const m = rule.text.match(/--force|force[- ]push|rm -rf|sudo\b/i);
      if (!m) return null;
      const needle = /force[- ]push/i.test(m[0]) ? "push\\s+(--force|-f)\\b" : m[0].replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
      return { matcher: "Bash", pattern: needle, message: `Blocked by abide rule ${rule.id}: ${rule.text.slice(0, 120)}` };
    }
    case "sensitive-file":
      return { matcher: "Write|Edit", pattern: "\\.env(\\.|$)|\\.pem$|secrets", field: "file_path", message: `Blocked by abide rule ${rule.id}: ${rule.text.slice(0, 120)}` };
    case "forbidden-snippet": {
      const m = rule.text.match(/`([^`]+)`/);
      if (!m) return null;
      return { matcher: "Bash", pattern: m[1].replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"), message: `Blocked by abide rule ${rule.id}: ${rule.text.slice(0, 120)}` };
    }
    default:
      return null;
  }
}

const GUARD_SCRIPT = `#!/usr/bin/env node
// abide guard — generated hook. Reads Claude Code hook JSON on stdin.
// Exit 2 = block the tool call and show stderr to the model.
const fs = require("node:fs");
const cfgPath = require("node:path").join(__dirname, "guards.json");
let guards = [];
try { guards = JSON.parse(fs.readFileSync(cfgPath, "utf8")); } catch {}
let input = "";
process.stdin.on("data", d => (input += d));
process.stdin.on("end", () => {
  let j = {};
  try { j = JSON.parse(input); } catch { process.exit(0); }
  const tool = j.tool_name || "";
  const ti = j.tool_input || {};
  const hay = String(ti.command || "") + " " + String(ti.file_path || ti.path || "");
  for (const g of guards) {
    if (!new RegExp(g.matcher).test(tool)) continue;
    if (new RegExp(g.pattern, "i").test(hay)) {
      console.error(g.message);
      process.exit(2);
    }
  }
  process.exit(0);
});
`;

export function enforceRule(rule, cwd) {
  const guard = guardFor(rule);
  if (!guard) return { ok: false, reason: `rule ${rule.id} is not mechanically enforceable (kind: ${rule.kind}). Only dangerous-command, sensitive-file, and forbidden-snippet rules can become hooks in v0.1.` };

  const abideDir = path.join(cwd, ".abide");
  fs.mkdirSync(abideDir, { recursive: true });
  const guardsPath = path.join(abideDir, "guards.json");
  const scriptPath = path.join(abideDir, "guard.cjs");
  let guards = [];
  try { guards = JSON.parse(fs.readFileSync(guardsPath, "utf8")); } catch { /* first guard */ }
  if (!guards.find(g => g.ruleId === rule.id)) {
    guards.push({ ruleId: rule.id, matcher: guard.matcher, pattern: guard.pattern, message: guard.message });
  }
  fs.writeFileSync(guardsPath, JSON.stringify(guards, null, 2));
  fs.writeFileSync(scriptPath, GUARD_SCRIPT);
  fs.chmodSync(scriptPath, 0o755);

  // Wire into .claude/settings.json (project-level), preserving existing hooks.
  const settingsDir = path.join(cwd, ".claude");
  fs.mkdirSync(settingsDir, { recursive: true });
  const settingsPath = path.join(settingsDir, "settings.json");
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")); } catch { /* new settings file */ }
  settings.hooks = settings.hooks || {};
  settings.hooks.PreToolUse = settings.hooks.PreToolUse || [];
  const cmd = `node "${path.relative(cwd, scriptPath)}"`;
  const already = JSON.stringify(settings.hooks.PreToolUse).includes("abide/guard") || JSON.stringify(settings.hooks.PreToolUse).includes(".abide");
  if (!already) {
    settings.hooks.PreToolUse.push({
      matcher: "Bash|Write|Edit",
      hooks: [{ type: "command", command: cmd }],
    });
  }
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  return { ok: true, guardsPath, scriptPath, settingsPath };
}
