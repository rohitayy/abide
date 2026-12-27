// discover.js — find the instruction files Claude Code actually loads for a session.
//
// Mirrors the documented load order (code.claude.com/docs/en/memory):
//   managed CLAUDE.md → user (~/.claude/CLAUDE.md, ~/.claude/rules/**) →
//   project chain from the highest ancestor down to cwd (filesystem root skipped):
//   CLAUDE.md, .claude/CLAUDE.md, .claude/rules/**, CLAUDE.local.md.
// AGENTS.md follows the "Project instructions" setting (Claude Code ≥ 2.1.277):
//   claude-md-or-agents-md (default) — AGENTS.md only when no CLAUDE.md / .claude/CLAUDE.md /
//                                      CLAUDE.local.md exists in cwd or above it
//   claude-md-and-agents-md          — both
//   claude-md                        — CLAUDE.md only
//   managed-only                     — only the organization's managed CLAUDE.md
// @imports are followed (relative to the importing file, max four hops, code spans skipped).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const MODES = ["claude-md-or-agents-md", "claude-md-and-agents-md", "claude-md", "managed-only"];
export const MODE_ALIASES = { default: "claude-md-or-agents-md", fallback: "claude-md-or-agents-md", both: "claude-md-and-agents-md", "claude-only": "claude-md" };
const MAX_IMPORT_HOPS = 4;
const RULE_EXT = /\.(md|markdown|mdx|txt)$/i;

export function normalizeMode(mode) {
  if (!mode) return MODES[0];
  const m = MODE_ALIASES[mode] || mode;
  if (!MODES.includes(m)) throw new Error(`Unknown instructions mode "${mode}". Use one of: ${MODES.join(", ")} (or: both, claude-only).`);
  return m;
}

export function defaultManagedPath(platform = process.platform) {
  if (platform === "darwin") return "/Library/Application Support/ClaudeCode/CLAUDE.md";
  if (platform === "win32") return "C:\\Program Files\\ClaudeCode\\CLAUDE.md";
  return "/etc/claude-code/CLAUDE.md";
}

function userConfigDir(home) {
  return process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function listMarkdown(dir) {
  const out = [];
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const p = path.join(dir, e.name);
    let stat;
    try { stat = fs.statSync(p); } catch { continue; } // follows symlinks
    if (stat.isDirectory()) out.push(...listMarkdown(p));
    else if (stat.isFile() && /\.md$/i.test(e.name)) out.push(p);
  }
  return out;
}

/** Directories from the highest ancestor (excluding filesystem root) down to cwd. */
export function ancestorChain(cwd) {
  const chain = [];
  let dir = path.resolve(cwd);
  while (true) {
    const parent = path.dirname(dir);
    if (parent === dir) break; // dir is the filesystem root — Claude Code skips it
    chain.unshift(dir);
    dir = parent;
  }
  return chain;
}

/** Find @imports outside fenced blocks and inline code spans. */
export function findImports(markdown) {
  const out = [];
  let inFence = false;
  for (const raw of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const line = raw.replace(/`[^`]*`/g, " ");
    const re = /(^|[\s(])@((?:\\ |[^\s)"'`])+)/g;
    let m;
    while ((m = re.exec(line))) {
      const p = m[2].replace(/\\ /g, " ").replace(/[.,;:]+$/, "");
      if (p && !p.includes("@")) out.push(p); // skip emails / @mentions with a second @
    }
  }
  return out;
}

function resolveImport(spec, fromFile, home) {
  if (spec.startsWith("~/")) return path.join(home, spec.slice(2));
  if (path.isAbsolute(spec) || /^[A-Za-z]:\//.test(spec)) return spec;
  return path.resolve(path.dirname(fromFile), spec);
}

export function stripFrontmatter(markdown) {
  const m = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { body: markdown, frontmatter: "" };
  return { body: markdown.slice(m[0].length), frontmatter: m[1] };
}

/**
 * Resolve the instruction files for a session started in `cwd`.
 * Returns { mode, files: [{ path, kind, scoped?, via? }], skipped: [{ path, reason }] }.
 */
export function discoverInstructionFiles(cwd, opts = {}) {
  const mode = normalizeMode(opts.mode || process.env.ABIDE_INSTRUCTIONS);
  const home = opts.home ?? (process.env.HOME || process.env.USERPROFILE || os.homedir());
  const managed = opts.managedPath ?? defaultManagedPath();
  const chain = opts.chain ?? ancestorChain(cwd);

  const files = [];
  const skipped = [];
  const seen = new Set();
  const key = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

  const add = (p, kind, extra = {}, hops = 0) => {
    const k = key(p);
    if (seen.has(k)) return;
    if (!isFile(p)) return;
    seen.add(k);
    let text = "";
    try { text = fs.readFileSync(p, "utf8"); } catch { return; }
    const { frontmatter } = stripFrontmatter(text);
    const scoped = /^\s*paths\s*:/m.test(frontmatter);
    files.push({ path: p, kind, ...(scoped ? { scoped: true } : {}), ...extra });
    if (hops >= MAX_IMPORT_HOPS) return;
    for (const spec of findImports(stripFrontmatter(text).body)) {
      const target = resolveImport(spec, p, home);
      if (!RULE_EXT.test(target)) continue;      // README is fine, package.json is not a rule file
      if (!isFile(target)) continue;
      add(target, "import", { via: p }, hops + 1);
    }
  };

  // 1. managed policy
  add(managed, "managed");
  if (mode === "managed-only") return { mode, files, skipped };

  // 2. user scope
  const userDir = userConfigDir(home);
  add(path.join(userDir, "CLAUDE.md"), "user");
  for (const r of listMarkdown(path.join(userDir, "rules"))) add(r, "user-rule");

  // 3. project chain
  const claudeNames = ["CLAUDE.md", path.join(".claude", "CLAUDE.md"), "CLAUDE.local.md"];
  const agentNames = ["AGENTS.md", path.join(".claude", "AGENTS.md")];
  const hasClaudeMd = chain.some(d => claudeNames.some(n => isFile(path.join(d, n))));
  const loadAgents = mode === "claude-md-and-agents-md" || (mode === "claude-md-or-agents-md" && !hasClaudeMd);

  for (const dir of chain) {
    add(path.join(dir, "CLAUDE.md"), "project");
    add(path.join(dir, ".claude", "CLAUDE.md"), "project");
    for (const r of listMarkdown(path.join(dir, ".claude", "rules"))) add(r, "project-rule");
    for (const n of agentNames) {
      const p = path.join(dir, n);
      if (!isFile(p)) continue;
      if (loadAgents) add(p, "agents");
      else if (!seen.has(key(p))) skipped.push({
        path: p,
        reason: mode === "claude-md"
          ? "Project instructions mode is claude-md"
          : "a CLAUDE.md exists in this directory chain, so Claude Code ignores AGENTS.md by default",
      });
    }
    add(path.join(dir, "CLAUDE.local.md"), "local");
  }

  // An AGENTS.md that was later pulled in via @import is not actually skipped.
  const loaded = new Set(files.map(f => key(f.path)));
  return { mode, files, skipped: skipped.filter(s => !loaded.has(key(s.path))) };
}
