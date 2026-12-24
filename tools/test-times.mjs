// How long did builders test? Per day, from the subagents' transcripts on this computer: did the testing limit help?
//     node tools/test-times.mjs [project, default FileHub] [first day, default 2026-12-19]
// A builder is a subagent that changed files (or built, in a swarm many edit through the shell) and ran at least one test. Its time in test commands is counted with the same pattern as the
// live limit (hooks/test-time.ts); its thinking between tests isn't, so the real share is higher.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { TESTS } from '../hooks/test-time.ts'

const [project = 'FileHub', from = '2026-12-19'] = process.argv.slice(2)
const root = join(homedir(), '.claude', 'projects')
const day = t => new Date(t).toLocaleDateString('sv')
const middle = a => a.sort((x, y) => x - y)[a.length >> 1] ?? 0
const days = {}
for (const dir of readdirSync(root).filter(d => d.includes('Claude-Projects')))
  for (const f of readdirSync(join(root, dir), { recursive: true }).filter(f => /subagents[\\/]agent-[^\\/]+\.jsonl$/.test(f))) {
    const path = join(root, dir, f)
    if (day(statSync(path).mtimeMs) < from) continue
    const text = readFileSync(path, 'utf8')
    if (!text.includes(`Projects\\\\${project}`) && !text.includes(`Projects/${project}`)) continue
    let first, last, changed = 0, tests = 0, ms = 0
    const running = new Map(), seen = new Map()
    let again = 0
    for (const line of text.split('\n')) {
      let o; try { o = JSON.parse(line) } catch { continue }
      if (!o.timestamp) continue
      const t = Date.parse(o.timestamp); first ??= t; last = t
      for (const b of Array.isArray(o.message?.content) ? o.message.content : []) {
        if (b.type === 'tool_use') {
          if (/^(Edit|Write)$/.test(b.name)) changed++
          const command = b.input?.command
          if (/\bdotnet(\.exe)?["']? (build|publish)\b|\bgit commit\b/.test(command ?? '')) changed++
          if (command && TESTS.test(command)) { running.set(b.id, t); tests++; if (seen.has(command)) again++; seen.set(command, 1) }
        } else if (b.type === 'tool_result' && running.has(b.tool_use_id)) { ms += t - running.get(b.tool_use_id); running.delete(b.tool_use_id) }
      }
    }
    if (changed && tests && day(first) >= from) (days[day(first)] ??= []).push({ run: (last - first) / 6e4, test: ms / 6e4, tests, again })
  }
const sum = (a, k) => a.reduce((n, x) => n + x[k], 0)
console.table(Object.fromEntries(Object.entries(days).sort().map(([d, a]) => [d, {
  builders: a.length, 'test min, middle one': +middle(a.map(x => x.test)).toFixed(1), 'longest': +Math.max(...a.map(x => x.test)).toFixed(1),
  'past 10 min': a.filter(x => x.test > 10).length, 'share of run': Math.round(100 * sum(a, 'test') / sum(a, 'run')) + '%', 'exact repeats': Math.round(100 * sum(a, 'again') / sum(a, 'tests')) + '%' }])))
