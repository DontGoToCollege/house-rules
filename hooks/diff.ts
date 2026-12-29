// --- reading `git diff -U0`, and telling a version bump from a change ---
import type { EngineInterface } from 'claude-code'

export type Hunk = { start: number; end: number; hash: string }
export type Dirty = Map<string, { hash: string; hunks: (Hunk & { text: string })[] }>

export function fnv(s: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16)
}

// `git diff -U0` → per file, its hunks: new-side lines, the +/- text and its hash (line numbers left out, so a hunk keeps its hash when lines above it move).
export function parseDiff(diff: string) {
  const files = new Map<string, (Hunk & { text: string })[]>()
  let from = '', file = '', hunk: (Hunk & { text: string }) | undefined
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) { hunk = undefined; continue }
    if (!hunk && line.startsWith('--- ')) { from = line.slice(4).replace(/^a\//, ''); continue }
    if (!hunk && line.startsWith('+++ ')) { file = line === '+++ /dev/null' ? from : line.slice(6); files.set(file, []); continue }
    const m = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
    if (m) {
      const c = Math.max(1, Number(m[1])), d = m[2] === undefined ? 1 : Number(m[2])
      hunk = { start: c, end: d ? c + d - 1 : c, hash: '', text: '' }
      files.get(file)?.push(hunk)
    } else if (hunk && (line[0] === '+' || line[0] === '-')) hunk.text += line + '\n'
  }
  for (const hunks of files.values()) for (const h of hunks) h.hash = fnv(h.text)
  return files
}

const CHANGELOG = /(^|\/)changelog(\.md|\.txt)?$/i
// a whole line that only says the version (as in Run-Tests.ps1): a dependency's version isn't one
const VERSION = /^(<(Assembly|File|Informational)?Version>[\d.]+<\/\w+>|"version"\s*:\s*"[\d.]+",?|<assemblyIdentity version="[\d.]+"[^<>]*\/>|(\w+ )*(APP_?)?VERSION\s*=\s*["'][\d.]+["'];?)$/i
function isBump(h: { text: string }) {
  const side = (sign: string) => h.text.split('\n').filter(l => l[0] === sign).map(l => l.slice(1).trim())
  const old = side('-'), put = side('+'), plain = (l: string) => l.replace(/\d+(\.\d+)+/g, '#')
  return old.length === put.length && put.every((l, i) => VERSION.test(l) && plain(l) === plain(old[i]))
}

/**
 * True only when everything an agent changed is a version number or the changelog, so there's nothing for a joint review to read.
 * `before`: the dirty files at its start; `since`: the diff from the commit it started on to the files now, committed or not;
 * `edited`: the files it wrote to, in lower case. Every file that changed meanwhile counts, as a script needn't name what it
 * changes. False whenever that can't be told.
 */
export async function bumpOnly($: EngineInterface, top: string, before: Dirty, since: string | undefined, now: Dirty, edited: string[]) {
  // a binary file has no lines to compare, and past 4 MiB the engine cuts the output: files would be missing
  if (since === undefined || since.length > 1e6 || /^Binary files /m.test(since)) return false
  const diff = parseDiff(since)
  const files = [...new Set([...diff.keys(), ...before.keys(), ...now.keys()])]
  if (edited.some(p => !CHANGELOG.test(p) && !files.some(f => f.toLowerCase() === p))) return false // an ignored file, or one left as it was
  for (const f of files) {
    if (CHANGELOG.test(f)) continue
    const was = before.get(f), hunks = diff.get(f)
    if (was && !was.hunks.some(h => h.text)) { // new or binary at its start: only size and time say whether it changed
      const s = await $.fs.stat(`${top}/${f}`).catch(() => undefined)
      if (was.hash !== (s ? `${s.size}:${s.mtimeMs}` : 'gone')) return false
      continue
    }
    if (!hunks) { if (was || now.has(f)) return false; continue } // taken back, or new
    const had = new Set(was?.hunks.map(h => h.hash)), has = new Set(hunks.map(h => h.hash))
    const changed = [...hunks.filter(h => !had.has(h.hash)), ...(was?.hunks ?? []).filter(h => !has.has(h.hash))]
    if (!hunks.length || !changed.every(isBump)) return false
    // <Version> on its own line can also be a package's, where packages are written over several lines
    if (/(proj|\.props|\.targets)$/i.test(f) && changed.some(h => h.text.includes('<Version>'))
      && /<PackageReference\b[^>]*(?<!\/)>/i.test(String(await $.fs.read(`${top}/${f}`).catch(() => '')))) return false
  }
  return true
}
