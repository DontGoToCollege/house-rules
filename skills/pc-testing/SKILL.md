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

## Where to test

- **Ordinary work:** on the Hyper-V test PC (next section), real mouse and keyboard included, so the owner is never asked to step away. On a computer that has no `G:\TestPC`, or when something needs this PC (real drives, phones, several monitors, its speed), here in background test mode.
- **Swarms (several lanes at once):** here on the owner's desktop, each lane testing its own build at the same time in background test mode, because the test PC would make them queue. This is the owner's choice (2026-12-22). It needs an app that can run a second copy with its own instance name and data folder (FileHub: `FILEHUB_INSTANCE`, `FILEHUB_DATA`; see its `docs\notes\testing.md`). An app that can't gets its self-test only, and one launch of the combined build.
- A real mouse and keyboard can't be shared, so those checks are never done per lane: collect them and do them once, on the combined build.

## How much to test

**The checks match the risk (owner's rule, 2026-12-23).** Look at what changed since the last release, not at what was tested last time:
- **Changed code that moves, replaces or deletes the owner's files:** the full set for that code: killed and cancelled at every stage, power cuts, a full drive, files in use.
- **Code that only writes new files:** cancel and a full drive (no half file left, nothing replaced). No power cuts.
- **Anything else:** its own checks and one look at the running app.
- **In a swarm, the full set runs once, on the build with the joint review's fixes in** (owner's change, 2026-12-24; `parallel-work`, 5). While building, a lane may try kill and cancel on its own piece.
- Safety tests of code that hasn't changed aren't repeated, however important the code is.
- Put many hands-on checks in one script: each separate look at the test PC costs a minute or more.

## The test PC

A Windows 11 PC inside this one, driven from outside through its virtual mouse, keyboard and screen: nothing reaches the owner's input, focus or clipboard. It needs an administrator shell (Claude's already is one on the owner's PC).

```powershell
Import-Module G:\TestPC\TestPC.psm1
Enter-TestPC 'FileHub 0.3.240'            # borrow it: clean desktop in about 10 seconds; refuses if another chat has it
$app = Copy-ToTestPC C:\path\App.exe       # lands in C:\Test; zip a folder first, Expand-Archive it inside
Start-TestApp $app '--some-argument'       # opens on its visible desktop; -Admin for administrator, no prompt
Invoke-TestClick 500 400                   # -Button 2 for right, -Double; Invoke-TestDrag x1 y1 x2 y2; Move-TestMouse to hover
Send-TestText 'hello'; Send-TestKeys 0x11,0x53   # text; keys held together (Ctrl+S)
Invoke-TestPC { Get-Content C:\Test\log.txt }     # run anything inside and read the answer
Save-TestScreen C:\scratch\shot.png        # half-size picture; positions are always in 1920x1080
Exit-TestPC                                # always, also after a failure: wipes the test and frees its memory
```

- **Always `Exit-TestPC` when done**, in a `finally` when it's one script. Everything inside is thrown away, so copy out what matters first (`Invoke-TestPC { Get-Content ... }`). A borrow older than 2 hours counts as forgotten.
- `Invoke-TestPC` runs behind the desktop: it can read files and processes but not see windows. For UI Automation, run the script with `Start-TestApp powershell.exe '-File C:\Test\check.ps1'`, write to a file, then read the file.
- Check through text first here too; a picture only when how it looks is the question.
- It has no .NET or other extras installed, on purpose: an app that won't start there won't start on a stranger's PC either.
- **FileHub's index:** its second drive, "Lookalike", has the folders, file names and dates of the owner's data drives with every file empty. Good for indexing, search, sorting by name or date, and change tracking; not for sizes, previews or real drive speed. The names are private: never put them in a commit, release or screenshot that leaves this PC.
- The Windows trial ends 2027-03-22. To rebuild it, or to build one on another computer, follow `test-pc\README.md` in `claude-rules`.
## Background test mode (try this first when testing here)

Drive the app with no real input and no focus, and ask the owner to step away only for what truly needs a physical mouse or keyboard (drag-select, the physical Win key, hover tooltips).

- **house-rules stops a test copy started without its app's test flag** (`--test`, else `--smoke` or `--selftest`), for every project, in the chat and in agents: a copy without it once removed the owner's sign-in task and changed PATH. Write the flag out in every launch, also the ones that only send a command to a running copy. In test mode an app never touches sign-in, PATH, the registry, hotkeys, hooks or the tray, and it's in test mode by itself when it runs from a build folder or an agent's copy.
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
