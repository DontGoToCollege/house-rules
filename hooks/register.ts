import type { Register, EngineInterface } from 'claude-code'

// --- what a push may not carry -------------------------------------------
const LEAKS: [string, RegExp][] = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an API token', /\b(ghp_|gho_|ghs_|github_pat_|sk-ant-|xox[bp]-|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30})/],
  ['a password or key value', /\b(password|passwd|secret|api[_-]?key|access[_-]?token)\b["']?\s*[:=]\s*["'][^"'\s]{6,}/i],
  ['an email address', /[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com\b|anthropic\.com\b|example\.(com|org)\b)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/],
  ['a home-network IP address', /\b(192\.168|10\.\d{1,3}|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
  ['a personal folder path', /\b[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}(?!Public\b|<)[^\\/\s"'`<>]+|\/(home|Users)\/(?!<)[a-z][^\/\s"'`]*/i],
]
const PUSH = /\bgit\b(\s+-C\s+("[^"]+"|'[^']+'|\S+))?\s+push\b/
const PUSH_OK = 'push-check:ok'
const CD = /(?:^|&&|;|\|\|)\s*(?:cd|Set-Location|sl)\s+("[^"]+"|'[^']+'|[^\s;&|]+)/g
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

// --- input that would land in the owner's front window ---------------------
const FAKE_INPUT = /\b(SendKeys|SendWait|SendInput|keybd_event|mouse_event|SetCursorPos|SetForegroundWindow|AppActivate|pyautogui|nircmd)\b/i
const COMPUTER_USE = /^mcp__(computer-use|remote-devices)__computer/
const INPUT_OK = 'input-check:ok'
const AWAY_MS = 12 * 3600 * 1000
const INPUT_DENY = `house-rules blocked this: it would send real keyboard/mouse input or take focus, and the owner hasn't said they've stepped away. Load the pc-testing skill: drive the app through PostMessage/UI Automation instead, or ask through the question box whether they'll step away (then create ~/.claude/stepped-away). A false match, like a search for the word? Add \`# ${INPUT_OK}\` to the command.`

let home: string | undefined

const unquote = (s: string) => s.replace(/^["']|["']$/g, '')
// Git Bash paths (/c/Users/...) to ones git.exe understands
const winPath = (p: string) => p.replace(/^\/([a-zA-Z])\//, '$1:/')

async function git($: EngineInterface, cwd: string, ...args: string[]) {
  const r = await $.process.run(['git', ...args], { cwd, timeoutMs: 20000 })
  return r.exitCode === 0 ? r.stdout.trim() : undefined
}

// The folder a push runs in: `git -C <dir>`, else the last `cd <dir>` before it, else the session's.
async function pushDir($: EngineInterface, command: string) {
  const before = command.slice(0, command.search(PUSH))
  const dashC = command.match(PUSH)?.[2]
  const cds = [...before.matchAll(CD)]
  const base = await $.session.cwd()
  const dir = dashC ?? cds.at(-1)?.[1]
  if (!dir) return base
  const d = winPath(unquote(dir)).replace(/^~(?=[\\/]|$)/, home ?? '~')
  return /^([A-Za-z]:|[\\/])/.test(d) ? d : `${base}/${d}`
}

async function pushCheck($: EngineInterface, command: string) {
  // The check runs before the command does, so a commit or reset earlier in the same command would go unchecked.
  const before = command.slice(0, command.search(PUSH)).replace(CD, '').replace(/[\s;&|]+/g, '')
  if (before) return `house-rules checks what a push sends before the command runs, so run \`git push\` as its own command (a \`cd\` before it is fine), after the commit.`
  const cwd = await pushDir($, command)
  const upstream = await git($, cwd, 'rev-parse', '--abbrev-ref', '@{u}')
  const diff = await git($, cwd, 'diff', '-U0', '--no-color', '--no-ext-diff', upstream ? '@{u}' : EMPTY_TREE, 'HEAD')
  if (diff === undefined) return `house-rules couldn't read what this push sends (from ${cwd}). Check it by hand, then add \`# ${PUSH_OK}\` to the command.`
  const hits: string[] = []
  let file = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) { file = line.slice(6); continue }
    if (!line.startsWith('+')) continue
    for (const [what, re] of LEAKS) {
      const m = line.match(re)
      if (m && hits.length < 12) hits.push(`${file}: ${what} ("${m[0].slice(0, 40)}")`)
    }
  }
  if (!hits.length) return undefined
  return [
    'house-rules stopped this push: it would publish what looks like private data.',
    ...hits.map(h => `- ${h}`),
    `Remove it (and from history if it was committed), or if every hit is harmless, tell the owner and re-run with \`# ${PUSH_OK}\` added.`,
  ].join('\n')
}

async function isAway($: EngineInterface) {
  if (!home) return false
  const flag = `${home}/.claude/stepped-away`
  if (!(await $.fs.exists(flag))) return false
  return Date.now() - (await $.fs.stat(flag)).mtimeMs < AWAY_MS
}

// Status line: project · last release (+unreleased) · unpushed · uncommitted
async function refresh($: EngineInterface) {
  const cwd = await $.session.cwd()
  const top = await git($, cwd, 'rev-parse', '--show-toplevel')
  const name = (top ?? cwd).split(/[\\/]/).filter(Boolean).at(-1)
  if (!top) return $.ui.status(`${name} · not a git repo`)
  const parts = [name]
  const tag = await git($, top, 'describe', '--tags', '--abbrev=0')
  if (tag) {
    const since = Number(await git($, top, 'rev-list', '--count', `${tag}..HEAD`))
    parts.push(since ? `${tag} (+${since} unreleased)` : tag)
  } else parts.push('no release yet')
  const ahead = await git($, top, 'rev-list', '--count', '@{u}..HEAD')
  if (ahead === undefined) parts.push('not on GitHub')
  else if (Number(ahead)) parts.push(`${ahead} unpushed`)
  const changed = (await git($, top, 'status', '--porcelain'))?.split('\n').filter(Boolean).length
  if (changed) parts.push(`${changed} uncommitted`)
  $.ui.status(parts.join(' · '))
}

export const register: Register = on => {
  on('tool.call', async ($, e, next) => {
    if (COMPUTER_USE.test(e.tool) && !(await isAway($))) return { deny: INPUT_DENY }
    if (e.tool !== 'Bash' && e.tool !== 'PowerShell') return next(e)
    const command = String((e as { command?: unknown }).command ?? '')
    if (FAKE_INPUT.test(command) && !command.includes(INPUT_OK) && !(await isAway($))) return { deny: INPUT_DENY }
    if (PUSH.test(command) && !command.includes(PUSH_OK)) {
      const reason = await pushCheck($, command)
      if (reason) return { deny: reason }
    }
    const ran = await next(e)
    if (/\b(git|gh)\b/.test(command)) refresh($).catch(() => {})
    return ran
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `house-rules: its check failed, so this was stopped. Check by hand, then re-run with \`# ${PUSH_OK}\` or \`# ${INPUT_OK}\` added.` },
  )

  on('session.start', async ($, e, next) => {
    const ran = await next(e)
    const r = await $.process.run(['cmd', '/c', 'echo %USERPROFILE%'])
    home = r.exitCode === 0 ? r.stdout.trim().replace(/\\/g, '/') : undefined
    refresh($).catch(() => {})
    return ran
  })

  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    refresh($).catch(() => {})
    return ran
  })
}
