import type { Register, EngineInterface, ToolCallResult } from 'claude-code'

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
// The chat-sync repo holds whole transcripts, so its pushes skip the check, but only while GitHub says it's private.
const CHATS_REPO = 'DontGoToCollege/claude-chats'
const CHATS_URL = /github\.com[:/]DontGoToCollege\/claude-chats(\.git)?\/?$/i

// --- input that would land in the owner's front window ---------------------
const FAKE_INPUT = /\b(SendKeys|SendWait|SendInput|keybd_event|mouse_event|SetCursorPos|SetForegroundWindow|AppActivate|pyautogui|nircmd)\b/i
const COMPUTER_USE = /^mcp__(computer-use|remote-devices)__computer/
const INPUT_OK = 'input-check:ok'
const AWAY_MS = 12 * 3600 * 1000
const INPUT_DENY = `house-rules blocked this: it would send real keyboard/mouse input or take focus, and the owner hasn't said they've stepped away. Load the pc-testing skill: drive the app through PostMessage/UI Automation instead, or ask through the question box whether they'll step away (then create ~/.claude/stepped-away). A false match, like a search for the word? Add \`# ${INPUT_OK}\` to the command.`

// --- a project app taking the owner's focus (warn only) ---------------------
const FG_RECENT_MS = 5000 // a test app's window often shows a few seconds after the command that started it
const FG_STALE_MS = 120000
let fgPid = 0
let running = 0
let lastEnd = 0
let stolen: { exe: string; at: number } | undefined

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
  if (await isChatsRepo($, cwd)) return undefined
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

async function isChatsRepo($: EngineInterface, cwd: string) {
  if (!CHATS_URL.test((await git($, cwd, 'remote', 'get-url', 'origin')) ?? '')) return false
  const r = await $.process.run(['gh', 'repo', 'view', CHATS_REPO, '--json', 'isPrivate', '-q', '.isPrivate'], { timeoutMs: 20000 })
  return r.exitCode === 0 && r.stdout.trim() === 'true'
}

// Chat sync (Sync-ClaudeChats.ps1), started so that it lets go: a sync begun as a chat closes still finishes.
async function syncChats($: EngineInterface) {
  const env = await $.process.hookEnv()
  await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-Command',
    "Start-Process powershell -WindowStyle Hidden -ArgumentList ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + [char]34 + $env:CHATS_SYNC + [char]34)"],
    { env: { CHATS_SYNC: `${env.CLAUDE_PLUGIN_ROOT}/hooks/Sync-ClaudeChats.ps1` }, timeoutMs: 20000 })
}

async function isAway($: EngineInterface) {
  if (!home) return false
  const flag = `${home}/.claude/stepped-away`
  if (!(await $.fs.exists(flag))) return false
  return Date.now() - (await $.fs.stat(flag)).mtimeMs < AWAY_MS
}

