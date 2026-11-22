# house-rules: notes for Claude

- The plugin's hooks are one module, `hooks/register.ts`; check it with `claude plugin validate .` before a release. Helpers that take `$` must be top-level functions (validate refuses `$` passed to closures).
- Raise `version` in `.claude-plugin/plugin.json` for every change: installed copies only update when it changes. Tag and release `v<version>` (no build files).
- Skill descriptions load in every chat: keep each one a single short sentence.
- Its own files must pass its push check: no personal paths (write `%USERPROFILE%` or `~`).
