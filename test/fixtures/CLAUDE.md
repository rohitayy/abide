# Project rules

## Git
- Never use `git push --force` on shared branches.
- Always run the test suite before committing.
- Use conventional commit messages (feat:, fix:, chore:).

## Safety
- Don't edit .env files or anything containing secrets.
- Never run rm -rf outside the build directory.

## Style
- Prefer TypeScript over JavaScript for new modules.
- Always update the CHANGELOG when shipping a user-facing change.

## Context
This repo is a monorepo managed with pnpm.
