import type { EngineInterface, ToolCallInput } from 'claude-code'
import { roleBrief } from './role-guard.ts'
import { setupOf } from './setup.ts'

// --- what house-rules writes into an agent's prompt, so it doesn't depend on the chat remembering to ---

export const laneBrief = (head: string) => `

--- Lane rules (added by house-rules; they win over anything above) ---
You are one of several agents working on this project at the same time, each in its own copy.
1. First run \`git rev-parse HEAD\` in your folder: it must print ${head}. If not, stop and report BLOCKED.
2. Change files only in your own copy. Never touch CHANGELOG.md or the version number, and never push, publish, release or start agents: the main chat does those. If a shared list (a menu, a settings page) only needs a line added, leave it out and report the line.
3. Test only your own piece, on this desktop in the background: off-screen, no focus, no real mouse or keyboard, throwaway files. About 10 minutes of testing in all: decide the few checks that would catch a bug in your change, run each once, and rerun only one that failed, after its fix, three tries per test script at most. Longer only for kill and cancel checks on code you changed that moves, replaces or deletes files. Use the project's shared test helpers (such as tools\\tests\\lib.ps1) if it has them, and wait for a result, never a fixed time. Other lanes and the owner's own copy of the app are running, so at most two app tests run at once on this PC, and yours needs its own instance name and data folder (for example FILEHUB_INSTANCE and FILEHUB_DATA). Start it only with its test flag (--test, else --smoke or --selftest) on every launch, and stop only processes you started, by their process ID. If the app can't run a second copy, check with its self-test only and say so.
4. Build with no warnings and, when you're done, run the project's self-test once. The combined version gets the full check later. If the self-test fails on something you didn't touch, run it once more: other lanes slow the PC down and can trip its time limits.
5. Close everything you started, commit in your copy (one clear message, what changed for the user), and leave nothing uncommitted.
6. Report in under 200 words, starting with PASS, ISSUES or BLOCKED, then the checks that failed, then those that never ran, then: what changed, the proof (build and self-test output lines, what you tried in the app), the full path of your copy, the commit, lines for shared files, and what needs a real mouse or keyboard.`

// The testing steps, for every agent that may change a project with a test list (tools/tests/checks.json).
const READ_ONLY = ['Explore', 'Plan', 'web-fetch', 'claude-code-guide', 'statusline-setup']
const MARK = '--- Testing (added by house-rules) ---'
const slashes = (p: string) => p.replace(/\\+/g, '/').replace(/\/+/g, '/')

/** The Agent call, its prompt ending in what a reviewer or releaser is barred from, and in the testing steps when the project the agent works on has a test list. */
export async function testBrief($: EngineInterface, e: ToolCallInput, home: string | undefined): Promise<ToolCallInput> {
  const ban = roleBrief((e as { description?: string }).description ?? ''), text = (e as { prompt?: string }).prompt ?? ''
  if (ban && !text.includes(ban)) e = { ...e, prompt: `${text}\n\n${ban}` } as ToolCallInput
  const a = e as ToolCallInput & { prompt?: string; subagent_type?: string; isolation?: string }
  const prompt = a.prompt ?? '', lane = a.isolation === 'worktree'
  if (READ_ONLY.includes(a.subagent_type ?? '') || prompt.includes(MARK)) return e
  // The projects the prompt names by path decide; a prompt that names none, and a lane (it works on a copy of this folder): the chat's own.
  const { projects } = await setupOf($, home)
  let folders: string[] = []
  if (home && !lane) {
    const text = slashes(prompt).toLowerCase()
    const names = (await $.fs.list(projects).catch(() => [])).filter(d => d.kind === 'dir').map(d => d.name)
    const escaped = (s: string) => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    folders = names.filter(n => new RegExp(`${escaped(projects.split('/').at(-1)!)}/${escaped(n)}(?![\\w-])`).test(text)).map(n => `${projects}/${n}`)
  }
  if (!folders.length) {
    const cwd = slashes(await $.session.cwd())
    const inside = cwd.toLowerCase().startsWith(`${projects.toLowerCase()}/`) ? cwd.slice(projects.length + 1).split('/')[0] : undefined
    folders = [inside ? `${projects}/${inside}` : cwd]
  }
  const listed = await Promise.all(folders.map(f => $.fs.exists(`${f}/tools/tests/checks.json`).catch(() => false)))
  if (!listed.includes(true)) return e
  const root = (await $.process.hookEnv()).CLAUDE_PLUGIN_ROOT
  const lines = [
    ...(lane ? [] : ['- About 10 minutes of testing in all and three tries per test script, then report.']), // the lane rules already say it
    `- A new or changed check must be proven with \`powershell -NoProfile -ExecutionPolicy Bypass -File "${root}/skills/pc-testing/Run-Tests.ps1" -Project "<folder>" -Prove\`, never by running the old release by hand.`,
    '- Read the house-rules:pc-testing skill before testing an app.',
  ]
  return { ...a, prompt: `${prompt}\n\n${MARK}\n${lines.join('\n')}` } as ToolCallInput
}
