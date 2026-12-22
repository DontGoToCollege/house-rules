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

- **Ordinary work:** on the Hyper-V test PC, once it's set up (`G:\TestPC`), real mouse and keyboard included, so the owner is never asked to step away. Until then, or when something needs this PC (real drives, phones, its speed), here in background test mode.
- **Swarms (several lanes at once):** here on the owner's desktop, each lane testing its own build at the same time in background test mode, because the test PC would make them queue. This is the owner's choice (2026-12-22). It needs an app that can run a second copy with its own instance name and data folder (FileHub: `FILEHUB_INSTANCE`, `FILEHUB_DATA`; see its `docs\notes\testing.md`). An app that can't gets its self-test only, and one launch of the combined build.
- A real mouse and keyboard can't be shared, so those checks are never done per lane: collect them and do them once, on the combined build.

## Background test mode (try this first)

Drive the app with no real input and no focus, and ask the owner to step away only for what truly needs a physical mouse or keyboard (drag-select, the physical Win key, hover tooltips).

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
