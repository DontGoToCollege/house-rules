import type { EngineInterface } from 'claude-code'

// --- a release has to pass the shared check (owner's go-ahead, 2026-12-22) ---
// skills/release/Check-Project.ps1 holds the rules a script can check, for every project, plus the project's own .claude/checks.json.
// It lives in this plugin rather than in each publish.ps1, so one change reaches every project, old ones included.
const SKIP = 'project-check:owner-skipped'
const TRY_OUT = /publish\.ps1\b[^;&|\n]*\s-Test\b/i // a test build is archived nowhere and released to nobody
const ELSEWHERE = /([A-Za-z]:[\\/][^"';&|\n]*?)[\\/]publish\.ps1\b/i // publish.ps1 run by its full path: that folder's project

export async function projectGate($: EngineInterface, command: string, dir: string): Promise<{ deny: string } | { context: string } | undefined> {
  if (TRY_OUT.test(command) || command.includes(SKIP)) return undefined
  const script = `${(await $.process.hookEnv()).CLAUDE_PLUGIN_ROOT}/skills/release/Check-Project.ps1`
  const r = await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Project', command.match(ELSEWHERE)?.[1] ?? dir], { timeoutMs: 60000 }).catch(err => ({ exitCode: 2, stdout: String(err).slice(0, 200) }))
  const lines = r.stdout.trim().split('\n')
  if (r.exitCode === 0) {
    const notes = lines.filter(l => l.startsWith('NOTE '))
    if (!notes.length) return undefined
    return { context: [`house-rules: the project check passed, with ${notes.length} warning(s) that don't hold a release up. Nothing to do now; when work next touches one of these, fix it first, in a commit of its own.`, ...notes.slice(0, 12), ...(notes.length > 12 ? [`(and ${notes.length - 12} more: run ${script})`] : [])].join('\n') }
  }
  return { deny: [
    r.exitCode === 1 ? 'house-rules stopped this release: the project breaks rules a script can check.' : `house-rules stopped this release: the project check couldn't run.`,
    lines.slice(0, 40).join('\n'),
    `Fix each FIX line (NOTE lines can wait), in a commit of its own if it isn't part of this task, then run the same command again. To check first: ${script}. Never weaken a rule to get past it. Only if the owner says to release anyway, add \`# ${SKIP}\`.`,
  ].join('\n') }
}
