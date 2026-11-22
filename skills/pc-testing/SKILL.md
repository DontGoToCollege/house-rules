---
name: pc-testing
description: Read before testing or driving an app on the owner's PC (clicks, typing, screenshots, UI Automation), or before asking them to step away for a real-input test.
---

# Testing on the owner's PC

The owner keeps using the computer while Claude tests, so testing happens behind whatever they're doing and never touches their input, unless they've agreed to step away (last three points).

- Never send real keyboard or mouse input: no SendKeys, SendInput, AutoHotkey or computer-use clicks. They go to whatever window is in front, and that may be the owner's. (house-rules blocks these until `~/.claude/stepped-away` exists.)
- Never bring a test window to the front, make it always-on-top or take focus. Leave it behind the owner's windows (or move it off-screen without activating it).
- Drive the app through its own windows only: PostMessage to its controls, or UI Automation (Invoke, Value) for buttons and fields. Take screenshots with PrintWindow from a DPI-aware process, never with screen grabs, which capture whatever is on top.
- Don't touch what the owner shares with the test: save and restore the whole clipboard (every format, not just its text) if a test uses it, keep test files in the build or scratch folder, and close every test window and process when done.
- If something can only be checked with real input or on screen (typing, shortcuts, drag and drop, native file dialogs, multi-monitor), ask through the question box whether the owner will step away so Claude can test it. Before asking, look for running tools that can grab keys or the mouse (AutoHotkey, PowerToys, macro, hotkey, clipboard-manager and overlay tools) and name them in the question.
- Once the owner agrees: create `~/.claude/stepped-away` (an empty file; it counts for 12 hours), then close those tools (gracefully) once, before the first test, and keep them all closed until every test in the chat is done, including the fixes and retests that come up: assume any of them could get in the way, and never reopen and close them between tests. Then start each one again as it was, once (same program, arguments and start folder, through WMI `Win32_Process` Create with `CurrentDirectory`), also when testing stops early, and delete `~/.claude/stepped-away`. Take the start folder from the shortcut the owner uses to launch it (Startup, Start menu or desktop `.lnk`, its Start in), or the program's own folder if there's none: scripts like AutoHotkey's resolve `#include` from it and fail without it.
- Once the owner says they're away, keep testing until everything is done, including checks and fixes that come up along the way. Never stop to ask whether they're still away.
- While testing with real input, check before every key or click that the window in front belongs to the test app. If anything else is in front, stop sending input at once, leave that window alone and tell the owner. If input already landed somewhere else, undo only that input, never save it, and check the file on disk is unchanged.
