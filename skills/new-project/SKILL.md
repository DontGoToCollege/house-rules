---
name: new-project
description: Read before starting a new project, bringing an existing one into the owner's setup, creating its GitHub repo, or writing its README or LICENSE.
---

# Setting up a project

Below, `<projects>` is `projectsFolder` in `~\.claude\house-rules.json`, else in `~\.claude\claude-rules\settings.json`, else `%USERPROFILE%\Music\Claude\Projects`, and `<login>` is the GitHub account `gh` is signed in as (`gh api user --jq .login`).

1. **Start from the template:** `New-Project.ps1` next to this file makes `<projects>\<Project Name>` with README, LICENSE, CLAUDE.md, .gitignore and git set up. `-Name Lantern -Description "..."` adds a Windows app (WPF, .NET 10) that builds as it is: warnings are errors, `--selftest`, `--smoke`, and the finished `publish.ps1`. `-NoApp` leaves the app out (script, site, plugin). Fill in every `FILL-IN`. Bringing an existing project in means copying it there (ask before moving or deleting the original) and showing the owner what will go to GitHub before the first push.
2. **Version** in its source, and a build step that refuses archived versions (the `release` skill; the app template has both).
3. **Repo:** `gh repo create <login>/<Project Name> --public` (`--private` when that settings file says `"newRepos": "private"`), unless the owner wants this one private (then add it to the private list in the rules). `.gitignore` built programs and `Versions/`.
4. **README.md** (the template has the layout) in plain language: what it is, how to download it (the Releases page) and how to use it. It ends with this exact section, word for word, "LICENSE" linking to the repo's `LICENSE` file:

   ```markdown
   ## License

   MIT: free for anyone to use, change and share. See [LICENSE](LICENSE).
   ```
5. **LICENSE:** the standard MIT text with "Copyright (c) <year> <login>" (the public GitHub name, never a real name).
6. **Forks** of someone else's open-source project keep that project's licence and copyright notice instead (GlassHouse, forked from ImageGlass, is GPLv3), add a "Copyright (c) <year> <login>" line for the changes, and the README's License section says the same thing in the same plain style. Never use the original project's name or logo as the fork's own.
7. **Needs something installed** (an SDK, Build Tools, Python)? Add it to `claude-rules`' `dependencies.json` in the same change.
8. Commit, push, and publish the first Release.
