# abide

[![CI](https://github.com/rohitayy/abide/actions/workflows/ci.yml/badge.svg)](https://github.com/rohitayy/abide/actions/workflows/ci.yml)

**Did your coding agent actually follow your rules?**

You wrote a CLAUDE.md (or an AGENTS.md). You told it *never force-push*, *always run tests first*, *don't touch .env*. Then it forgot — and you found out the hard way, or never found out at all.

Linters check your rule **file**. `abide` checks your **agent**. It audits your real Claude Code session transcripts against the instruction files Claude Code **actually loaded** — CLAUDE.md, AGENTS.md, CLAUDE.local.md, `.claude/rules/`, and their `@imports` — and tells you three things nobody can tell you today:

1. **Which rules got violated** — with evidence quoted from the session
2. **Which rules are dead weight** — never applicable, burning context tokens every single session
3. **Which violated rules can stop being rules** — `abide enforce` converts them into deterministic PreToolUse hooks. *The model can forget a rule. It cannot forget a hook.*

```
$ abide audit --last 10

abide — rule compliance report
CLAUDE.md · 7 rules · 10 session(s) audited

✗ VIOLATED (3)
  ✗ [ca449d69] Never use `git push --force` on shared branches.
      violated 2×, followed 6× · adherence 75%
      ↳ found `git push --force` in session actions
      → enforceable: run `abide enforce ca449d69` to convert to a hook
  ✗ [f47786e1] Always run the test suite before committing.
      violated 4×, followed 5× · adherence 56%
      ↳ files changed but no test/lint/build command was run

✓ FOLLOWED (12)
  ✓ [62f16dfd] Use conventional commit messages (feat:, fix:, chore:).
  …

∅ DEAD WEIGHT (4) — never applicable in audited sessions
  ∅ [7f7ec447] Always update the CHANGELOG when shipping a user-facing change.
  These rules cost context tokens every session and did nothing. Consider pruning or scoping them.
```

## Why this exists

The single most repeated complaint about coding agents is some version of *"I spent hours writing rules and it still ignores them — and I can't tell which rules even work."* There's tooling to lint your context files, sync them across CLIs, and search your session history. What's missing is closing the loop: **rules → actual agent behavior → evidence → enforcement.**

Two adjacent tools worth knowing about, so you pick the right one: [agnix](https://github.com/agent-sh/agnix) lints your rule *file* statically (syntax, structure) — it doesn't look at what your agent actually did. [SpecLock](https://github.com/sgroy10/speclock) enforces rules live going forward, once you install its hooks. `abide` is retrospective and zero-setup by design: point it at transcripts you already have from today, and it tells you what already happened — no live hooks, no waiting period, no prior installation required.

## Install

```bash
npm install -g abide-cc     # installs the `abide` command
# or run without installing:
npx abide-cc audit
```

Zero runtime dependencies. Node ≥ 18. Windows, macOS, Linux. Everything runs locally.

## How it works

1. **Resolve** — finds the instruction files Claude Code loads for a session started in the current directory, using the same rules Claude Code does (see below).
2. **Extract** — parses them into atomic rules, each classified *mechanical* (deterministically checkable) or *semantic*.
3. **Digest** — reads your local Claude Code transcripts (`~/.claude/projects/…/*.jsonl`) into compact action logs: prompts, bash commands, file writes/edits.
4. **Judge** — mechanical rules are checked with deterministic logic, free and offline. Semantic rules are judged by `claude -p` **on your own subscription** — no API key, no third-party service, nothing leaves your machine beyond the Claude call you already make all day.
5. **Report** — adherence per rule across sessions, violations with evidence, dead rules.
6. **Enforce** — `abide enforce <rule-id>` writes a PreToolUse guard hook into `.claude/settings.json` that blocks the violating action class deterministically.

## Which files count (CLAUDE.md vs AGENTS.md)

Auditing against a file the agent never saw produces false violations, so `abide` mirrors Claude Code's [documented load order](https://code.claude.com/docs/en/memory):

- **Managed** policy CLAUDE.md, then **user** `~/.claude/CLAUDE.md` and `~/.claude/rules/**` (respects `CLAUDE_CONFIG_DIR`).
- **Project** files from the highest parent directory down to where you run `abide` (the filesystem root is skipped): `CLAUDE.md`, `.claude/CLAUDE.md`, `.claude/rules/**/*.md`, then `CLAUDE.local.md`.
- **`@imports`** are followed relative to the importing file, up to four hops; imports inside code spans are ignored. Rule-file frontmatter and HTML comments are stripped. Rules with a `paths:` frontmatter are marked *path-scoped*, because they only load for matching files.
- **AGENTS.md** follows Claude Code's *Project instructions* setting (`/config`, Claude Code ≥ 2.1.277). By default Claude Code reads AGENTS.md **only when no CLAUDE.md, .claude/CLAUDE.md, or CLAUDE.local.md exists in the directory or above it**. A thin CLAUDE.md that contains `@AGENTS.md` loads it either way.

If you changed that setting, tell `abide` with `--instructions` (or `ABIDE_INSTRUCTIONS`):

| Claude Code setting | `abide` flag |
|---|---|
| `claude-md-or-agents-md` (default) | *(none)* |
| `claude-md-and-agents-md` | `--instructions both` |
| `claude-md` | `--instructions claude-md` |
| `managed-only` | `--instructions managed-only` |

Run `abide files` to see exactly which files are in scope — and which AGENTS.md files were skipped and why.

## Commands

| Command | What it does |
|---|---|
| `abide files` | Show which instruction files Claude Code loads here, and which it skips |
| `abide rules` | Extract and list checkable rules from those files |
| `abide audit [--last N]` | Audit your N most recent sessions (default 5) |
| `abide audit --offline` | Mechanical checks only — no LLM calls at all |
| `abide audit --out report.md` | Also write a markdown report (drop it in your repo, share with your team) |
| `abide enforce <rule-id>` | Promote a violated mechanical rule into a hook |
| `--instructions <mode>` | Any command: match your Claude Code *Project instructions* setting |

## Troubleshooting

- **All semantic rules come back "unclear"** — the judge needs the `claude` CLI on your PATH, logged in. If you use the Claude desktop app only, install the standalone CLI (`npm install -g @anthropic-ai/claude-code`) and log in once. If the binary lives somewhere unusual, point at it: `ABIDE_CLAUDE_BIN=/path/to/claude abide audit`.
- **`--offline` always works** — mechanical rules (force-push, sensitive files, forbidden snippets, test-before-commit) are checked deterministically with no LLM at all.
- **A rule you wrote isn't audited** — run `abide files`. If it lives in an AGENTS.md next to a CLAUDE.md, Claude Code didn't load it either (by default). Import it with `@AGENTS.md`, or re-run with `--instructions both` if you changed the setting.
- **No transcripts found** — run `abide` from the project directory you use Claude Code in, or pass `--transcript-dir`.

## What it doesn't do (honesty section)

- Semantic verdicts come from an LLM judge. They ship with evidence quotes so *you* stay the arbiter — treat them as signals, not verdicts.
- File discovery follows Claude Code's documented rules; it can't see a session's runtime state (for example `claudeMdExcludes`, `--add-dir` memory loading, or subdirectory files loaded on demand mid-session).
- `abide` audits **Claude Code** transcripts. Codex CLI session support is the top roadmap item.
- `abide enforce` currently handles three rule classes: dangerous commands, sensitive files, forbidden snippets. Verification-step enforcement (block commits until tests ran) is next.

## Roadmap

- [ ] Codex CLI + OpenCode transcript support (same audit, any agent)
- [ ] `abide audit --ci` — fail a pipeline when agent-authored PRs violate repo rules
- [ ] Verification-step enforcement (Stop-hook: "you changed files, tests didn't run")
- [ ] Rule effectiveness trends over time ("this rule stopped working when you switched models")

## Philosophy

Every rule in your CLAUDE.md or AGENTS.md is a claim: *"writing this sentence changes the agent's behavior."* Nobody tests that claim. `abide` is the test. Keep the rules that earn their tokens, promote the broken ones into hooks, delete the rest.

MIT licensed. Issues and PRs welcome — especially transcript samples from other agent CLIs.
