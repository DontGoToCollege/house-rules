import type { EngineInterface, ToolCallResult } from 'claude-code'
import { HEREDOC } from './test-time.ts'

// --- long build and test output is trimmed before the chat carries it ---
// Only what a build or test command printed, past OVER characters. All of it goes to a file first, named in what's left;
// if that fails, or anything else here does, the result goes through as it was.
const OVER = 6000, FIRST = 8, LAST = 60, WIDE = 400
const FULL = '# full-output:ok'
const BAD = /\berrors?\b|\bfail(?:s|ed|ure|ures)?\b|\bfatal\b|\bbad\b|exception|traceback|panicked|\bnot ok\b|\bFIX\b|CANNOT TEST|never ran|KNOWN ISSUE/i
const WARN = /\bwarn(?:ing)?s?\b/i, ALSO = /\bNOTE\b|\bpassed\b/i
const OLD_MS = 7 * 24 * 3600 * 1000
const HERESTRING = /@(["'])\r?\n[\s\S]*?\r?\n\1@/g
// a quoted string (one word, never a command), a comment, what ends a command, a word
const WORDS = /"((?:[^"\\`]|[\\`][\s\S])*)"|'([^']*)'|(#[^\n]*)|(&&|\|\||[;|\n{}()])|(&|[^\s"';|&{}()]+)/g
// what prints a file, a search or a history: that output is what was asked for
const READERS = /^(?:cat|type|get-content|gc|more|less|grep|egrep|rg|findstr|select-string|sls|sed|awk|jq|diff|strings)$/

function commands(text: string): string[][] {
  const all: string[][] = [[]]
  for (const [, double, single, comment, end, word] of text.replace(HEREDOC, '$3').replace(HERESTRING, ' ').matchAll(WORDS)) {
    if (end) all.push([])
    else if (!comment) all[all.length - 1].push(double ?? single ?? word)
  }
  return all
}

// what one command is: a build or test, something that reads, or neither
function kind(words: string[]): 'build' | 'read' | 'both' | undefined {
  let w = words
  for (;;) {
    if (w[1] === '=') w = w.slice(2)
    else if (/^\$?[\w:]+=/.test(w[0] ?? '')) w = w.slice(w[0].endsWith('=') ? 2 : 1)
    else if (/^(?:&|\.|time|env|nohup|call|exec)$/.test(w[0] ?? '')) w = w.slice(1)
    else if (w[0] === 'timeout') w = w.slice(2)
    else break
  }
  if (!w.length) return undefined
  const [program, a = '', b = ''] = w
  const file = program.split(/[\\/]/).pop()!.toLowerCase(), name = file.replace(/\.(?:exe|cmd)$/, '')
  const verb = w.find((x, i) => i > 0 && !x.startsWith('-') && !/^-c$/i.test(w[i - 1])) ?? '' // git's, past -C <folder>
  if (READERS.test(name) || (name === 'git' && /^(?:log|show|diff|blame|grep|ls-files|cat-file)$/.test(verb)) || (name === 'gh' && (a === 'api' || /^(?:view|list|diff)$/.test(b)))) return 'read'
  if (file === 'run-tests.ps1') return 'read' // its report is short and it keeps its own logs
  // head and tail on a file print it; on a pipe they only shorten what came before
  if (name === 'head' || name === 'tail') {
    const args = w.slice(1).join(' ').replace(/\d*>\s*&\s*\d|\d*>>?\s*[^\s<>]+/g, ' ').split(/\s+/).filter(Boolean)
    if (args.some((x, i) => !/^[-+]/.test(x) && !/^(?:-[nc]|--lines|--bytes)$/.test(args[i - 1] ?? ''))) return 'read'
  }
  if (/^(?:powershell|pwsh|bash|sh|cmd)$/.test(name)) {
    const inline = w.findIndex(x => /^(?:-c|-command|\/c)$/i.test(x))
    if (inline >= 0) return analyse(w.slice(inline + 1).join(' '))
    const at = w.findIndex((x, i) => i > 0 && /\.(?:ps1|sh|cmd|bat)$/i.test(x))
    return at > 0 ? kind(w.slice(at)) : undefined
  }
  const yes = /^(?:publish|build)[\w.-]*\.(?:ps1|sh|cmd|bat)$/.test(file)
    || (/[\\/]tests[\\/][^\\/]+\.(?:ps1|sh|py)$/i.test(program) && file !== 'lib.ps1')
    || (name === 'dotnet' && /^(?:build|publish|test|msbuild|pack)$/i.test(a))
    || /^(?:msbuild|make|ninja|gradle|gradlew|mvn|pytest)$/.test(name)
    || (/^(?:npm|pnpm|yarn)$/.test(name) && /^(?:test|t|build)(?::|$)/.test(/^run(?:-script)?$/.test(a) ? b : a))
    || (name === 'cargo' && /^(?:build|test|check|clippy)$/.test(a))
    || (name === 'go' && /^(?:build|test|vet)$/.test(a))
    || (name === 'node' && (w.includes('--test') || /(?:selftest|run-tests|^test|^build|\.test\.)[\w.-]*$/i.test(w.slice(1).find(x => !x.startsWith('-'))?.split(/[\\/]/).pop() ?? '')))
    || (/^(?:python3?|py)$/.test(name) && (/^(?:pytest|unittest)$/.test(b) && a === '-m' || /[\\/]tests[\\/]/.test(a)))
    // the app's own check; only on a program, so `echo --smoke` isn't one
    || (w.some(x => x === '--selftest' || x === '--smoke') && (/[\\/]|\.(?:exe|dll)$|^\$/i.test(program) || name === 'dotnet'))
  return yes ? 'build' : undefined
}

