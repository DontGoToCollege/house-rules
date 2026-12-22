import type { EngineInterface } from 'claude-code'

// git's time for a list of fixed strings (-F -f) grows much faster than the list: 300 names took 4 s in FileHub, 1,762 ran into the
// time limit and stopped a release (2026-12-22). One pattern "a|b|c" takes a tenth of a second for the same hits.
// In batches: git refuses a very long pattern, and the engine keeps only the first 4 MB of output.
const BATCH = 4000 // characters of names

// Each identifier → the files (working tree, tracked and new) it sits in.
export async function idFiles($: EngineInterface, top: string, ids: string[]) {
  const where = new Map<string, Set<string>>()
  const names = [...ids].sort((a, b) => b.length - a.length) // the first match wins, so Foo.Bar has to come before Foo
    .map(id => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  while (names.length) {
    const batch = [names.shift()!]
    for (let size = batch[0]!.length; names.length && size + names[0]!.length < BATCH; size += names[0]!.length, batch.push(names.shift()!));
    const r = await $.process.run(['git', '-c', 'core.quotePath=false', 'grep', '--untracked', '-I', '-o', '-P', '-f', '-'], { cwd: top, stdin: `(?<!\\w)(?:${batch.join('|')})(?!\\w)\n`, timeoutMs: 20000 })
    if (r.exitCode > 1) throw new Error(`git grep in ${top} failed: ${r.stderr.trim().slice(-120)}`)
    for (const line of r.stdout.split('\n')) {
      const i = line.lastIndexOf(':')
      if (i > 0) { const id = line.slice(i + 1).trim(); (where.get(id) ?? where.set(id, new Set()).get(id)!).add(line.slice(0, i)) }
    }
  }
  return where
}
