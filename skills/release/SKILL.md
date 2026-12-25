---
name: release
description: Read before building, versioning, archiving or releasing any of the owner's projects, or turning a single-file HTML app into an exe.
---

# Versioning, builds and releases

- Every project has a version number in its source (e.g. `VERSION = "1.0.0"`), raised for each release. Check the number isn't already taken on GitHub before building it.
- The current release sits at the project root (e.g. `HomeShare.exe`). Every build is also kept as `<Project>\Versions\Archive\<Name>-<version>.<ext>`.
- Never overwrite or delete an archived build. Give each project a build step that refuses to rebuild a version that's already archived (see `Projects\HomeShare\build.py` for the pattern).
- While trying changes, build into a scratch folder that isn't archived (a `-Test`-style option), and archive only the build that gets released.
- Don't compress .NET single-file builds (`EnableCompressionInSingleFile`) of apps that stay running (tray, background, always open): a compressed single file unpacks every assembly into RAM, 60–150 MB more than uncompressed, which maps them from the exe. Turn `PublishReadyToRun` off with it (same RAM, smaller exe). Compression is fine for apps opened briefly, where the smaller download (about 60 MB instead of 140 MB) matters more.
- When a new build replaces an app the owner is running, close the running copy, swap in the new version and start it again, without asking. Close it gracefully when it holds data that must be saved (MineServers' servers stop with worlds saved, then resume) and force it only as a last resort. Start the new copy through Windows (WMI `Win32_Process` Create) so it outlives the build script.
- Legacy single-file HTML apps become exes by keeping the page as `web\index.html` inside the WPF + WebView2 shell: copy `SpliceBench\src\SpliceBench` (only `AppInfo.cs`, `smoke.js` and the icon change per app). Commit and release the original HTML first as the legacy version. Run a Debug build with `--smoke` before `publish.ps1`, since publishing archives the version.

## The release check
house-rules runs `Check-Project.ps1` (next to this file) before every release and stops it on a FIX line. Run it by hand (`-Project <folder>`) before working on a project you haven't touched for a while, and fix the cheap ones in a commit of their own first.
- It checks: compiler warnings stop the build, null checks on, no source file over 800 lines or `CLAUDE.md` over 10 KB that is still growing, no notes naming a deleted file, no template text left, README and LICENSE there.
- It warns (NOTE, never a stop) about a C# class over 2,000 lines across its partial files and a `docs\notes` file over 12 KB. A release that passes shows these. Fix one before adding to that area, in a commit of its own with no behaviour change.
- **A project's own rules** go in its `.claude\checks.json` (format at the top of the script): "only X may call Y", "never use Z in this folder". When a written rule gets broken and a pattern can catch it, add it there, see it fail on the broken code, then cut the written rule to a line. `ignore` is for code that isn't ours (a fork's original source), never for getting past a rule.
- Put context in file names and folders where a rule can use it: `Report.Export.cs`, or a folder that may not use another one.

**The test list** (0.16.0): in a project with a `tools\tests\checks.json`, the release also waits until every check that the changes since the last release call for has passed on this code. `Run-Tests.ps1` in the `pc-testing` skill runs them all in one go.

## Releasing
- Built programs (.exe etc.) never go in the code history: `.gitignore` them along with `Versions/`, and attach each release's program to a GitHub Release instead (`gh release create v<version> <file>`). The release page is the link to share with people.
- Archived builds in `Versions\Archive` must be byte-identical to the matching Release assets (GitHub's copy wins if they differ), and anything kept locally outside git (old source snapshots and the like) is attached to its Release.
- After the release: commit, push, and update the README if how to download or use it changed.
