// discover.test.js — instruction-file discovery mirrors Claude Code's load rules. No LLM calls.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import assert from "node:assert";
import { discoverInstructionFiles, findImports, ancestorChain, normalizeMode } from "../src/discover.js";
import { loadRules } from "../src/rules.js";

const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), "abide-disc-"));
const write = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const names = (r, base) => r.files.map(f => path.relative(base, f.path).split(path.sep).join("/"));

// isolated home + managed path so the test machine's own config never leaks in
const home = mk();
const noManaged = path.join(home, "no-managed", "CLAUDE.md");
const base = (extra = {}) => ({ home, managedPath: noManaged, ...extra });

// 1. AGENTS.md alone is loaded (fallback)
{
  const repo = mk();
  write(path.join(repo, "AGENTS.md"), "- Never use `git push --force`.\n");
  const r = discoverInstructionFiles(repo, base({ chain: [repo] }));
  assert.deepStrictEqual(names(r, repo), ["AGENTS.md"]);
  assert.strictEqual(r.files[0].kind, "agents");
  assert.strictEqual(r.skipped.length, 0);
}

// 2. CLAUDE.md present → AGENTS.md skipped by default, loaded with "both"
{
  const repo = mk();
  write(path.join(repo, "CLAUDE.md"), "- Always run tests before committing.\n");
  write(path.join(repo, "AGENTS.md"), "- Never edit .env files.\n");
  const r = discoverInstructionFiles(repo, base({ chain: [repo] }));
  assert.deepStrictEqual(names(r, repo), ["CLAUDE.md"]);
  assert.strictEqual(r.skipped.length, 1);
  assert.match(r.skipped[0].reason, /ignores AGENTS\.md by default/);

  const both = discoverInstructionFiles(repo, base({ chain: [repo], mode: "both" }));
  assert.deepStrictEqual(names(both, repo).sort(), ["AGENTS.md", "CLAUDE.md"]);
  assert.strictEqual(both.skipped.length, 0);

  const claudeOnly = discoverInstructionFiles(repo, base({ chain: [repo], mode: "claude-md" }));
  assert.deepStrictEqual(names(claudeOnly, repo), ["CLAUDE.md"]);

  // rules from the skipped AGENTS.md must not be audited
  const { rules } = loadRules(repo, base({ chain: [repo] }));
  assert.ok(!rules.some(x => /\.env/.test(x.text)), "skipped AGENTS.md rules must not be audited");
  const { rules: rulesBoth } = loadRules(repo, base({ chain: [repo], mode: "both" }));
  assert.ok(rulesBoth.some(x => /\.env/.test(x.text)));
}

// 3. CLAUDE.md in a parent directory also suppresses a child AGENTS.md; CLAUDE.local.md counts too
{
  const root = mk();
  const sub = path.join(root, "pkg");
  write(path.join(root, "CLAUDE.local.md"), "- Prefer pnpm over npm.\n");
  write(path.join(sub, "AGENTS.md"), "- Never run sudo.\n");
  const r = discoverInstructionFiles(sub, base({ chain: [root, sub] }));
  assert.deepStrictEqual(names(r, root), ["CLAUDE.local.md"]);
  assert.strictEqual(r.skipped.length, 1);
}

// 4. load order: ancestors first, CLAUDE.local.md last within a dir; .claude/rules and frontmatter
{
  const root = mk();
  const sub = path.join(root, "api");
  write(path.join(root, "CLAUDE.md"), "- Always use conventional commit messages.\n");
  write(path.join(sub, "CLAUDE.md"), "- Never use `console.log` in handlers.\n");
  write(path.join(sub, "CLAUDE.local.md"), "- Prefer the staging database.\n");
  write(path.join(sub, ".claude", "rules", "api.md"), "---\npaths:\n  - \"src/**/*.ts\"\n---\n- Always validate input.\n");
  const r = discoverInstructionFiles(sub, base({ chain: [root, sub] }));
  assert.deepStrictEqual(names(r, root), ["CLAUDE.md", "api/CLAUDE.md", "api/.claude/rules/api.md", "api/CLAUDE.local.md"]);
  assert.ok(r.files.find(f => f.kind === "project-rule").scoped, "paths frontmatter marks rule as path-scoped");
  const { rules } = loadRules(sub, base({ chain: [root, sub] }));
  assert.ok(!rules.some(x => /^paths|src\/\*\*/.test(x.text)), "frontmatter must not become a rule");
  assert.ok(rules.find(x => /validate input/.test(x.text)).scoped);
}

// 5. @imports: a thin CLAUDE.md importing AGENTS.md loads it (not skipped); code spans are ignored; max 4 hops
{
  const repo = mk();
  write(path.join(repo, "CLAUDE.md"), "See @AGENTS.md for shared rules. Mention `@ignored.md` literally.\n```\n@also-ignored.md\n```\n- Use @docs/git.md for git.\n");
  write(path.join(repo, "AGENTS.md"), "- Never use `git push --force`.\n");
  write(path.join(repo, "ignored.md"), "- Never do the ignored thing.\n");
  write(path.join(repo, "docs", "git.md"), "- Always rebase. @h2.md\n");
  write(path.join(repo, "docs", "h2.md"), "@h3.md\n");
  write(path.join(repo, "docs", "h3.md"), "@h4.md\n");
  write(path.join(repo, "docs", "h4.md"), "@h5.md\n");
  write(path.join(repo, "docs", "h5.md"), "- Never reached.\n");
  const r = discoverInstructionFiles(repo, base({ chain: [repo] }));
  const n = names(r, repo);
  assert.ok(n.includes("AGENTS.md") && r.files.find(f => f.path.endsWith("AGENTS.md")).kind === "import");
  assert.strictEqual(r.skipped.length, 0, "imported AGENTS.md is not skipped");
  assert.ok(!n.includes("ignored.md") && !n.includes("also-ignored.md"));
  assert.ok(n.includes("docs/h4.md") && !n.includes("docs/h5.md"), `import depth capped at 4 hops, got ${n}`);
}

// 6. user scope + managed-only
{
  const repo = mk();
  const h = mk();
  const managed = path.join(h, "managed", "CLAUDE.md");
  write(managed, "- Never commit secrets.\n");
  write(path.join(h, ".claude", "CLAUDE.md"), "- Prefer short answers.\n");
  write(path.join(h, ".claude", "rules", "style.md"), "- Always use 2-space indentation.\n");
  write(path.join(repo, "CLAUDE.md"), "- Always run tests.\n");
  const r = discoverInstructionFiles(repo, { home: h, managedPath: managed, chain: [repo] });
  assert.deepStrictEqual(r.files.map(f => f.kind), ["managed", "user", "user-rule", "project"]);
  const m = discoverInstructionFiles(repo, { home: h, managedPath: managed, chain: [repo], mode: "managed-only" });
  assert.deepStrictEqual(m.files.map(f => f.kind), ["managed"]);
}

// 7. helpers
assert.deepStrictEqual(findImports("a @x.md b `@y.md` mail me@site.com @Design\\ Docs/api.md"), ["x.md", "Design Docs/api.md"]);
assert.ok(!ancestorChain(os.tmpdir()).includes(path.parse(os.tmpdir()).root), "filesystem root is skipped");
assert.strictEqual(normalizeMode("both"), "claude-md-and-agents-md");
assert.throws(() => normalizeMode("nope"));

console.log("✓ all discovery tests passed");
