import type { EngineInterface, ToolCallResult } from 'claude-code'

// --- how long a builder tests (owner's rule, 2026-12-24; a real stop since 2026-12-27) ---
// About 10 minutes, then it reports: as a mere note, 10 of 18 builders went past it in one night. The time in a subagent's test commands
// is added up, those in the background too; past the limit the next test is refused. So is a test script that failed three times: broken
// scripts were mended over and over. Both start afresh when the chat sends the agent on. Only the time has a way out: the safety set for
// code that moves, replaces or deletes files may take longer.
// shortcut: waiting for one of the two turns on this PC counts as testing; leave it out if builders are stopped for that.
const LIMIT = 10, TRIES = 3
const SAFETY = 'tests:files-at-risk'
export const TESTS = /--(?:test|selftest|smoke)\b|[\\/]tests[\\/][\w-]+\.(?:ps1|py|sh)\b|\b(?:Enter|Invoke)-TestPC\b|sandbox|\.wsb\b|\bscratchpad[\\/][^\s"']*\.ps1\b|\b[A-Z]+_INSTANCE\b|\bPrintWindow\b/i // agents keep their own test scripts in the scratchpad
const OUTPUT = /Output is being written to: (.+?\.output)/, ENDED = /\[(?:exited with code -?\d+|killed)\]\s*$/
const FAILED = /^\s*(?:FAIL(?:ED)?\b|NEVER RAN\b|CANNOT TEST\b)|\b[1-9]\d* (?:bad|failed)\b|\[exited with code -?[1-9]\d*\]/m
// what really starts a test, not a command that reads, edits or commits one, or closes the test copy
export const HEREDOC = /<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g
const READS = /^\s*(?:git|gh|cat|sed|perl|grep|rg|head|tail|wc|ls|cp|mv|rm|echo|diff|Get-Content|gc|Select-String|Set-Content|Copy-Item|Remove-Item|Get-ChildItem)\b/i
const SCRIPT = /(?:&\s*|-File[\s'",]+|\b(?:bash|sh|python3?|py)\s+|^\s*(?=\S+$|[^\s"']+\.(?:ps1|py|sh)))["']?(?:[^"'\n|;]*?[\\/](?:tests|scratchpad)|\$\{?\w+\}?)[\\/](?:[^\s"']*[\\/])?([\w-]+\.(?:ps1|py|sh))\b/i
const STARTS = /\s["']?--(?:test|selftest|smoke)\b|\b(?:Enter|Invoke)-TestPC\b|\bStart-TestApp\b|\.wsb\b/i

type Agent = { spans: [number, number][]; next: number; fails: Map<string, number>; jobs: { file: string; start: number; scripts: string[] }[] }
const agents = new Map<string, Agent>()

/** The test scripts a command runs, and whether it runs a test at all. */
export function testsIn(command: string): { runs: boolean; scripts: string[] } {
  const parts = command.replace(HEREDOC, '$3').split(/\n|;|&&|\|\|/).filter(p => !READS.test(p) && !/--exit\b/.test(p))
  const scripts = parts.flatMap(p => p.match(SCRIPT)?.[1] ?? []).filter(s => s.toLowerCase() !== 'lib.ps1')
  return { runs: scripts.length > 0 || parts.some(p => STARTS.test(p)), scripts: [...new Set(scripts)] }
}

/** The chat gave this agent (more) work. A notice that a background command ended isn't that. */
export function testTurn(agentId: string | undefined, text: string) {
  if (agentId && !/SYSTEM NOTIFICATION|<task-notification>/.test(text)) agents.delete(agentId)
}

// two tests side by side are one stretch of time
function minutes(spans: [number, number][]) {
  let sum = 0, until = -Infinity
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) { sum += Math.max(0, to - Math.max(from, until)); until = Math.max(until, to) }
  return sum / 60_000
}

export async function testTime($: EngineInterface, e: object, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const { agentId, command: raw } = e as { agentId?: string; command?: string }, command = String(raw ?? '')
  if (!agentId || !TESTS.test(command)) return run()
  const a = agents.get(agentId) ?? { spans: [], next: LIMIT, fails: new Map(), jobs: [] }
  agents.set(agentId, a)
  const tally = (scripts: string[], bad: boolean) => { for (const s of scripts) a.fails.set(s, bad ? (a.fails.get(s) ?? 0) + 1 : 0) }
  const now = await $.clock.now(), running: [number, number][] = []
  for (const job of [...a.jobs]) {
    const text = await $.fs.read(job.file).catch(() => '[killed]')
    if (!ENDED.test(text)) { running.push([job.start, now]); continue }
    const age = Date.now() - ((await $.fs.stat(job.file).catch(() => undefined))?.mtimeMs ?? Date.now())
    a.spans.push([job.start, Math.max(job.start, now - age)]); a.jobs.splice(a.jobs.indexOf(job), 1); tally(job.scripts, FAILED.test(text))
  }
  const { runs, scripts } = testsIn(command), spent = minutes([...a.spans, ...running])
  const report = 'Commit what works, close what you started (--exit, Exit-TestPC), and report to the chat: what failed first, then what never ran, then what passed.'
  if (runs) {
    const tired = scripts.find(s => (a.fails.get(s) ?? 0) >= TRIES)
    if (tired) return { deny: `house-rules: ${tired} has failed ${TRIES} times, and that's the owner's limit for one test script. Don't mend it further or copy it under another name. Say in your report whether the script or the app is at fault, as far as you know. ${report}` } as ToolCallResult
    if (spent >= LIMIT && !command.includes(SAFETY)) return { deny: `house-rules: your tests have taken ${Math.round(spent)} minutes, and the owner's limit for a builder is ${LIMIT}. ${report} Only the safety set for code you changed that moves, replaces or deletes the owner's files may go on: add \`# ${SAFETY}\` and name that code in your report.` } as ToolCallResult
  }
  const ran = await run(), end = await $.clock.now()
  const said = JSON.stringify(ran), file = said.match(OUTPUT)?.[1].replace(/\\+/g, '/')
  if (file) { if (runs) a.jobs.push({ file, start: now, scripts }); return ran }
  a.spans.push([now, end])
  if (runs) tally(scripts, !!(ran as { isError?: boolean }).isError || FAILED.test(said.replace(/\\r|(?<!\\)"/g, '').replace(/\\n/g, '\n').replace(/^\{\w+:/, '')))
  const total = minutes(a.spans)
  if (total < a.next) return ran
  a.next = total + LIMIT / 2
  return { ...ran, context: [...(ran.context ?? []), `house-rules: your test commands have taken ${Math.round(total)} minutes; the owner's limit for a builder is ${LIMIT}, so the next test is refused. ${report}`] }
}
