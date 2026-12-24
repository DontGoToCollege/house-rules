# house-rules

A Claude Code plugin that keeps Claude's standing instructions short. Recipes that only some chats need live here as skills that load on demand, and rules a script can check are enforced by hooks, so neither has to sit in `CLAUDE.md` and cost tokens in every chat.

## What's in it

- **Skills** (Claude loads one only when the task needs it):
  - `new-project`: folder, GitHub repo, README and LICENSE for a new project, with a starter template (a Windows app that builds, checks itself and publishes from the first minute, or just the basics for anything else).
  - `release`: version numbers, archived builds and GitHub Releases.
  - `parallel-work`: a swarm: several subagents at once, each in its own copy of the project, joined, reviewed and shipped (pieces that move or delete your files in a release of their own).
  - `pc-testing`: how to test an app on a PC someone is still using, without touching their keyboard, mouse or windows.
- **Push check:** before any `git push`, it scans the changes being sent for things that shouldn't go public: private keys, API tokens, password values, email addresses (GitHub noreply addresses are fine), home-network IP addresses and personal folder paths. If it finds any, the push is stopped and Claude is told what and where. The one exception is the chat-sync repo below, and only while GitHub reports it as private.
- **Hands-off repos:** list repos Claude must leave alone in `~/.claude/CLAUDE.md`, as `owner/name` in backticks on a line that says "hands-off". Claude is then stopped from cloning, pushing to, releasing or editing them (on GitHub or in a local copy). Reading them is fine. It checks git, gh and file edits, not other shell commands.
- **Visibility block:** stops a command that would switch a repo between public and private until you have said yes.
- **Input block:** stops commands that would send real keystrokes or mouse clicks, or pull a window to the front (SendKeys, SendInput, SetForegroundWindow and the like), plus computer-use tools, unless the file `~/.claude/stepped-away` is less than 12 hours old (created once the person has agreed to step away).
- **Test-mode block:** stops a command, or a script it runs, that starts a test copy of one of the person's apps (a build output, an agent's copy, a temp or archived copy) without that app's test flag, so a test can't change their sign-in, `PATH` or settings. Agents can't start the person's own copy at all.
- **Testing limit:** when a subagent's test commands add up to more than about 10 minutes, it's told to stop testing and report. It never blocks.
- **Focus warning** (Windows): if a program from the person's `Music\Claude\Projects` folder takes the foreground window during or just after one of Claude's commands, Claude is told it probably took the person's focus and should use the app's test mode instead. It only warns, never blocks, and stays quiet while `~/.claude/stepped-away` is in effect.
- **Stuck check:** when a command in the background has written nothing for 3 minutes, a note on Claude's next command tells it to look whether it's stuck, and again after 9, 21 and 45 minutes. It isn't a message in the chat, unless Claude is idle and nothing carried the note for 15 minutes. A command that finished, or that keeps printing, is left alone.
- **Chat sync** (Windows): when a chat starts, after each reply and when it closes, `hooks/Sync-ClaudeChats.ps1` syncs Claude Code's chats for folders under `Music\Claude\Projects` with a private GitHub repo (`DontGoToCollege/claude-chats`), so `claude --resume` in a project folder lists that project's chats from every computer. It runs hidden in the background, does nothing offline, never syncs memory folders, never deletes a chat, and keeps only the current snapshot in the repo. Each project's handoff files (`.claude/handoffs/`, saved by the `handoff` plugin) travel the same way, so a chat on one computer can pick up work saved on another: the newer copy of a handoff wins, one resumed anywhere counts as resumed everywhere, and a project you don't have on a computer isn't created there. They stay out of the project's own repo: if a clone doesn't ignore that folder, the sync adds it to that clone's private exclude list before writing there. For anyone without access to that repo it quietly does nothing.
- **Project check:** a chat outside `Music\Claude\Projects\<Project>` (a one-off question, a personal thing) isn't synced or tracked. On its first message Claude is given the list of existing projects: if the chat is about one, Claude moves it into that folder; if it looks like new project work, Claude asks first whether to make it a project, and only on a yes creates the folder and repo and moves the chat there.
- **Release check** (Windows): before a project in `Music\Claude\Projects` is released, a script checks what a script can check: compiler warnings stop the build, source files and `CLAUDE.md` don't keep growing past their limits, notes don't mention files that were deleted, and there's a README and a LICENSE. It also warns, without stopping anything, about a C# class of over 2,000 lines spread across files and about notes in `docs/notes` over 12 KB. A project can add rules of its own in `.claude/checks.json`. If something's wrong the release is stopped, with each line saying what to fix. Old projects aren't held up by files that were already too long. To run it yourself: `skills/release/Check-Project.ps1 -Project <folder>`.
- **Two chats, one folder:** when two Claude chats work in the same project at once, whatever neither has committed yet goes out in the same release. House-rules keeps a private note (inside the project's hidden `.git` folder, never uploaded) of which chat changed which lines. Before a release, if another chat's work is coming along, Claude is told to mention both chats' work in the release notes. If the two chats changed the same lines or code that depends on each other, the release is stopped once until Claude has had both pieces of work reviewed together, fixed what turned up, rebuilt and tested, and noted in the release notes what you should try by hand.
- **Swarms** (Windows): when you ask for several things at once, Claude works out whether doing them side by side is worth it, from how long past work in that project took, how many pieces there are and what your PC has free. It warns when the work may reach your usage limit, but starts anyway and carries on after the reset. It also works out how many agents to use, letting small requests share one when that's the better trade of time for tokens. Before each agent starts, and before its builds and tests, the PC's free memory and disk are checked: what doesn't fit waits or is refused, so the PC may get slow but shouldn't run out. Pieces that move, replace or delete your files ship in a second release, after the quick ones, and are safety-tested once, after their review. Each joined piece has to build, pass the self-test and open its window. Each agent can change only its own copy, and can't push, publish, touch the version or close programs by name.
- **Several subagents, one release:** when several subagents have changed a project since its last release, the next release waits until each one's work is in (or deliberately left out) and a review of all of it together has actually run. Claude is also reminded which pieces of work are worth a subagent and which aren't.
- **Status line:** under the prompt, shows the current project, its last release and how many commits are unreleased, unpushed or uncommitted.

A false match can be let through by adding `# push-check:ok`, `# hands-off-check:ok`, `# visibility-check:ok`, `# input-check:ok`, or `# overlap-check:ok` to the command, after checking it by hand. `# joint-review:owner-skipped` skips the joint review and `# project-check:owner-skipped` the release check, only when you say so.

## Install

In Claude Code:

```
/plugin marketplace add DontGoToCollege/house-rules
/plugin install house-rules@house-rules
```

## License

MIT: free for anyone to use, change and share. See [LICENSE](LICENSE).
