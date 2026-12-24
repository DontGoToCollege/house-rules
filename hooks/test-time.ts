import type { EngineInterface, ToolCallResult } from 'claude-code'

// --- how long a builder tests (owner's rule, 2026-12-24) ------------------------
// About 10 minutes, then it reports. That day two builders spent half their run testing, and one kept writing new tests after being
// told to wrap up. The time inside a subagent's test commands is added up; past the limit its results carry a note, never a block:
// the full safety set for code that moves or deletes files may take longer.
// shortcut: a test sent to the background returns at once, so it isn't counted; read its output's times if agents start doing that.
const LIMIT = 10
export const TESTS = /--(?:test|selftest|smoke)\b|[\\/]tests[\\/][\w-]+\.(?:ps1|py|sh)\b|\b(?:Enter|Invoke)-TestPC\b|sandbox|\.wsb\b|\bscratchpad[\\/][^\s"']*\.ps1\b|\b[A-Z]+_INSTANCE\b|\bPrintWindow\b/i // agents keep their own test scripts in the scratchpad
const spent = new Map<string, { min: number; next: number }>()

export async function testTime($: EngineInterface, e: object, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const { agentId, command } = e as { agentId?: string; command?: string }
  if (!agentId || !TESTS.test(String(command ?? ''))) return run()
  const start = await $.clock.now(), ran = await run()
  const t = spent.get(agentId) ?? { min: 0, next: LIMIT }
  spent.set(agentId, t)
  t.min += (await $.clock.now() - start) / 60_000
  if (t.min < t.next) return ran
  t.next = t.min + LIMIT / 2
  return { ...ran, context: [...(ran.context ?? []), `house-rules: your test commands have taken ${Math.round(t.min)} minutes; the owner's limit for a builder is about ${LIMIT}. Unless this is the full safety set for changed code that moves, replaces or deletes files: write no new tests and start none, except to recheck a fix you just made. Commit, then report what failed first, then what never ran, then what passed.`] }
}
