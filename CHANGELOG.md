# Changelog

## 0.2.0 — 2026-12-27

Claude Code 2.1.277 added native AGENTS.md support as a *fallback*: AGENTS.md loads only when no CLAUDE.md is in scope, unless you change the *Project instructions* setting. abide 0.1 audited every CLAUDE.md and AGENTS.md it found, so it could report "violations" of rules the agent never saw.

- **Instruction-file discovery now mirrors Claude Code**: managed policy, `~/.claude/CLAUDE.md` and `~/.claude/rules/`, then CLAUDE.md / `.claude/CLAUDE.md` / `.claude/rules/**` / CLAUDE.local.md from the highest parent directory down to the working directory.
- **AGENTS.md fallback rule** respected by default; `--instructions both | claude-md | managed-only` (or `ABIDE_INSTRUCTIONS`) matches the other settings.
- **`@imports` followed** (relative paths, `~/`, escaped spaces, max four hops, code spans ignored). A thin CLAUDE.md with `@AGENTS.md` works as expected.
- **New `abide files` command** shows which files are in scope and which AGENTS.md files were skipped and why. `abide rules` and `abide audit` print the same note.
- Rule frontmatter and HTML comments are stripped before extraction; `paths:`-scoped rules are labelled *path-scoped* in reports.
- Reports record the instructions mode. Discovery test suite added.

## 0.1.0 — 2026-07

Initial release: rule extraction, transcript digest, mechanical + `claude -p` judging, reports, and `abide enforce`.
