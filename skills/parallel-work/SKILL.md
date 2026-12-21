---
name: parallel-work
description: Read before running two or more subagents at once on one project, or joining their work into one release.
---

# Several subagents at once, one release

Parallel saves time, not tokens: three at once use up the 5-hour limit about three times as fast. Two is the default, three the most.

## Before starting
1. List the pieces and the files each will change. Pieces that share a file go to one subagent, or run one after another. A shared file that every piece adds a line to (a settings list, a menu, the changelog, the version) belongs to the main chat: subagents report the line to add instead of editing it.
2. The copies start from the last commit, so work that isn't committed is missing from them. Commit this chat's own work first. If another chat has uncommitted work in the folder, don't commit: run the pieces one after another in the folder instead.
3. Note the commit: `git rev-parse HEAD`.

## Starting them
Start them in one message with `isolation: "worktree"`; `model: sonnet` for a clear, narrow piece, unset for a feature or a bug of unknown cause. Each brief says:
- what to build or fix, what done looks like, where to look first, and which files it owns; it changes no others;
- first check that `git rev-parse HEAD` in its copy gives the commit noted above, and stop and report if it doesn't;
- build to check that it compiles, but never launch the app (copies would fight over one running app), never raise the version, publish, commit or push;
- leave the work uncommitted, and report in under 200 words: what changed, the full path of its copy, lines to add to shared files, what wasn't checked.

## Joining the work
For each copy, one at a time, from the project folder in Bash:

```
git -C "<copy>" add -A
git -C "<copy>" diff --cached --binary HEAD > "<scratchpad>/<piece>.patch"
git apply --3way "<scratchpad>/<piece>.patch"
```

A conflict means two pieces met after all: resolve it by hand, keeping both. Once a piece is in and `git diff HEAD --stat` shows its files, remove its copy (`git worktree remove --force "<copy>"`). Remove every copy before staging anything, so none ends up in a commit.

## Finishing once
1. Add the shared lines (settings, menus, changelog).
2. One subagent reviews all the changes since the last release tag together, reporting only: bugs where the pieces meet first, then bugs in each piece.
3. Fix what it finds, then one clean build and one smoke launch.
4. One release, with every piece in its changelog entry. house-rules stops the release until the review is done; then add `# joint-review:ok` to the command.
