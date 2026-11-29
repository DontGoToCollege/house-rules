# house-rules: notes for Claude

- The plugin's hooks are one module, `hooks/register.ts`; check it with `claude plugin validate .` before a release. Helpers that take `$` must be top-level functions (validate refuses `$` passed to closures).
- Raise `version` in `.claude-plugin/plugin.json` for every change: installed copies only update when it changes. Tag and release `v<version>` (no build files).
- Skill descriptions load in every chat: keep each one a single short sentence.
- Its own files must pass its push check: no personal paths (write `%USERPROFILE%` or `~`).
- Chat sync: `hooks/Sync-ClaudeChats.ps1` (also run at sign-in by claude-rules' `Get-ClaudeRules.ps1`, which finds it through `installed_plugins.json`). Test it against a local bare repo with `-Projects/-Chats/-Repo/-Remote`, never the real chat folders. Its last result is in `~\.claude\claude-chats.log`. A helper there must not be named after a program it calls (a `Git` function shadowed `git` and recursed).