function analyse(command: string) {
  const found = commands(command).map(kind)
  const build = found.some(k => k === 'build' || k === 'both'), read = found.some(k => k === 'read' || k === 'both')
  return build && read ? 'both' : build ? 'build' : read ? 'read' : undefined
}

/** Whether a command's output is a build's or a test's alone. */
export const isBuild = (command: string) => analyse(command) === 'build'

/** The first and last lines and those that report something, or nothing when that wouldn't be shorter. */
export function trim(text: string, saved: string): string | undefined {
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/)
  const keep = new Set<number>()
  lines.forEach((_, i) => { if (i < FIRST || i >= lines.length - LAST) keep.add(i) })
  let cut = 0
  // errors, then warnings, then the rest of what reports; only the first two are counted when cut
  const tiers = [{ re: BAD, cap: 80, counted: true }, { re: WARN, cap: 30, counted: true }, { re: ALSO, cap: 30, counted: false }]
  lines.forEach((l, i) => {
    const tier = keep.has(i) ? undefined : tiers.find(t => t.re.test(l))
    if (!tier) return
    if (tier.cap-- > 0) keep.add(i); else if (tier.counted) cut++
  })
  const out: string[] = []
  let next = 0
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i > next) out.push(`[... ${i - next} lines left out]`)
    out.push(lines[i].length > WIDE ? `${lines[i].slice(0, WIDE)} [... line cut]` : lines[i])
    next = i + 1
  }
  // a failed command's text reaches us with the engine's own cut already made: don't call that all of it
  const had = /\.\.\. \[\d+ characters truncated\] \.\.\./.test(text) ? 'What the engine left of it (it had cut the middle before house-rules saw it)' : 'All of it'
  const short = [
    `[house-rules trimmed this build/test output (${lines.length} lines). ${had} is in ${saved} : search that rather than run again. \`${FULL}\` in a command skips trimming.]`,
    ...out,
    ...(cut ? [`[${cut} more error/warning lines are only in the file]`] : []),
  ].join('\n')
  return short.length < text.length ? short : undefined
}

let temp: string | undefined, swept = false

// saved outputs don't pile up: the session's first trim drops those over a week old
async function sweep($: EngineInterface, dir: string) {
  const before = Date.now() - OLD_MS // file times are the wall clock's
  for (const f of await $.fs.list(dir))
    if (f.kind === 'file' && f.name.endsWith('.txt') && f.mtimeMs < before) await $.fs.remove(`${dir}/${f.name}`).catch(() => {})
}

export async function trimOutput($: EngineInterface, e: object, ran: ToolCallResult): Promise<ToolCallResult> {
  try {
    const { command: raw, run_in_background, tool_use_id } = e as { command?: unknown; run_in_background?: unknown; tool_use_id?: string }
    const command = String(raw ?? '')
    if (ran.deny !== undefined || run_in_background || command.includes(FULL) || !isBuild(command)) return ran
    // an errored call's result is the text the model reads; an answered one's is the tool's record
    const record = ran.isError ? undefined : ran.result as { stdout?: string; stderr?: string; isImage?: boolean; backgroundTaskId?: string; persistedOutputPath?: string }
    // one the engine already saved to a file shows only a preview: nothing to trim
    if (!ran.isError && (!record || record.isImage || record.backgroundTaskId || record.persistedOutputPath)) return ran
    const text = record ? [record.stdout, record.stderr].filter(Boolean).join('\n') : String(ran.text ?? ran.result ?? '')
    if (text.length <= OVER) return ran
    temp ??= (await $.process.run(['cmd', '/c', 'echo %TEMP%'])).stdout.trim().replace(/\\/g, '/') || undefined
    if (!temp) return ran
    const saved = `${temp}/house-rules-output/${String(tool_use_id ?? await $.clock.now()).replace(/\W/g, '')}.txt`
    const short = trim(text, saved)
    if (!short) return ran
    await $.fs.write(saved, text)
    if (!swept) { swept = true; void sweep($, `${temp}/house-rules-output`).catch(() => {}) } // not waited for
    // our own answer, without core's ref and text: those stand for the untrimmed messages
    const context = ran.context ? { context: ran.context } : {}
    return (record
      ? { result: { ...record, stdout: short, stderr: '' }, ...context }
      : { isError: true, result: short, text: short, ...context }) as ToolCallResult
  } catch {
    return ran
  }
}
