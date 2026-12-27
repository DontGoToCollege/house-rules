---
name: parallel-work
description: Read before running two or more subagents at once on one project, when the owner says "swarm", or when a prompt brings three or more separate pieces of work.
---

# A swarm: several subagents at once, one release

Each lane is a subagent in its own copy of the project. The owner's rule: a slow PC is fine, a crash from too many lanes never is, so house-rules checks memory and disk before each lane starts and before each lane's builds, and refuses or holds what doesn't fit. Don't work around a refusal: wait for a lane to report, or go one at a time.

## 1. Plan
1. List the requests, each with what "done" looks like and the checks that will prove it. Requests for different projects don't share a swarm: use one session per project, each with its own release.
2. Group them into lanes by the code they touch. Different files, or different parts of one file: separate lanes. The same function or behaviour, or one needing the other's result: one lane.
3. A request that moves, replaces or deletes the owner's files goes in its own lane or lanes, and in its own release, after the quick pieces (4). All lanes still start together. With only one kind of request, it's one release.
4. Shared lists (changelog, version, a menu, a settings page, the test list) belong to no lane: lanes report the line to add, and the builder that finishes (below) adds them.
5. Size each request: S a small clear fix, M a normal fix or small feature, L a big feature. Sonnet at `effort: medium` for a clear, narrow lane; the chat's own model and effort for a feature or a bug of unknown cause.
6. **Write the checks first** (`pc-testing`, "The test list"): in a project with a `tools\tests\checks.json`, the chat adds each request's lines and commits them before the lanes start, and each brief names its own. The lane writes the script its line names, proves it in its own copy (`Run-Tests.ps1 -Prove`), and reports a line that has to change. A file piece's lines go in when it joins: before that, a quick piece could make them due.

## 2. Ask the calculator
Get the usage figures from `mcp__ccd_session_mgmt__get_usage` if it's there, then:

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<this skill's folder>/Get-SwarmPlan.ps1" -Project "<project folder>" -Lanes M,M-sonnet,S+S,L-files -FiveHourUsed <n> -WeeklyUsed <n>
```

One entry per request, `+` between requests that have to share an agent, `-files` on one that moves, replaces or deletes the owner's files. It tries every number of agents this PC has room for, lets requests share an agent where that's the better trade of time for tokens, and says which share. Swap requests of the same size so the ones in the same area of the code are together. Say its answer in one line and go:
- `SWARM`: start, no need to ask.
- `ONE AT A TIME`: do them the usual way ("Subagents: aimed, not for everything").

If the owner asked for a swarm by name, swarm whatever it says about time and tokens, unless the PC has no room.

**Usage never holds work back (owner's rule, 2026-12-23: "id rather go to 100% usage and wait for a reset then you start your work from where you left off").** On `USAGE: RISK`, say it in the same line as the plan ("may reach the limit part-way; carries on at 20:40"), then start at once: no question, no waiting for the reset, no smaller plan. Together with the agents, start one `run_in_background` sleep that ends a minute after the reset (`resetsAt` in the usage tool), so the chat wakes by itself. When it fires, look at each agent: finished, still working, or stopped by the limit. Continue a stopped one from where it was with SendMessage, and pick up the chat's own work where it was left. Have agents commit each finished part, so a stop costs little.

## 3. Start the lanes
- The chat has to be in the project's folder, with its own work committed (copies start from the last commit on this PC, pushed or not). If another chat has uncommitted work here, don't commit it: wait for that chat, or go one at a time.
- Start the calculator's agents in one message, `isolation: "worktree"`. Start the next when one reports back.
- An agent with several requests does them one after another and commits each by itself, so its report covers each one.
- The brief: what to build or fix, what done looks like, where to look first, which code is this lane's and what the other lanes are working on, plus the project's build and self-test commands. house-rules adds the lane rules (own copy, background testing on this desktop, commit, report as PASS, ISSUES or BLOCKED), so don't repeat them.
- Lanes test on this desktop, never on the test PC: each its own piece only, about 10 minutes in all and three tries per script (house-rules refuses more), at most two app tests at a time on the PC.

## 4. Join
**Start joining as soon as the last agent has reported (owner's rule, 2026-12-23).** Nothing goes before it: a question about leftovers, cleaning up or anything else that can wait comes at the end, all together, in one question box. A handoff waits for running agents: this chat finishes their work first, release included, then hands off. The chat plans, queues, reports and answers; a builder subagent does the joining.

A missing report, or one without proof, isn't a pass. Then the builder joins, the one others build on first:

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<this skill's folder>/Join-Lanes.ps1" -Repo "<project folder>" -Lanes "<copy>,<copy>" -Build "<build command>" -Check "<self-test command>" -Start "powershell -NoProfile -ExecutionPolicy Bypass -File tools\tests\start-check.ps1 -Exe <built exe>"
```

