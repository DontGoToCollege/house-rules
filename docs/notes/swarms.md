# Swarms: how they work, and what the calculator gets wrong

- Swarms (0.10.0, owner's request 2026-12-22: up to 8 requests at once, tested on the owner's desktop in parallel, "utmost goal of preventing a crash"; a slow PC is fine). A lane = an Agent call with `isolation: "worktree"`; its copy is found through `$.agent.list()`'s `cwd`.
  - Room: `startLane` compares `startingLanes` + `liveLanes` with `pc-room.ps1` (commit memory, RAM and disk above a reserve, and half the threads); running lanes count as if they hadn't used anything yet, on purpose. `waitForRoom` holds a heavy command (`HEAVY`) up to 8 minutes while lanes run (`$.process.run` allows 10 at most and fails beyond that). Both refuse when the reading fails. Measured on the owner's PC (16 threads, 32 GB): 8 FileHub builds at once 65 s and 6 GB, 8 self-tests 51 s and 8 GB, one of them tripping a time limit.
  - `startLane` adds `laneBrief` to the prompt, and `.claude/worktrees/` to the clone's `info/exclude`. `laneGuard` is what a lane may not do.
  - Release: `reviewGate` wants every noted lane `joined` or `held` in `joined.json` (written by `Join-Lanes.ps1`) and a "Joint review" subagent that made 3+ calls and finished after the last of them (`<session>.review`). `# joint-review:owner-skipped` only on the owner's word. The old `# joint-review:ok` did nothing but promise, so it's gone.
  - `Join-Lanes.ps1` merges and builds in `.claude/worktrees/_join` and moves the project folder with `merge --ff-only` at the end. Never merge or reset in the project folder itself: the first version did, and could wipe another chat's staged or just-committed work (found by the joint review).
  - A message to a lane that had reported wakes it, so `wakeLane` asks for room again.
  - `Get-SwarmPlan.ps1`: worth it when it saves 10+ minutes and each minute saved costs at most 1% more tokens. Since 0.10.1 it also picks the number of agents (owner's request 2026-12-22): the highest minutes saved minus % extra tokens, so each further agent has to earn its place. Not the plain ratio of the two: that favours a tiny saving that costs next to nothing. Costs are a straight line fitted to the project's past subagents (33 measured: about 0.07M to start + 0.086M a minute, R² 0.88; long ones aren't dearer per minute, so sharing an agent is free of charge). PowerShell trap: `[math]::Max(0, 0.7)` is 1 (the whole-number version); write `0.0`.
  - Models and the calculator: known gaps, left alone on purpose (owner's call, 2026-12-22). Read this before changing it.
    - An Opus main chat with Sonnet agents: `-sonnet` also halves what a small fix costs in the main chat, which would really do it on Opus. So small Sonnet fixes look too dear (8 of them: it says 25% more, by hand about 40% less). The error only ever says no to a swarm that would have paid. Normal and big ones are right.
    - It doesn't see the band's Subagents picker: mark requests `-sonnet` when the picker or the brief puts them on Sonnet.
    - Minutes aren't split by model. FileHub's 36 were 21 on Opus 5.5, about 13 on Sonnet 5.6 and 2 on Opus 5.6, and Sonnet got mostly the big PDF phases, so they don't show which is faster.
    - "Half" is the list price; how the plan's limits count Sonnet isn't checked.
    - A step in the main chat cost about 30k tokens (typical context 158k), one in an agent about 18k. So in a long chat, a small clear fix may cost well under half as much in a Sonnet agent, even with no swarm. Rough, and it shrinks in a fresh chat.
    - Don't have it pick models by price alone: it can't judge whether a model is good enough for a request. Nor switch the main chat's model partway: the new one re-reads the whole chat at full price.
    - Worth revisiting after a few real swarms, with how often each model's work needed fixing.
- **Quicker finish (0.13.2, owner's yes 2026-12-23).** Three rules in the skills after FileHub's round 1: 45 minutes of agents were followed by about 40 idle minutes (the join waited on a question about leftovers and a handoff) and an hour of checks in a queue for the one test PC, power cuts of unchanged code included. Join at once, check side by side (`parallel-work`, 4 and 5), checks that match the risk (`pc-testing`, "How much to test").
- **0.14.0 (four changes approved 2026-12-24), from five FileHub swarms of Dec 22-23.** Minutes from request to release:

  | release | calculator said | actual | after the last agent |
  |---|---|---|---|
  | 0.3.234 (the only one with no file-moving code) | 55 | 50 | 13 |
  | 0.3.235 | 51 | 74 | 37 |
  | 0.3.236 | 53 | 89 | 43 |
  | 0.3.241 | 55 | 170 | 81 |
  | 0.3.242 (about 40 idle on a question) | 69 | 164 | 117 |

  - Review first, safety tests once: in 0.3.241 they ran beside the review, which found three serious problems 6 minutes in, so the whole set ran again.
  - Quick pieces ship first, file pieces in a second release. Since 0.14.1 a release keeps the lanes it held on `<session>.agents` (`held: true`, `hooks/noted-agents.ts`); once joined, one needs a joint review newer than its join, even as the only agent. The list is per chat: a held lane that another chat joins isn't checked.
  - Calculator: `-files` requests get their own agents and 45 extra minutes.
  - `Join-Lanes.ps1 -Start`: a lane moved `[STAThread]` off Main; it built and passed 514 self-tests, and the app would not have opened a window.
- **Usage is a warning, never a stop (0.13.4, owner's rule 2026-12-23).** The calculator had an `ASK` answer when the 5-hour or weekly limit looked too close, and FileHub's round 2 was put off for an hour and a half because of it. The owner would rather run to 100% and carry on after the reset. Now it prints `USAGE: RISK` beside its answer; the chat starts anyway and arms a sleep until a minute after the reset to wake itself. Not seen yet: a real limit reached mid-swarm, and whether that sleep wakes the chat then.
- **Testing limits (0.15.0, owner's yes 2026-12-24).** Measured on FileHub's builders: testing took 7 minutes each on Dec 22 (30% of the run, background on the desktop), 14 on Dec 23, and 27 on Dec 24 (half the run, mostly in Windows Sandbox). The commands rarely failed; the time went to fixed pauses, repeats, rewritten helpers and starting machines. So: background here first, test PC once at the end, about 10 minutes a builder (`hooks/test-time.ts` adds a note, never blocks), no self-test between the last join and publishing. Compare after about five releases: `node tools/test-times.mjs` prints every day's figures for FileHub's builders on this computer (0.15.1; it counts with the live limit's own pattern, which since then also knows test scripts kept in the scratchpad). Baseline, middle builder and longest: Dec 21 about 1 and 11 min, Dec 22 5 and 13, Dec 23 10 and 29.
