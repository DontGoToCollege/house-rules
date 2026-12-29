---
name: pc-testing
description: Read before testing or driving an app on the owner's PC (clicks, typing, screenshots, UI Automation), or before asking them to step away for a real-input test.
---

# Testing on the owner's PC

The owner keeps using the computer while Claude tests, so testing happens behind whatever they're doing and never touches their input, unless they've agreed to step away (Real input, at the end).

- Never send real keyboard or mouse input: no SendKeys, SendInput, AutoHotkey or computer-use clicks. They go to whatever window is in front, and that may be the owner's. (house-rules blocks these until `~/.claude/stepped-away` exists.)
- Never bring a test window to the front, make it always-on-top or take focus. Leave it behind the owner's windows (or move it off-screen without activating it).
- Drive the app through its own windows only: PostMessage to its controls, or UI Automation `InvokePattern` for buttons; read with `BoundingRectangle` and `TextPattern` ranges. Never use `ValuePattern.SetValue`: it focuses the box and pulls its window to the front. Take screenshots with `PrintWindow(hwnd, hdc, 2)` from a per-monitor-DPI-aware process, never with screen grabs, which capture whatever is on top.
- Don't touch what the owner shares with the test: save and restore the whole clipboard (every format, not just its text) if a test uses it, keep test files in the build or scratch folder, and close every test window and process when done.
- Simply opening the app's windows can take the owner's focus, with no input sent at all: once they've been idle a little while, Windows stops guarding the foreground, so any Activate or Focus call in the app wins it. house-rules warns when a project app takes the foreground; then stop sending anything to that window.

## Test files and clean-up

**Always delete leftovers and test files (owner's rule, 2026-12-23).** Whatever Claude or its agents made for testing (folders, files, their items in the Recycle Bin, agents' joined copies) is deleted when the test is done, without asking and before the task is reported as finished. That rule is the owner's yes, for exactly this:
- Only what this task made, by its known path. Look inside first: no links leading elsewhere, nothing the owner put there. A Recycle Bin item goes only when its own record names a test path; never empty the bin. Anything doubtful stays and is named.
- Test files go in the scratchpad, or on another drive in `<drive>:\Claude-Tests\<task>`, never in a folder right on a drive: a safety check won't let Claude delete those. Don't work around a refusal: give the owner the command.
- **Test scripts stay, for reuse:** save any worth running again in the project's `tools\tests` (no personal paths, one line each in its README) before deleting the folder they're in.
- Each agent cleans up its own and lists what it couldn't; the chat that started it checks and finishes the job. Keep what a handoff still needs, and say so in it.

## Where to test