// One watcher per session reports each foreground change, so no tool call waits on it.
async function watchForeground($: EngineInterface) {
  const env = await $.process.hookEnv()
  const projects = `${home}/Music/Claude/Projects/`.toLowerCase()
  const argv = ['powershell', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', `${env.CLAUDE_PLUGIN_ROOT}/hooks/fg-watch.ps1`, env.CLAUDE_PID ?? '0']
  let buf = ''
  for await (const piece of $.process.spawn({ argv })) {
    if (piece.stream !== 'stdout') continue
    const lines = (buf + piece.text).split('\n')
    buf = lines.pop() ?? ''
    for (const line of lines) {
      const [pid, exe = ''] = line.trim().split('\t')
      const recent = running > 0 || Date.now() - lastEnd < FG_RECENT_MS
      if (recent && Number(pid) !== fgPid && exe.replace(/\\/g, '/').toLowerCase().startsWith(projects)) stolen = { exe, at: Date.now() }
      fgPid = Number(pid)
    }
  }
}

async function focusWarning($: EngineInterface, ran: ToolCallResult): Promise<ToolCallResult> {
  const s = stolen
  if (!s || ran.deny !== undefined) return ran
  stolen = undefined
  if (Date.now() - s.at > FG_STALE_MS || (await isAway($).catch(() => true))) return ran // never throw here: the .catch below would re-run the tool
  return { ...ran, context: [...(ran.context ?? []), `house-rules: the foreground window moved to ${s.exe} (a project app) during or just after your last command, so it most likely took the owner's focus: what they type now goes there. Send nothing to that window and don't activate it again; drive the app through its test mode instead (pc-testing skill, "Background test mode"). If the owner switched to it themselves, ignore this.`] }
}

// --- a chat outside every project folder (opt-in tracking) -----------------
// Such a chat isn't synced or flagged for backup. On its first prompt Claude gets the project names so it can join
// an existing one, or ask the owner (question box) before turning new project work into a project.
const HUMAN = ['composer', 'sdk', 'bridge']
let projectNudged = false

function projectOf(cwd: string, projects: string) {
  const path = winPath(cwd.replace(/\\/g, '/')).toLowerCase()
  return path.startsWith(`${projects.toLowerCase()}/`) ? path.slice(projects.length + 1).split('/')[0] || undefined : undefined
}

async function folderNames($: EngineInterface, dir: string) {
  const entries = await $.fs.list(dir).catch(() => [])
  return entries.filter(e => e.kind === 'dir' && !e.name.startsWith('.') && !e.name.startsWith('_')).map(e => e.name)
}

async function projectNudge($: EngineInterface) {
  if (!home) return undefined
  const projects = `${home}/Music/Claude/Projects`
  if (projectOf(await $.session.cwd(), projects) !== undefined) return undefined
  // Folders here, plus projects whose chats come from other computers (claude-chats keeps one folder per project).
  const names = [...new Set([...(await folderNames($, projects)), ...(await folderNames($, `${home}/.claude/claude-chats`))])].sort()
  return [
    `house-rules: this chat isn't in a project folder (Projects\\<Project>), so it isn't tracked: its chats don't sync through claude-chats and the band doesn't flag its GitHub backup. That's right for one-off questions, troubleshooting and personal things: say nothing about it then.`,
    `Existing projects: ${names.join(', ')}.`,
    `If this request is work on one of them, move the session into its folder with change_directory (gh repo clone it into Projects first if it isn't on this computer and isn't hands-off).`,
    `If it matches none but looks like real project work the owner will come back to (an app, script, mod, site or tool being built or kept up), ask once through the question box whether to make it a project. Only on a yes: agree a folder name with the owner that isn't a hands-off repo (the rules list them, such as AutoHotkey; never clone, touch or reuse those), follow the new-project skill, and move the session into the new folder; from then on its chats sync and the band tracks its backup. On a no, or no answer, carry on here and don't ask again in this chat.`,
  ].join('\n')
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

// --- waiting on another chat (owner's rule, 2026-12-21) ---------------------
// A prompt asking to wait for another chat gets the rule spelled out; a turn that then ends without a watcher armed
// (a background Bash/PowerShell or a Monitor) gets one follow-up telling it to arm one, so the owner never has to come back.
const WAIT_WORD = /\b(wait(ing)?|hold (off|on)|hang on|until|till|once|after|before|let)\b/i
const OTHER_CHAT = /\b(?!(?:this|new|fresh|same|a|one)\b)[a-z'-]+\s+(?:claude\s+)?(chat|session|conversation|tab)s?\b/i
const WAIT_RULE = `house-rules: this prompt may be the owner asking you to wait for another chat (to release, commit or finish). If it is, follow the rule "Waiting on another chat": before this turn ends, start a run_in_background Bash until-loop (a few hours at most, printing why it stopped) that polls what shows that chat is done: a new \`gh release list\` entry, its files no longer modified in \`git status\`, its commits on origin. When it fires, check that chat with ListAgents and carry on without asking: if its release already carries your changes, confirm that and stop (no second release); otherwise pull its work and release past its version, or continue the task. Never stash, revert or commit another chat's uncommitted changes. Never end the turn asking the owner to report back. If the other chat is already done, just carry on. If this isn't such a request, ignore this.`
const WAIT_NUDGE = 'house-rules: the owner asked this chat to wait for another chat, and the turn ended without a watcher. Follow the rule "Waiting on another chat" now: arm a run_in_background until-loop that fires when that chat has released or committed, then carry on by yourself when it fires. If the other chat is already done, finish the work instead; if the owner didn\'t ask to wait, ignore this.'
let waitAsked = false
let watcherArmed = false

function asksToWait(text: string) {
  return text.split(/[.!?\n]+/).some(s => WAIT_WORD.test(s) && OTHER_CHAT.test(s))
}

export const register: Register = on => {
  on('tool.call', async ($, e, next) => {
    if (waitAsked && (e.tool === 'Monitor' || ((e.tool === 'Bash' || e.tool === 'PowerShell') && (e as { run_in_background?: unknown }).run_in_background === true))) watcherArmed = true
    if (COMPUTER_USE.test(e.tool) && !(await isAway($))) return { deny: INPUT_DENY }
    if (e.tool === 'AskUserQuestion') {
      // an answer picked in the question box ("Wait for the other chat") asks the same as a typed prompt
      const ran = await next(e)
      const answers = [...JSON.stringify(ran).matchAll(/=\\"([^"\\]*)\\"/g)].map(m => m[1]).join('. ')
      if (!asksToWait(answers)) return ran
      waitAsked = true; watcherArmed = false
      return { ...ran, context: [...(ran.context ?? []), WAIT_RULE] }
    }
    if (e.tool !== 'Bash' && e.tool !== 'PowerShell') return focusWarning($, await next(e))
    const command = String((e as { command?: unknown }).command ?? '')
    if (FAKE_INPUT.test(command) && !command.includes(INPUT_OK) && !(await isAway($))) return { deny: INPUT_DENY }
    if (PUSH.test(command) && !command.includes(PUSH_OK)) {
      const reason = await pushCheck($, command)
      if (reason) return { deny: reason }
    }
    running++
    let ran: ToolCallResult
    try { ran = await next(e) } finally { running--; lastEnd = Date.now() }
    if (/\b(git|gh)\b/.test(command)) refresh($).catch(() => {})
    return focusWarning($, ran)
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `house-rules: its check failed, so this was stopped. Check by hand, then re-run with \`# ${PUSH_OK}\` or \`# ${INPUT_OK}\` added.` },
  )

  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta && HUMAN.includes(e.origin.kind) && asksToWait(e.text)) {
      waitAsked = true; watcherArmed = false
      e = { ...e, context: [...(e.context ?? []), WAIT_RULE] }
    }
    if (projectNudged || e.command || e.isMeta || !HUMAN.includes(e.origin.kind)) return next(e)
    projectNudged = true
    const line = await projectNudge($).catch(() => undefined)
    return next(line ? { ...e, context: [...(e.context ?? []), line] } : e)
  })

  on('session.start', async ($, e, next) => {
    const ran = await next(e)
    const r = await $.process.run(['cmd', '/c', 'echo %USERPROFILE%'])
    home = r.exitCode === 0 ? r.stdout.trim().replace(/\\/g, '/') : undefined
    refresh($).catch(() => {})
    if (home) void watchForeground($).catch(() => {}) // home is only found on Windows
    if (home) syncChats($).catch(() => {})
    return ran
  })

  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined && waitAsked) {
      if (!watcherArmed) void $.prompt.submit({ text: WAIT_NUDGE }).catch(() => {})   // once: the next human prompt starts over
      waitAsked = false
    }
    refresh($).catch(() => {})
    if (home) syncChats($).catch(() => {})
    return ran
  })

  on('session.end', async ($, e, next) => {
    if (home) await syncChats($).catch(() => {})
    return next(e)
  })
}
