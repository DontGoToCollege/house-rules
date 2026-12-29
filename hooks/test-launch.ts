import type { EngineInterface } from 'claude-code'

// --- a test copy of any project's app starts in its test mode (owner's rule, 2026-12-22) ---
// Two agents' FileHub copies ran without --test: they removed the owner's sign-in task, put their own folder on PATH and took the focus.
// A launch counts when it's a build output, an agent's copy, a temp or archived copy, or anything an agent starts. The app the owner
// uses (at the project's root) stays startable from the main chat, for releases.
// shortcut: reads the command and the scripts it names, not what a program starts by itself; an app that sees it runs from a build folder covers that.
// What can only run inside a test PC (Start-TestApp, a block written after Invoke-TestPC) isn't a launch here (guest-spans.ps1).
const GUEST = /\b(Invoke-TestPC|Start-TestApp)\b/i
// text that could make those names mean something on this computer: then nothing is left out
const REDEFINED = /\b(function|filter)\s+(\w+:)?(Invoke-TestPC|Start-TestApp)\b|\b(Set-Alias|New-Alias|sal|nal)\b|\b(function|alias):/i
const OK = 'test-launch:ok'
const LAUNCHES = /\.exe\b|\bdotnet\s+run\b|\.(ps1|cmd|bat|sh|py|mjs|js)\b/i
const BUILT = /\/\.claude\/worktrees\/|\/bin\/([^/]+\/)?(debug|release)\/|\/(dist|publish)\/|\/target\/([^/]+\/)?(debug|release)\/|\/versions\/archive\/|\/(temp|tmp|scratchpad)\//i
const BUILD_WORDS = /\bbin\b|\bdist\b|worktrees|debug|release|scratchpad|temp/i
const SHELLS = /(^|\/)(cmd|powershell|pwsh|bash|sh|conhost|wscript|cscript|explorer|dotnet|git|gh|node|python)\.exe$/i
const EXE = /(["'`])([^"'`\n]*?\.exe)(?=["'`\s]|$)|([^\s"'`,;|(){}=]+\.exe)(?![\w.])/gi
// what starts a program, anywhere in a statement
const STARTER = /(?:^|[\s=({"'])&\s*(?=["'(\w$./])|\b(?:Start-Process\b|saps\b|Start-TestApp\b|ProcessStartInfo\b|nohup\b|setsid\b|exec\b|FileName\s*=|CommandLine\s*=|Process\]::Start\b)|\bcmd(?:\.exe)?["']?\s+\/c|(?:^|\s)start\s/i
// or the program is the statement's first word, after any NAME=value
const FIRST = /^[\s({]*(?:(?:set\s+)?\w+=(?:"[^"]*"|'[^']*'|[^\s"'()]*)\s+)*(?:(?:timeout|time|env)\s+(?:\d\S*\s+)?)?(?=\/?"[^"\n]*\.exe\/?"|'[^'\n]*\.exe'|[^\s"'`=(]+\.exe(?:["'\s)]|$))/i
const RUN = /(?:^|[({&|]|\btimeout\s+\S+)\s*(?:\w+=\S+\s+)*["']?[^\s"']*\bdotnet(?:\.exe)?["']?\s+run\b/i
const HANDED = /^[\s"'(]*(?:-FilePath\s+)?["']?\$\{?\w+\}?["']?(?=[\s),]|$)/ // a program named by a variable nothing in the text sets
// a script that is run (by an interpreter, & or . or as the first word), not one that is read or edited
const SCRIPT = /(?:^|[\n;({&|])[ \t]*(?:(?:timeout\s+\S+\s+)?["']?(?:[^\s"']*\/)?(?:powershell|pwsh|bash|sh|cmd)(?:\.exe)?["']?\s[^|;&\n]*?|[&.][ \t]+|[^;&\n]*?\s-File[\s'",]+|[^;&\n]*?-File[\s'",]+)?(?:["']([^"'\n]+\.(?:ps1|cmd|bat|sh))["']|([^\s"'`;|&()=]+\.(?:ps1|cmd|bat|sh))(?![\w.]))/gi
const OWN_SCRIPTS = /(^|\/)(publish|join-lanes|check-project|run-tests|get-swarmplan|new-project)\.ps1$|\/\.claude\/plugins\/|\/node_modules\//i
const TEST_LIST = /run-tests\.ps1\b[^\n;&|]*?-Project[\s:]+(?:"([^"]+)"|'([^']+)'|([^\s"';&|]+))/i // runs what the project's tools/tests/checks.json says
const HEREDOC = /<<-?\s*(["']?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\s|$)/g

const slashes = (s: string) => s.replace(/[`\\]\r?\n\s*/g, ' ').replace(/\\/g, '/').replace(/([^:/])\/{2,}/g, '$1/').replace(/(^|[\s"'=(])\/([a-zA-Z])\//g, '$1$2:/')
const absolute = (p: string) => /^([a-zA-Z]:|\/\/)/.test(p)
const plain = (name: string) => name.toLowerCase().replace(/[ .-]/g, '')
const flagged = (text: string, modes: string[]) => modes.some(m => new RegExp(`(^|[\\s"'=,(\`])${m}(?![\\w-])`, 'i').test(text))

// Text only being written to a file isn't run, unless this same command goes on to use that file.
const withoutWritten = (s: string) => s.replace(HEREDOC, (all, _quote, _end, rest, body, at) => {
  const line = s.slice(s.lastIndexOf('\n', at) + 1, at) + rest
  const file = line.match(/>\s*["']?[^\s"']*?([\w.-]+)["']?\s*$/)?.[1]
  return file && (!/\.(ps1|cmd|bat|sh)$/i.test(file) || s.split(file).length === 2) ? '<<written' : all
})

// A variable's value as a launch would see it: a path that was found or joined becomes that path.
function pathOf(value: string) {
  if (/^["'][^"']*["']$|^\S+$/.test(value) || !/^[$(]|^(Join-Path|Resolve-Path|Get-ChildItem|Get-Item|gci|ls)\b/i.test(value)) return value
  const exe = [...value.matchAll(EXE)].map(m => m[2] ?? m[3]).at(-1)
  if (!exe) return value
  return BUILT.test(`/${exe}`) || !BUILD_WORDS.test(value) ? `"${exe}"` : `"//found/bin/Debug/${exe.split('/').at(-1)}"`
}

// $name / @name / ${name} replaced by what the text sets it to, a few levels deep
function filledIn(text: string) {
  const set = new Map<string, string>()
  for (const m of text.matchAll(/\$(\w+)\s*=(?!=)\s*([^\n;]+)/g)) set.set(m[1].toLowerCase(), pathOf(m[2].trim()))
  for (const m of text.matchAll(/(?:^|[\n;&|]|\bexport)\s*(\w+)=(\$\([^\n]*\)|"[^"\n]*"|'[^'\n]*'|[^\s;&|]+)/g)) set.set(m[1].toLowerCase(), pathOf(m[2]))
  let out = text
  for (let i = 0; i < 4; i++) out = out.replace(/(["']?)[$@]\{?(\w+)\}?(?!\s*=(?!=))/g, (all, quote, name) => {
    const v = set.get(name.toLowerCase())
    // what a launch returned ($p = Start-Process ...) isn't a path
    if (v === undefined || v.length > 2000 || /^\(*(&|Start-Process|Invoke-|\[)/i.test(v)) return all
    const quoted = /^(["'])([^"']*)\1$/.exec(v)
    return quote + (quoted && (quote || !/\s/.test(v)) ? quoted[2] : v)
  })
  return out
}

/** The programs a command (or script) starts, each with its statement after filling in variables. `handed`: the program a script gets as an argument. */
export function launches(text: string, handed?: string): { exe: string; statement: string }[] {
  const found: { exe: string; statement: string }[] = []
  for (const statement of filledIn(slashes(withoutWritten(text))).split(/\n|;|&&|\|\|/)) {
    if (RUN.test(statement)) { found.push({ exe: 'dotnet run', statement }); continue }
    const starter = statement.match(STARTER), first = statement.match(FIRST)
    const from = first ? first.index! + first[0].length : starter ? starter.index! + starter[0].length : -1
    if (handed && (from >= 0 ? HANDED.test(statement.slice(from)) : /^\s*"?\$\{?\w+\}?"?\s+["'$-]/.test(statement))) { found.push({ exe: handed, statement }); continue }
    if (from < 0) continue
    // one step back takes in the opening quote of a path with spaces
    const rest = statement.slice(Math.max(0, from - 1))
    const m = [...rest.matchAll(EXE)].find(m => !SHELLS.test(m[2] ?? m[3]))
    // a script named first is what runs, and gets the program as an argument: the script itself is read (testLaunch)
    if (m && !/\.(ps1|cmd|bat|sh|py|mjs|js)\b/i.test(rest.slice(0, m.index))) found.push({ exe: (m[2] ?? m[3]).replace(/^\/(?=[a-zA-Z]:)/, '').trim(), statement })
  }
  return found
}

/** PowerShell text without what can only run inside a test PC. Anything going wrong leaves it whole. */
async function hostPart($: EngineInterface, text: string) {
  if (!GUEST.test(text)) return text
  text = text.replace(/^\uFEFF/, '') // PowerShell would read a byte-order mark as part of the first word
  const ascii = JSON.stringify(text).replace(/[\u007f-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  try {
    const script = `${(await $.process.hookEnv()).CLAUDE_PLUGIN_ROOT}/hooks/guest-spans.ps1`
    const r = await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { stdin: ascii, timeoutMs: 20000 })
    if (r.exitCode !== 0) return text
    let out = text, from = text.length
    for (const [start, end, standIn] of (JSON.parse(r.stdout) as [number, number, string][]).sort((a, b) => b[0] - a[0])) {
      if (end > from) continue // inside a block that is left out anyway
      out = out.slice(0, start) + standIn + out.slice(end)
      from = start
    }
    return out
  } catch { return text }
}

const why = (app: string, modes: string[], agent: boolean) => [
  `house-rules blocked this: it starts ${app} outside its test mode. A copy started like that acts as the owner's real app: FileHub copies removed the sign-in task, changed PATH and took the focus this way (2026-12-22).`,
  `To drive it inside a test PC instead, use Start-TestApp or write the launch inside \`Invoke-TestPC { ... }\`, in the PowerShell tool or a .ps1.`,
  modes.length ? `Put ${modes.join(' or ')} on that launch, written out in the same statement, and on every later one, the ones that only send a command to a running copy included. Give the copy its own instance name and data folder too (pc-testing skill, "Background test mode").`
    : `${app} has no test mode yet. Give it one first (pc-testing skill, "Background test mode"): no sign-in, PATH, registry, hotkey, hook or tray changes, its own instance name and data folder, and no focus.`,
  agent ? `Agents never start the owner's own copy. If the app can't be tested this way, leave that check out and report it.`
    : `Only when you've checked in its source that this launch changes nothing of the owner's (or it's the owner's own copy being started again for them), add \`# ${OK}\`.`,
].join(' ')

/** Why a shell command may not run: it starts a test copy of one of the owner's apps without that app's test flag. */
export async function testLaunch($: EngineInterface, command: string, cwd: string, projects: string, agent: boolean, powershell = false, guest = true): Promise<string | undefined> {
  if (!LAUNCHES.test(command) || (!agent && command.includes(OK))) return undefined
  const list = command.match(TEST_LIST)
  if (list && !/\s-(List|Gate)\b/i.test(command)) {
    const project = slashes(list[1] ?? list[2] ?? list[3])
    const { checks = [] } = JSON.parse(String(await $.fs.read(`${project}/tools/tests/checks.json`).catch(() => '{}')).replace(/^\uFEFF/, '')) as { checks?: { name: string; run: string | string[]; bad?: string | string[]; good?: string | string[] }[] }
    for (const c of checks) {
      const no = await testLaunch($, [c.run, c.bad ?? [], c.good ?? []].flat().join('\n'), project, projects, true, true)
      if (no) return `The check "${c.name}" in ${project}/tools/tests/checks.json: ${no}`
    }
  }
  if (REDEFINED.test(command)) guest = false
  const here = guest && powershell ? await hostPart($, command) : command
  const text = filledIn(slashes(withoutWritten(command)))
  const cd = [...text.matchAll(/(?:^|&&|;|\n)\s*(?:cd|Set-Location|sl|pushd)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g)].at(-1)
  const into = cd ? cd[1] ?? cd[2] ?? cd[3] : ''
  const base = into.includes('$') ? '' : (absolute(into) ? into : `${slashes(cwd)}/${into}`).replace(/\/+$/, '')
  const full = (p: string) => absolute(p) ? p : `${base}/${p.replace(/^(\.\/)+/, '')}`
  const names = (await $.fs.list(projects).catch(() => [])).filter(d => d.kind === 'dir').map(d => d.name)

  const starts = launches(here).map(l => ({ ...l, all: l.statement }))
  // its arguments are set in a statement of their own
  if (/ProcessStartInfo|FileName\s*=/i.test(here)) for (const s of starts) s.all = text
  // the scripts it runs, and the ones those run
  const queue = [{ text: here === command ? text : filledIn(slashes(withoutWritten(here))), passed: command, at: '' }]
  for (let n = 0; n < queue.length && n < 20; n++) {
    const run = queue[n]
    const handed = [...run.text.matchAll(EXE)].map(m => m[2] ?? m[3]).find(x => !SHELLS.test(x))
    for (const m of run.text.matchAll(SCRIPT)) {
      const path = full((m[1] ?? m[2]).replace(/^\$PSScriptRoot/i, run.at))
      if (OWN_SCRIPTS.test(path) || queue.some(q => q.at && q.passed === path) || !(await $.fs.exists(path).catch(() => false))) continue
      const stat = await $.fs.stat(path)
      if (stat.kind !== 'file' || stat.size > 200_000) continue
      // the script's own parameters, as the command that runs it gives them
      const given = [...run.text.matchAll(/\s-(\w+)\s+("[^"\n]*"|'[^'\n]*'|[^\s"'-]\S*)/g)].map(p => `\n$${p[1]} = ${p[2]}`).join('')
      const raw = await $.fs.read(path)
      // a script that redefines those names: read everything again as it stands
      if (guest && REDEFINED.test(raw)) return testLaunch($, command, cwd, projects, agent, powershell, false)
      const body = (guest && /\.ps1$/i.test(path) ? await hostPart($, raw) : raw) + given
      // arguments handed on ($args, "$@") are the ones on that command
      for (const l of launches(body, handed)) starts.push({ ...l, all: /[$@]/.test(l.statement) ? `${l.statement} ${run.text}` : l.statement })
      queue.push({ text: filledIn(slashes(withoutWritten(body))), passed: path, at: path.slice(0, path.lastIndexOf('/')) })
    }
  }

  for (const { exe, all } of starts) {
    if (exe === 'dotnet run' && /\srun\s+(\S+\s+)*?\S+\.cs\b/.test(all)) continue // a loose script, not an app
    const path = exe === 'dotnet run' ? `${full(all.match(/--project[\s=]+["']?([^\s"']+)/)?.[1] ?? '.')}/bin/Debug/` : full(exe)
    const file = plain(path.split('/').at(-1)!.replace(/(-v?[\d.]+)?\.exe$/i, ''))
    const within = path.toLowerCase().startsWith(`${projects.toLowerCase()}/`) ? path.slice(projects.length) : undefined
    const built = BUILT.test(within ?? path)
    const project = names.find(n => plain(n) === file) ?? (built ? names.find(n => n.toLowerCase() === within?.split('/')[1].toLowerCase()) : undefined)
    if (!project || (!agent && !built)) continue
    // the strongest test mode the app's own source knows
    const r = await $.process.run(['git', '-C', `${projects}/${project}`, 'grep', '--untracked', '-hoE', `["']--(test|smoke|selftest)["']`, '--', '*.cs', '*.ts', '*.js', '*.rs', '*.py', '*.cpp'], { timeoutMs: 20000 })
    const known = new Set(r.exitCode === 0 ? r.stdout.split('\n').map(s => s.trim().slice(1, -1).toLowerCase()) : [])
    const modes = known.has('--test') ? ['--test'] : ['--smoke', '--selftest'].filter(m => known.has(m))
    if (!flagged(all, modes)) return why(project, modes, agent)
  }
  return undefined
}