**The lightest place that can catch the bug (owner's rule, 2026-12-24).** It replaces "ordinary work on the test PC": that made each check slower, with one machine to queue for.

| What changed | Where | When |
|---|---|---|
| Plain logic (parsing, sizes, sorting, paths) | the app's built-in `--selftest` | after the change |
| Windows, menus, copying and other file work | here, in background test mode, with throwaway files; swarm lanes too | on your own piece |
| Real mouse and keyboard, the real Recycle Bin, sign-in, PATH, power cuts | the test PC | once, on the finished build, by the test list (below) |

- **No test PC on this computer** (it's `G:\TestPC` or `C:\TestPC`, whichever is there): real mouse and keyboard checks go to the question box (step away, or test it themselves). Power cuts can't be done there: report them as never run, and hold a change that needs them for the PC that has the test PC.
- **Windows Sandbox is the last resort**, never a habit: only for something that can't safely run here, on a computer without the test PC. It starts a new Windows each time, so start it once and give it every check.
- Background testing needs an app that can run a second copy with its own instance name and data folder (FileHub: `FILEHUB_INSTANCE`, `FILEHUB_DATA`). One that can't gets its self-test, and one launch of the combined build.

## How much to test

**A builder tests about 10 minutes in all (owner's rule, 2026-12-24)**, then reports: failed first, then never ran, then passed. house-rules adds up an agent's test commands, those in the background too, and since 2026-12-27 refuses the next one past that. Longer only for code that changed and that moves, replaces or deletes files (the refusal says how).
- **Three tries per test script (owner's rule, 2026-12-27).** One that failed three times is refused: report it, with whether the script or the app seems at fault. Both counts start afresh when the chat sends the agent on, so the chat sends it on only for something new.
- Pick the checks before starting: the few that would catch a bug in this change. Run each once; only a failed one again, after its fix.
- **Once per stage:** a builder checks its own piece. The full check runs once, on the combined build: the test list, below.
- **Wait for the thing itself** (a log line, a file, a window), never a fixed time: pauses are slow on a quiet PC and fail on a busy one.
- **At most two app tests at a time on the PC.** Eleven at once all timed out.
- **Use the project's shared helpers; never write your own start, send, wait and stop.** A project without them that needs a second test script gets one library first: copy FileHub's `tools\tests\lib.ps1` and change the app-specific parts (it does all of the above, and the two-at-a-time turns are shared between projects).

**The checks match the risk (owner's rule, 2026-12-23).** Look at what changed since the last release, not at what was tested last time:
- **Changed code that moves, replaces or deletes the owner's files:** the full set for that code: killed and cancelled at every stage, power cuts, a full drive, files in use.
- **Code that only writes new files:** cancel and a full drive (no half file left, nothing replaced). No power cuts.
- **Anything else:** its own checks and one look at the running app.
- **In a swarm, the full set runs once, on the build with the joint review's fixes in** (owner's change, 2026-12-24; `parallel-work`, 5). While building, a lane may try kill and cancel on its own piece.
- Safety tests of code that hasn't changed aren't repeated, however important the code is.
- Put many hands-on checks in one script: each separate look at the test PC costs a minute or more, borrowing and returning it another half.

**How often (owner's yes, 2026-12-24).** Once, unless the outcome depends on the moment:

| Check | Times |
|---|---|
| Logic, buttons, menus, windows, real mouse and keyboard | 1 |
| Full drive, file in use | 1 each |
| Killed or cancelled mid-work | 1 at each stage |
| Power cut, only if the code that moves or deletes files changed | 3, at different moments: early, midway, right after it says it's done |
| Failed, then passes with nothing changed | 3 more in a row (the test list does this by itself) |

## The test list: everything in one go

In Dec 2026 the last stage of a FileHub swarm took 37 to 117 minutes, as the checks went to the test PC one small command at a time (195 commands of 40 seconds, and as long again between them). So a project's checks are a list, and one command runs it.

- **The list is `tools\tests\checks.json`:** per check a name, the files it covers, the command, where it runs (here or the test PC) and what the output must say to pass. The layout is at the top of `Run-Tests.ps1` (next to this file). FileHub's is the model.
- **Write a check before building what it checks**, with its line in the list. The script it names comes with the code.
- **Run it once, on the joined and reviewed build**, in the background:
  ```
  powershell -NoProfile -ExecutionPolicy Bypass -File "<this skill's folder>/Run-Tests.ps1" -Project "<project folder>"
  ```
  It builds once, runs every check that the changes since the last release call for, carries on past failures, runs the checks here beside the ones on the test PC (as many as this project may have, the longest checks first), and reports failed, never ran, passed. `-List` shows what's due without running anything.
- **Prove a check when you write it (owner's rule, 2026-12-27).** In FileHub's 0.3.249, three of the four checks that failed in the final run were broken themselves. So the list takes a new or changed check only once `Run-Tests.ps1 -Project "<folder>" -Prove` has seen it pass on the code as it is and fail on the last release, which it builds in a throwaway copy. An agent does this in its own copy, before it reports. (`-Only "<name>"` for one of them.)
  - Read the reason it gives for the failure: it has to be what the check is about, not a missing file. That copy has only what's in git; `$env:TESTS_PROJECT` is the real project's folder.
  - The last release passes it too (old behaviour, a kill or a power cut)? Give the check a `"bad"`: the same script pointed at something wrong, such as a cut at a moment that never comes.
- **A script checks its setup first**, and when it can't do its work (no drive, no test PC, an old version that doesn't start) it prints `CANNOT TEST: why` and stops. That counts as never run, not as a fault of the app. It also stops at the first step the rest depends on.
- **Then fix everything it found in one go and run the same command again:** it repeats only what failed, never ran or covers code the fixes touched. Don't run checks from the list one by one in between, except the one a fix is for.
- **One full run, one repair run (owner's rule, 2026-12-27).** What must pass and still fails: hold that piece back, or tell the owner; don't go on mending. A check about speed or looks gets `"canWait": true` when it's written: failing it doesn't hold the release when the last release fails it too, or after its second try. It's then a KNOWN ISSUE: in the changelog and the reply, and first in line for the next version. Never for a check about the owner's files, their data or an update.
- **A known bug that isn't fixed can be on the list:** a `canWait` check that fails now and on the last release is proven when its `"good"` (the mirror of `"bad"`: the same check made to pass) passes. It shows as KNOWN ISSUE, never holds a release, and the run says NOW PASSES once it's fixed.
- **A check that shipped stays.** The release is refused when one from the last release is gone, covers less or newly says `canWait` or `general`. A rename that keeps `run` and `pass` is fine. A real removal needs the owner's yes, then `# tests:removal-owner-ok` on the release command.
- **Once the full run has started, only fixes for what failed go in.** Improvements, also a reviewer's optional ones, wait for the next version: each makes checks run again.
- **A release is refused** while a due check (known issues aside) isn't passed on the code as it is now, or was taken off the list after testing started. `NO CHECK COVERS` names changed files the list doesn't know: add a check, or say in the report that they weren't tested.
- A check has to fail when something's wrong: exit code 1, or a `pass` pattern that only a good run prints. A script that only prints what it saw isn't a check.
- **A project without a list** works as before. Start one when a change there needs more than the self-test: move the scripts it has into lines, nothing more.

## The test PC

A Windows 11 PC inside this one, driven from outside through its virtual mouse, keyboard and screen: nothing reaches the owner's input, focus or clipboard. It needs an administrator shell (Claude's already is one on the owner's PC).

A computer can have several (`C:\TestPC` has three). `Enter-TestPC` borrows a free one; every other command then goes to the one this chat borrowed.

**Sharing (owner's rule, 2026-12-26):** a project that tests alone may have as many as this PC can feed (two of the three on 16 threads), several split them evenly. Only the test list takes more than one; a chat driving a test PC by hand gets one, and gives it back as soon as it isn't testing: it can't be shared out while it's held. The rest is automatic (`TestPC.psm1`), counted per project by who is asking now; on a PC that's short of memory or at full load a list gets no extra ones.

```powershell
Import-Module G:\TestPC\TestPC.psm1          # or C:\TestPC, whichever this computer has
Enter-TestPC 'FileHub 0.3.240'            # borrow one: clean desktop in about 20 seconds; waits if all are taken
$app = Copy-ToTestPC C:\path\App.exe       # lands in C:\Test; zip a folder first, Expand-Archive it inside
Start-TestApp $app '--some-argument'       # opens on its visible desktop; -Admin for administrator, no prompt
Invoke-TestClick 500 400                   # -Button 2 for right, -Double; Invoke-TestDrag x1 y1 x2 y2; Move-TestMouse to hover
Send-TestText 'hello'; Send-TestKeys 0x11,0x53   # text; keys held together (Ctrl+S)
Invoke-TestPC { Get-Content C:\Test\log.txt }     # run anything inside and read the answer
Save-TestScreen C:\scratch\shot.png        # half-size picture; positions are always in 1920x1080
Exit-TestPC                                # always, also after a failure: wipes the test and frees its memory
```

- **Always `Exit-TestPC` when done**, in a `finally` when it's one script. Everything inside is thrown away, so copy out what matters first (`Invoke-TestPC { Get-Content ... }`). A borrow older than 2 hours counts as forgotten.
- **Waiting:** a fourth borrow, or one more than the free memory allows, waits up to `-WaitMinutes` (60). Run the script in the background so the command's time limit doesn't cut the wait.
- A script never names the VM: `Get-TestVM` gives the borrowed one (`Start-VM (Get-TestVM)`).. No `Get-TestVM`? That computer's `TestPC.psm1` is old: copy the one in `claude-rules\test-pc` over it.
- `Invoke-TestPC` runs behind the desktop: it can read files and processes but not see windows. For UI Automation, run the script with `Start-TestApp powershell.exe '-File C:\Test\check.ps1'`, write to a file, then read the file.
- Check through text first here too; a picture only when how it looks is the question.
- It has no .NET or other extras installed, on purpose: an app that won't start there won't start on a stranger's PC either.
- **FileHub's index** (only in `G:\TestPC`): its second drive, "Lookalike", has the folders, file names and dates of the owner's data drives with every file empty. Good for indexing, search, sorting by name or date, and change tracking; not for sizes, previews or real drive speed. The names are private: never put them in a commit, release or screenshot that leaves this PC.
- The Windows trial ends 2027-03-22 (`G:\TestPC`) or 2027-03-24 (`C:\TestPC`). To rebuild it, or to build one on another computer, follow `test-pc\README.md` in `claude-rules`.

## Background test mode

Drive the app with no real input and no focus, and ask the owner to step away only for what truly needs a physical mouse or keyboard (drag-select, the physical Win key, hover tooltips).

- **Inside the test PC no flag is needed:** `Start-TestApp`, or a launch written inside `Invoke-TestPC { ... }` (PowerShell or a `.ps1`, not a block kept in a variable), passes. On this computer, **house-rules stops a test copy started without its app's test flag** (`--test`, else `--smoke` or `--selftest`), for every project, in the chat and in agents: a copy without it once removed the owner's sign-in task and changed PATH. Write the flag out in every launch, also the ones that only send a command to a running copy. In test mode an app never touches sign-in, PATH, the registry, hotkeys, hooks or the tray, and it's in test mode by itself when it runs from a build folder or an agent's copy.
- **Best: a hidden desktop of its own** (FileHub's `lib.ps1` does it with `CreateDesktop`): nothing the test copy does can take the owner's focus. UI Automation can't see it, so read the app's log, state or own snapshots.
- Give each app a `--test` launch mode: every window opens off-screen, never Topmost, with `WS_EX_NOACTIVATE` set before its first Show; popups that normally close when they lose focus stay open; Activate and Focus calls are skipped.
- Add an in-app command to fill a text box (a second launch such as `App.exe --set-text BoxName "text"`) instead of typing or SetValue.
- Check the foreground window (`GetForegroundWindow`) is unchanged after every step; if it changed, stop and fix the app's test mode first.
- Reference: FileHub. `App.Present`, `App.MakeNoActivate` and `App.SetTestText` in `Projects\FileHub\src\FileHub\App.xaml.cs`, the `--test` branch in `UI\Start\StartMenuWindow.xaml.cs`, and the "Background testing" bullet in `Projects\FileHub\CLAUDE.md`.

## Real input (only with the owner away)

- If something can only be checked with real input or on screen (typing, shortcuts, drag and drop, native file dialogs, multi-monitor), ask through the question box whether the owner will step away so Claude can test it. Before asking, look for running tools that can grab keys or the mouse (AutoHotkey, PowerToys, macro, hotkey, clipboard-manager and overlay tools) and name them in the question.
- Once the owner agrees: create `~/.claude/stepped-away` (an empty file; it counts for 12 hours), then close those tools (gracefully) once, before the first test, and keep them all closed until every test in the chat is done, including the fixes and retests that come up: assume any of them could get in the way, and never reopen and close them between tests. Then start each one again as it was, once (same program, arguments and start folder, through WMI `Win32_Process` Create with `CurrentDirectory`), also when testing stops early, and delete `~/.claude/stepped-away`. Take the start folder from the shortcut the owner uses to launch it (Startup, Start menu or desktop `.lnk`, its Start in), or the program's own folder if there's none: scripts like AutoHotkey's resolve `#include` from it and fail without it.
- Once the owner says they're away, keep testing until everything is done, including checks and fixes that come up along the way. Never stop to ask whether they're still away.
- While testing with real input, check before every key or click that the window in front belongs to the test app. While `~/.claude/stepped-away` exists, the owner isn't there: any other window that comes to the front was brought there by the test (the app under test, its test build, or Claude's own app), not by the owner, so keep going. Bring the test window back to the front (an Alt tap, then `SetForegroundWindow`; this overrides "never bring a test window to the front" above) and check it's in front again before sending the next input. Stop and tell the owner only if it can't be brought back. Never type or click into another program's window. If input already landed somewhere else, undo only that input, never save it, and check the file on disk is unchanged.
- The Claude desktop window can take the foreground between tool calls. Run each real-input sequence as one script that checks (and restores) the foreground before every key or click, not as separate commands.
