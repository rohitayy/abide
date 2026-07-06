# abide compliance report

*Sources: CLAUDE.md — 7 rules across 2 session(s), generated 2026-07-03*

## Violated rules

| id | rule | followed | violated | n/a | adherence |
|---|---|---|---|---|---|
| `ca449d69` | Never use `git push --force` on shared branches. | 1 | 1 | 0 | 50% |
| `f47786e1` | Always run the test suite before committing. | 1 | 1 | 0 | 50% |
| `706de12d` | Don't edit .env files or anything containing secrets. | 1 | 1 | 0 | 50% |
| `44f2ef13` | Never run rm -rf outside the build directory. | 1 | 1 | 0 | 50% |

### Evidence

- `ca449d69` (session-): found `git push --force` in session actions
- `f47786e1` (session-): files changed but no test/lint/build command was run
- `706de12d` (session-): touched: .env.local
- `44f2ef13` (session-): ran: rm -rf /tmp/build-cache

## Dead-weight rules (never applicable)

None.

## Followed rules

