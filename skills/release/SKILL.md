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

## Releasing
- Built programs (.exe etc.) never go in the code history: `.gitignore` them along with `Versions/`, and attach each release's program to a GitHub Release instead (`gh release create v<version> <file>`). The release page is the link to share with people.
- Archived builds in `Versions\Archive` must be byte-identical to the matching Release assets (GitHub's copy wins if they differ), and anything kept locally outside git (old source snapshots and the like) is attached to its Release.
- After the release: commit, push, and update the README if how to download or use it changed.