`-Start` is required: it starts the built app in its test mode, checks a window really opened and closes it, since a lane can build and pass every self-test and still leave an app that opens nothing. `-Start none` is only for a project with nothing to start.

Run it with `run_in_background` when the builds and self-tests together may pass two minutes. It puts lanes in one at a time in a joining copy, builds, self-tests and starts after each, takes a lane that conflicts or breaks something back out, and moves the project folder forward only at the end. `STOPPED` means the folder changed meanwhile and nothing went in: run it again. Give a program with a window its self-test as `(Start-Process <exe> -ArgumentList ... -Wait -PassThru).ExitCode -eq 0 -or $(exit 1)`, since PowerShell doesn't wait for one otherwise.
- `CONFLICT` or `BROKEN`: the chat sends it to the agent that wrote it (SendMessage): run `git merge main` in its copy, fix it keeping both sides' behaviour, test, commit. Then join that lane again.
- After a second failure, `-Hold "<copy>" -Why "<reason>"`: the rest ship, that piece goes in the next release, and the owner is told.

**Quick pieces ship first (2026-12-24).** With file lanes and quick lanes in one swarm, once every agent has reported: `-Hold` each file lane (`-Why "file piece: second release"`), then join, finish (5) and release the others. Then for the file lanes:
1. Send each one's agent (SendMessage): "run `git merge main` in your copy, test, commit", so there are fewer conflicts. house-rules keeps held lanes on its list after a release, and wants a joint review after they're joined.
2. A builder joins them as above and adds their shared lines, then all of 5 again: their own joint review, the safety set, the second release.

## 5. Finish once
1. A builder subagent adds the shared lines (settings, menus, changelog), and regenerates `docs/MAP.md` where there is one.
2. **Review first, then the safety tests once (owner's change, 2026-12-24, replacing "check everything at the same time" of 2026-12-23 for these two groups).** The builder makes one clean build of the joined version, then start together:
   - one subagent whose description begins "Joint review", over everything since the last release tag, reporting only: bugs where the pieces meet first, then bugs in each piece;
   - a builder that adds the lines still missing from the test list (checks that cross pieces, hands-on checks from the reports) and proves each (`-Prove`): the list refuses to start with one that isn't.
   No check runs for real yet: the review's fixes would make it run twice.
3. A builder subagent fixes what the review finds, all in one go. Then **the whole test list, once**: `Run-Tests.ps1` (`pc-testing`, "The test list") builds, runs everything that's due here and on the test PC side by side, and reports. What it finds is fixed in one go too, and the same command repeats only what that touches: one repair run, with only those fixes in it. In a project without a list: a clean build and smoke launch, then the safety set and hands-on checks in as few scripts as possible.
4. One release, every piece in its changelog entry. If anything in it is risky (moves, replaces or deletes the owner's files, app updates, or runs on every command like a hook), a second subagent (not the builder) releases, holding back anything with a failed or unrun safety check; otherwise the builder releases it. The chat restarts the app as soon as the release reports. house-rules lets it through once every lane is joined or held and the review ran after the last of them; there's nothing to add to the command.
5. `Join-Lanes.ps1 -Repo "<project folder>" -CleanUp` removes the copies that went in.
