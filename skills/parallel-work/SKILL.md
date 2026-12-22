---
name: parallel-work
description: Read before running two or more subagents at once on one project, when the owner says "swarm", or when a prompt brings three or more separate pieces of work.
---

# A swarm: several subagents at once, one release

Each lane is a subagent in its own copy of the project. The owner's rule: a slow PC is fine, a crash from too many lanes never is, so house-rules checks memory and disk before each lane starts and before each lane's builds, and refuses or holds what doesn't fit. Don't work around a refusal: wait for a lane to report, or go one at a time.

## 1. Plan
1. List the requests, each with what "done" looks like. Requests for different projects don't share a swarm: use one session per project, each with its own release.
2. Group them into lanes by the code they touch. Different files, or different parts of one file: separate lanes. The same function or behaviour, or one needing the other's result: one lane.
3. Shared lists (changelog, version, a menu, a settings page) stay with the main chat: lanes report the line to add.
4. Size each request: S a small clear fix, M a normal fix or small feature, L a big feature. Sonnet for a clear, narrow lane, the chat's own model for a feature or a bug of unknown cause.

## 2. Ask the calculator
Get the usage figures from `mcp__ccd_session_mgmt__get_usage` if it's there, then:

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<this skill's folder>/Get-SwarmPlan.ps1" -Project "<project folder>" -Lanes M,M-sonnet,S+S,L -FiveHourUsed <n> -WeeklyUsed <n>
```

One entry per request, `+` between requests that have to share an agent. It tries every number of agents this PC has room for, lets requests share an agent where that's the better trade of time for tokens, and says which share. Swap requests of the same size so the ones in the same area of the code are together. Say its answer in one line and go:
- `SWARM`: start, no need to ask.
- `ONE AT A TIME`: do them the usual way ("Subagents: aimed, not for everything").
- `ASK`: question box, with its reason.

If the owner asked for a swarm by name, swarm whatever it says about time and tokens, unless the PC has no room; for a usage limit, ask first.

## 3. Start the lanes
- The chat has to be in the project's folder, with its own work committed (copies start from the last commit on this PC, pushed or not). If another chat has uncommitted work here, don't commit it: wait for that chat, or go one at a time.
- Start the calculator's agents in one message, `isolation: "worktree"`. Start the next when one reports back.
- An agent with several requests does them one after another and commits each by itself, so its report covers each one.
- The brief: what to build or fix, what done looks like, where to look first, which code is this lane's and what the other lanes are working on, plus the project's build and self-test commands. house-rules adds the lane rules (own copy, background testing on this desktop, commit, report as PASS, ISSUES or BLOCKED), so don't repeat them.
- Lanes test at the same time on this desktop, not on the test PC: there's only one of that.

## 4. Join
A missing report, or one without proof, isn't a pass. Then join, the one others build on first:

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<this skill's folder>/Join-Lanes.ps1" -Repo "<project folder>" -Lanes "<copy>,<copy>" -Build "<build command>" -Check "<self-test command>"
```

Run it with `run_in_background` when the builds and self-tests together may pass two minutes. It puts lanes in one at a time in a joining copy, builds and self-tests after each, takes a lane that conflicts or breaks something back out, and moves the project folder forward only at the end. `STOPPED` means the folder changed meanwhile and nothing went in: run it again. Give a program with a window its self-test as `(Start-Process <exe> -ArgumentList ... -Wait -PassThru).ExitCode -eq 0 -or $(exit 1)`, since PowerShell doesn't wait for one otherwise.
- `CONFLICT` or `BROKEN`: send it to the agent that wrote it (SendMessage): run `git merge main` in its copy, fix it keeping both sides' behaviour, test, commit. Then join that lane again.
- After a second failure, `-Hold "<copy>" -Why "<reason>"`: the rest ship, that piece goes in the next release, and the owner is told.

## 5. Finish once
1. Add the shared lines (settings, menus, changelog), and regenerate `docs/MAP.md` where there is one.
2. One subagent whose description begins "Joint review" checks everything since the last release tag, reporting only: bugs where the pieces meet first, then bugs in each piece. Fix what it finds in the main chat.
3. One clean build and one smoke launch of the combined version. What needs a real mouse or keyboard is collected from the reports and done once, on the combined build: there's only one mouse. See `pc-testing`.
4. One release, every piece in its changelog entry. house-rules lets it through once every lane is joined or held and the review ran after the last of them; there's nothing to add to the command.
5. `Join-Lanes.ps1 -Repo "<project folder>" -CleanUp` removes the copies that went in.
