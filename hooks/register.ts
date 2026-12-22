import type { Register, EngineInterface, ToolCallInput, ToolCallResult } from 'claude-code'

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

// --- repos that are not Claude's to change, and who can see a repo ---------
// The hands-off list is read from the owner's CLAUDE.md, never written here: this repo is public and some of those aren't.
const HANDS_OK = 'hands-off-check:ok'
const VIS_OK = 'visibility-check:ok'
const GIT_CHANGE = /\bgit\b(\s+-C\s+("[^"]+"|'[^']+'|\S+))?\s+(commit|push|pull|add|rm|mv|reset|restore|checkout|switch|merge|rebase|revert|cherry-pick|apply|am|stash|clean|tag|branch\s+-[dDmM])\b/
const GIT_REMOTE = /\bgit\b(\s+-C\s+("[^"]+"|'[^']+'|\S+))?\s+(clone|push|remote\s+(add|set-url))\b/
const GH_CHANGE = /\bgh\s+(repo\s+(clone|edit|delete|rename|archive|unarchive|fork|sync)|(issue|pr|release|label)\s+(create|edit|delete|close|reopen|comment|merge|upload)|(secret|variable)\s+(set|delete)|workflow\s+(run|enable|disable)|api\b[^\n;&|]*\s((-X|--method)[\s=]*(POST|PATCH|PUT|DELETE)|-[fF]\s|--(raw-)?field|--input))\b/
const VISIBILITY = /\bgh\s+repo\s+edit\b[^\n;&|]*--visibility|\bgh\s+api\b(?=[^\n;&|]*repos\/)[^\n;&|]*[\s"'](private|visibility)=/i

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
  return r.exitCode === 0 ? r.stdout.trimEnd() : undefined // trimEnd: `status --porcelain` lines start with a space
}

// The folder a push (or another git step) runs in: `git -C <dir>`, else the last `cd <dir>` before it, else the session's.
async function pushDir($: EngineInterface, command: string, re = PUSH, from?: string) {
  const before = command.slice(0, command.search(re))
  const dashC = command.match(re)?.[2]
  const cds = [...before.matchAll(CD)]
  const base = from ?? await $.session.cwd()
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

// `owner/name` entries in backticks on any CLAUDE.md line that says "hands-off".
async function handsOff($: EngineInterface) {
  if (!home) return []
  const md = String(await $.fs.read(`${home}/.claude/CLAUDE.md`).catch(() => ''))
  return md.split('\n').filter(l => /hands[- ]off/i.test(l)).flatMap(l => [...l.matchAll(/`([\w.-]+\/[\w.-]+)`/g)].map(m => m[1]!))
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const namesRepo = (text: string, repo: string) => new RegExp(`${reEsc(repo)}(?![\\w-])`, 'i').test(text)

async function originOf($: EngineInterface, dir: string) {
  return (await git($, dir, 'remote', 'get-url', 'origin').catch(() => undefined)) ?? '' // no such folder yet: nothing to protect
}

const handsOffDeny = (repo: string) => `house-rules blocked this: ${repo} is on the owner's hands-off list in CLAUDE.md, so it isn't changed, cloned, pushed to or released. Reading it is fine. If the owner brings it into the setup, take it off that list.`

// A file edit inside a local clone of a hands-off repo.
async function handsOffFile($: EngineInterface, path: string) {
  const repos = await handsOff($)
  if (!repos.length) return undefined
  let dir = path.replace(/\\/g, '/').replace(/\/[^/]*$/, '')
  while (dir.includes('/') && !(await $.fs.exists(dir))) dir = dir.replace(/\/[^/]*$/, '')
  const origin = await originOf($, dir)
  const hit = repos.find(r => namesRepo(origin, r))
  return hit ? handsOffDeny(hit) : undefined
}

// shortcut: judges git and gh commands only; a plain shell delete or overwrite inside such a clone gets through.
async function repoGuard($: EngineInterface, raw: string) {
  const command = raw.replace(/[\\`]\r?\n/g, ' ') // continued lines are one command
  if (!/\b(git|gh)\b/.test(command)) return undefined
  if (VISIBILITY.test(command) && !command.includes(VIS_OK))
    return `house-rules blocked this: it changes who can see a repo, which needs the owner's yes. Ask through the question box, naming the repo and public or private; after a yes, re-run with \`# ${VIS_OK}\` added.`
  if (command.includes(HANDS_OK)) return undefined
  const repos = await handsOff($)
  if (!repos.length) return undefined
  const falseMatch = ` A false match? Add \`# ${HANDS_OK}\` to the command.`
  // named in the command: `owner/name`, or the bare name right after `gh repo <verb>`
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    if (!GIT_REMOTE.test(part) && !GH_CHANGE.test(part)) continue
    const hit = repos.find(r => namesRepo(part, r) || new RegExp(`\\bgh\\s+repo\\s+\\w+\\s+["']?${reEsc(r.split('/')[1]!)}(?![\\w./-])`, 'i').test(part))
    if (hit) return handsOffDeny(hit) + falseMatch
  }
  // or run from inside a local clone of one
  const re = GIT_CHANGE.test(command) ? GIT_CHANGE : GH_CHANGE.test(command) ? GH_CHANGE : undefined
  if (!re) return undefined
  const origin = await originOf($, await pushDir($, command.replace(/\r?\n/g, ';'), re))
  const hit = repos.find(r => namesRepo(origin, r))
  return hit ? handsOffDeny(hit) + falseMatch : undefined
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

// The app sends session reports and CI events in as if typed (origin 'sdk'): only text outside these blocks is the owner's.
const INJECTED = /<(system-reminder|side-sessions-event|ci-monitor-event)>[\s\S]*?<\/\1>/g

function asksToWait(text: string) {
  return text.split(/[.!?\n]+/).some(s => WAIT_WORD.test(s) && OTHER_CHAT.test(s))
}

// --- two chats, one folder (owner's rule: the chat that releases ships both) -------------------
// Ledger: at each turn's start (main loop and subagents) a snapshot of the repo's diff; at its end, files whose diff
// changed and that the turn itself touched (an edit's path, or the path/name in a command) go in
// <git dir>/claude-work/<session>.json with their hunks' new-side lines and identifiers.
// Gate: a release step (publish.ps1, gh release create, a commit carrying another chat's file) checks the other chats'
// ledgers against this chat's work, and only where the code really meets asks for a joint review first.
const PUBLISH = /(?:^|[;&|\n]|\b(?:pwsh|powershell)(?:\.exe)?\s(?:[^;&|\n]*\s)?)\s*(?:&\s*)?["']?(?:[^\s"';&|]*[\\/])?publish\.ps1\b(?![^;&|\n]*\s-CheckOnly\b)|\bgh\s+release\s+create\b/i
const COMMIT = /\bgit\b(\s+-C\s+("[^"]+"|'[^']+'|\S+))?\s+commit\b/
const COMMIT_ALL = /\bgit\s+add\b|\bcommit\b[^;&|\n]*\s(?:-[A-Za-z]*a[A-Za-z]*|--all)\b/ // staged after the check runs
const OVERLAP_OK = 'overlap-check:ok'
const NEAR = 20      // hunks this many lines apart still touch the same code
const COMMON = 5     // an identifier in more files than this is everyday code (ToString), not a link between two pieces of work
const WHOLE = 1e9    // end line of a new or binary file: all of it
const LEDGER_MS = 7 * 24 * 3600 * 1000
const EDITS = ['Edit', 'Write', 'NotebookEdit', 'MultiEdit']
type Hunk = { start: number; end: number; hash: string }
type Change = { hunks: Hunk[]; ids: string[]; at: number }
type Files = Record<string, Change>
type Ledger = { session: string; title?: string; updated: number; files: Files }
type Dirty = Map<string, { hash: string; hunks: (Hunk & { text: string })[] }>
type Repo = { top: string; work: string; shared: string }
type Loop = { paths: Set<string>; commands: string[]; ready: Promise<{ repo: Repo; before: Dirty } | undefined> }
const loops = new Map<string, Loop>()
let ledgerLock: Promise<void> = Promise.resolve()
let firstPrompt = ''

const lower = (p: string) => winPath(p.replace(/\\/g, '/')).toLowerCase()
function fnv(s: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16)
}

// `git diff -U0` → per file, its hunks: new-side lines, the +/- text and its hash (line numbers left out, so a hunk keeps its hash when lines above it move).
function parseDiff(diff: string) {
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

// Words that look like code: CamelCase, snake_case, dotted names, and quoted string ids.
function idsOf(text: string) {
  const out = new Set<string>()
  for (const [w] of text.matchAll(/[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g))
    for (const p of [w, ...w.split('.')]) if (p.length >= 4 && (p.includes('.') || /[a-z][A-Z]|[A-Za-z0-9]_[A-Za-z0-9]/.test(p))) out.add(p)
  for (const [, q] of text.matchAll(/["'`]([A-Za-z_][\w.-]{3,})["'`]/g)) out.add(q)
  return [...out].slice(0, 400)
}

const near = (a: Hunk, b: Hunk) => a.start - NEAR <= b.end && b.start - NEAR <= a.end
const span = (h: Hunk) => h.end >= WHOLE ? 'the whole file' : h.start === h.end ? `line ${h.start}` : `lines ${h.start}-${h.end}`

// Where two chats' work meets: hunks within NEAR lines in a shared file, or an uncommon identifier one changed that the
// other changed too, or that sits in one of the other's files (shared files left out there: every name in them would match).
function overlap(a: Files, b: Files, where: Map<string, Set<string>>) {
  const shared = Object.keys(a).filter(f => f in b)
  const ranges = shared.flatMap(f => a[f].hunks.flatMap(x => b[f].hunks.filter(y => near(x, y)).map(y => `${f}: ${span(x)} (this chat) and ${span(y)} (other chat)`)))
  const idsA = new Set(Object.values(a).flatMap(c => c.ids)), idsB = new Set(Object.values(b).flatMap(c => c.ids))
  const inFiles = (id: string, side: Files) => [...(where.get(id) ?? [])].some(f => f in side && !shared.includes(f))
  const links = [...new Set([...idsA, ...idsB])].filter(id => (where.get(id)?.size ?? 0) <= COMMON &&
    ((idsA.has(id) && (idsB.has(id) || inFiles(id, b))) || (idsB.has(id) && inFiles(id, a))))
  const involved = [...new Set([...shared, ...[a, b].flatMap(side => Object.keys(side).filter(f =>
    side[f].ids.some(id => links.includes(id)) || links.some(id => where.get(id)?.has(f))))])]
  return { shared, ranges, links, involved }
}

// A ledger's hunks moved to where the same text sits in the diff now (kept as recorded when it has changed since).
function refreshed(files: Files, now: Dirty): Files {
  return Object.fromEntries(Object.entries(files).map(([f, c]) => [f, { ...c, hunks: c.hunks.map(h => now.get(f)?.hunks.find(n => n.hash === h.hash) ?? h).map(({ start, end, hash }) => ({ start, end, hash })) }]))
}

async function projectRepo($: EngineInterface, cwd: string): Promise<Repo | undefined> {
  if (!home) return undefined
  const [top, gitDir, common] = (await git($, cwd, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'))?.split('\n') ?? []
  if (!top || !gitDir || !common || projectOf(top, `${home}/Music/Claude/Projects`) === undefined) return undefined
  return { top, work: `${gitDir}/claude-work`, shared: `${common}/claude-work` }
}

// Every dirty file: tracked ones by their diff against HEAD, the rest (new, binary) by size and time, as the whole file.
async function snapshot($: EngineInterface, top: string): Promise<Dirty | undefined> {
  const status = await git($, top, '-c', 'core.quotePath=false', 'status', '--porcelain', '-uall', '--no-renames')
  const diff = await git($, top, '-c', 'core.quotePath=false', 'diff', 'HEAD', '-U0', '--no-color', '--no-ext-diff', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/')
  if (status === undefined || diff === undefined) return undefined
  const hunks = parseDiff(diff)
  const out: Dirty = new Map()
  for (const line of status.split('\n').filter(Boolean)) {
    const f = unquote(line.slice(3))
    const h = hunks.get(f)
    if (h?.length) { out.set(f, { hash: fnv(h.map(x => x.hash).join()), hunks: h }); continue }
    const s = await $.fs.stat(`${top}/${f}`).catch(() => undefined)
    const hash = s ? `${s.size}:${s.mtimeMs}` : 'gone'
    out.set(f, { hash, hunks: [{ start: 1, end: WHOLE, hash, text: '' }] })
  }
  return out
}

// A new file's identifiers come from its text (one under 512 KB).
async function wholeIds($: EngineInterface, top: string, f: string) {
  const s = await $.fs.stat(`${top}/${f}`).catch(() => undefined)
  return s && s.kind === 'file' && s.size < 524288 ? idsOf(await $.fs.read(`${top}/${f}`).catch(() => '')) : []
}

async function changeOf($: EngineInterface, top: string, hunks: (Hunk & { text: string })[], f: string): Promise<Change> {
  const ids = hunks.some(h => h.end >= WHOLE) ? await wholeIds($, top, f) : idsOf(hunks.map(h => h.text).join(''))
  return { hunks: hunks.map(({ start, end, hash }) => ({ start, end, hash })), ids, at: Date.now() }
}

// Whether a ledger entry still matters: the file is dirty, or changed in a commit after the latest release tag.
async function liveFiles($: EngineInterface, top: string, now: Dirty) {
  const tag = await git($, top, 'describe', '--tags', '--abbrev=0')
  const since = tag === undefined ? undefined : (await git($, top, '-c', 'core.quotePath=false', 'diff', '--name-only', tag, 'HEAD'))?.split('\n')
  return (f: string) => now.has(f) || !tag || !since || since.includes(f)
}

async function readLedgers($: EngineInterface, work: string) {
  const out: (Ledger & { mtimeMs: number })[] = []
  for (const e of await $.fs.list(work).catch(() => [])) {
    if (e.kind !== 'file' || !e.name.endsWith('.json')) continue
    try { out.push({ ...JSON.parse(await $.fs.read(`${work}/${e.name}`)), mtimeMs: e.mtimeMs }) } catch { /* half-written by another chat: skip */ }
  }
  return out
}

async function chatTitle($: EngineInterface) {
  const { transcriptPath } = await $.session.info()
  const size = (await $.fs.stat(transcriptPath)).size
  const tail = await $.fs.read(transcriptPath, { as: 'text', offset: Math.max(0, size - 262144) })
  const m = [...tail.matchAll(/"customTitle":"((?:[^"\\]|\\.)*)"/g)].at(-1)
  return m ? String(JSON.parse(`"${m[1]}"`)) : undefined
}

function noteTool(e: { tool: string; agentId?: string }) {
  const loop = loops.get(e.agentId ?? '')
  if (!loop) return
  const a = e as { file_path?: unknown; notebook_path?: unknown; command?: unknown }
  const path = a.file_path ?? a.notebook_path
  if (EDITS.includes(e.tool) && typeof path === 'string') loop.paths.add(lower(path))
  if ((e.tool === 'Bash' || e.tool === 'PowerShell') && typeof a.command === 'string') loop.commands.push(lower(a.command))
}

async function baseline($: EngineInterface) {
  const repo = await projectRepo($, await $.session.cwd())
  const before = repo && await snapshot($, repo.top)
  return repo && before ? { repo, before } : undefined
}

// End of a turn: this turn's changes to files it touched go in this chat's ledger; stale entries and ledgers go.
async function attribute($: EngineInterface, loop: Loop, agentId?: string) {
  if (!loop.paths.size && !loop.commands.length) return
  const base = await loop.ready
  if (!base) return
  const { repo, before } = base
  const prev = ledgerLock
  let release = () => {}
  ledgerLock = new Promise(r => { release = r })
  try {
    await prev
    const now = await snapshot($, repo.top)
    if (!now) return
    const top = lower(repo.top)
    const touched = (f: string) => {
      const rel = f.toLowerCase(), name = rel.split('/').at(-1) ?? rel
      return loop.paths.has(`${top}/${rel}`) || loop.commands.some(c => c.includes(rel) || c.includes(name))
    }
    const changed = [...now].filter(([f, d]) => before.get(f)?.hash !== d.hash && touched(f))
    const sid = await $.session.id()
    const copy = agentId ? laneCopies.get(agentId) : undefined // a lane changes its own copy, nothing in this folder's own diff
    if (agentId && (copy || changed.length || [...loop.paths].some(p => p.startsWith(`${top}/`)))) await noteAgent($, repo, sid, agentId, copy)
    if (!changed.length) return
    const file = `${repo.work}/${sid}.json`
    const all = await readLedgers($, repo.work)
    for (const l of all) if (l.session !== sid && Date.now() - l.mtimeMs > LEDGER_MS) await $.fs.remove(`${repo.work}/${l.session}.json`).catch(() => {})
    const mine: Ledger = all.find(l => l.session === sid) ?? { session: sid, updated: 0, files: {} }
    for (const [f, d] of changed) {
      const old = mine.files[f]
      const fresh = d.hunks.filter(h => !before.get(f)?.hunks.some(b => b.hash === h.hash))
      const c = await changeOf($, repo.top, fresh, f)
      const kept = (old?.hunks ?? []).filter(h => !c.hunks.some(n => n.hash === h.hash))
      mine.files[f] = { hunks: [...kept, ...c.hunks], ids: [...new Set([...(old?.ids ?? []), ...c.ids])].slice(0, 400), at: c.at }
    }
    mine.files = refreshed(mine.files, now)
    const live = await liveFiles($, repo.top, now)
    for (const f of Object.keys(mine.files)) if (!live(f)) delete mine.files[f]
    mine.title = (await chatTitle($).catch(() => undefined)) ?? mine.title ?? (firstPrompt || undefined)
    mine.updated = Date.now()
    const { mtimeMs: _, ...save } = mine as Ledger & { mtimeMs?: number }
    await $.fs.write(file, JSON.stringify(save, null, 1))
  } finally { release() }
}

// --- swarm lanes (owner's rules, 2026-12-22) ----------------------------------------------------
// A lane is a subagent started with isolation "worktree": it works in its own copy under .claude/worktrees.
// Each start is checked against what the PC has left (pc-room.ps1): the owner accepts a slow PC, never a crash from too many lanes.
const COPIES = '/.claude/worktrees/'
const HEAVY = /\b(dotnet(\.exe)?["']?\s+(build|publish|test|run|msbuild)|msbuild|cmake\s+--build|cargo\s+(build|test|run)|npm\s+(run|test|ci|install)|pyinstaller)\b|--(selftest|test|smoke)\b/i
const ROOM_FRESH_MS = 10000
const startingLanes = new Set<string>()          // Agent calls let through whose agent hasn't started yet
const liveLanes = new Set<string>()              // lanes in a run now
const laneCopies = new Map<string, string>()     // lane's agent id → its copy
const agentCalls = new Map<string, number>()
let roomRead: { at: number; room: Promise<Room | undefined> } | undefined
type Room = { lanes: number; limit: string; ok: boolean; commitFreeGB: number; ramFreeGB: number; diskFreeGB: number }

const laneBrief = (head: string) => `

--- Lane rules (added by house-rules; they win over anything above) ---
You are one of several agents working on this project at the same time, each in its own copy.
1. First run \`git rev-parse HEAD\` in your folder: it must print ${head}. If not, stop and report BLOCKED.
2. Change files only in your own copy. Never touch CHANGELOG.md or the version number, and never push, publish, release or start agents: the main chat does those. If a shared list (a menu, a settings page) only needs a line added, leave it out and report the line.
3. Test your own build on this desktop, in the background: off-screen, no focus, no real mouse or keyboard. Several lanes test at once and the owner's own copy of the app is running, so give yours its own instance name and data folder (for example FILEHUB_INSTANCE and FILEHUB_DATA) and stop only processes you started, by their process ID. If the app can't run a second copy, check with its self-test only and say so.
4. Build with no warnings and run the project's self-test. If the self-test fails on something you didn't touch, run it once more: other lanes slow the PC down and can trip its time limits.
5. Close everything you started, commit in your copy (one clear message, what changed for the user), and leave nothing uncommitted.
6. Report in under 200 words, starting with PASS, ISSUES or BLOCKED: what changed, the proof (build and self-test output lines, what you tried in the app), the full path of your copy, the commit, lines for shared files, what needs a real mouse or keyboard, and what you didn't check.`

async function readRoom($: EngineInterface, wait = 0): Promise<Room | undefined> {
  const env = await $.process.hookEnv()
  const r = await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${env.CLAUDE_PLUGIN_ROOT}/hooks/pc-room.ps1`,
    '-Path', await $.session.cwd(), '-WaitMinutes', String(wait)], { timeoutMs: (wait + 1) * 60000 })
  return r.exitCode === 0 ? JSON.parse(r.stdout) as Room : undefined
}

// The copy a subagent works in, if it's a lane.
async function laneOf($: EngineInterface, agentId: string) {
  const known = laneCopies.get(agentId)
  if (known) return known
  const cwd = lower((await $.agent.list()).find(a => a.id === agentId)?.cwd ?? '')
  const i = cwd.indexOf(COPIES)
  if (i < 0) return undefined
  const copy = cwd.slice(0, i + COPIES.length) + cwd.slice(i + COPIES.length).split('/')[0]
  if (`${lower(await $.session.cwd())}/`.startsWith(`${copy}/`)) return undefined // the chat itself works in this copy: an ordinary subagent
  laneCopies.set(agentId, copy)
  return copy
}

// shortcut: lanes of another chat count only through the memory they already use, fine until two chats swarm at the same moment.
async function takeRoom($: EngineInterface, id: string): Promise<string | undefined> {
  if (!roomRead || Date.now() - roomRead.at > ROOM_FRESH_MS) roomRead = { at: Date.now(), room: readRoom($).catch(() => undefined) }
  const room = await roomRead.room
  // One that died without a word would hold its place for good.
  for (const a of await $.agent.list()) if (['completed', 'failed', 'killed'].includes(a.status)) liveLanes.delete(a.id)
  // From here to the add() nothing waits, so lanes started in one message are counted one by one.
  const busy = startingLanes.size + liveLanes.size
  if (!room) return `house-rules stopped this lane: it couldn't read how much memory and disk this PC has left, so it can't rule out a crash. Do the pieces one at a time in the project folder.`
  if (busy >= room.lanes) return `house-rules stopped this lane: this PC has room for ${room.lanes} lane(s) right now (set by ${room.limit}; free: ${room.commitFreeGB} GB memory with page file, ${room.ramFreeGB} GB RAM, ${room.diskFreeGB} GB disk) and ${busy} are running. Start it when a running lane reports back. With none running, do the pieces one at a time.`
  startingLanes.add(id)
  return undefined
}

async function startLane($: EngineInterface, e: ToolCallInput, next: (e: ToolCallInput) => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const cwd = await $.session.cwd()
  const head = await git($, cwd, 'rev-parse', 'HEAD')
  await hideCopies($, cwd).catch(() => {})
  const id = e.tool_use_id ?? `lane-${Date.now()}-${Math.random()}`
  const full = await takeRoom($, id)
  if (full) return { deny: full }
  try {
    const a = e as ToolCallInput & { prompt?: string }
    return await next({ ...a, prompt: `${a.prompt ?? ''}${laneBrief(head ?? '(unknown)')}` } as ToolCallInput)
  } finally { startingLanes.delete(id) }
}

// A message wakes a lane that had reported: it needs room like a new one. Its turn.start moves it from starting to live.
async function wakeLane($: EngineInterface, e: ToolCallInput, next: (e: ToolCallInput) => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const to = String((e as { to?: unknown }).to ?? '')
  const id = (await $.agent.list()).find(a => a.id === to || a.name === to)?.id
  if (!id || liveLanes.has(id) || !(await laneOf($, id))) return next(e)
  const full = await takeRoom($, id)
  if (full) return { deny: full }
  const ran = await next(e)
  if (ran.deny !== undefined || (ran as { isError?: boolean }).isError) startingLanes.delete(id)
  return ran
}

// The copies sit inside the project: keep them out of `git status` (this clone only), so none is committed or shown as uncommitted.
async function hideCopies($: EngineInterface, cwd: string) {
  const [top, common] = (await git($, cwd, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'))?.split('\n') ?? []
  if (!top || !common || (await git($, top, 'check-ignore', '-q', '.claude/worktrees/x')) !== undefined) return
  const file = `${common}/info/exclude`
  const old = String(await $.fs.read(file).catch(() => ''))
  if (!old.includes('.claude/worktrees/')) await $.fs.write(file, `${old}${old && !old.endsWith('\n') ? '\n' : ''}.claude/worktrees/\n`)
}

async function waitForRoom($: EngineInterface) {
  const room = await readRoom($, 8).catch(() => undefined) // the engine ends a command at 10 minutes, and refuses a longer limit
  if (room?.ok) return undefined
  return `house-rules held this command: lanes are running and ${room ? `the PC is too low on memory or disk for another build or test (free: ${room.commitFreeGB} GB memory with page file, ${room.ramFreeGB} GB RAM, ${room.diskFreeGB} GB disk), and 8 minutes of waiting didn't free any` : `the PC's free memory couldn't be read`}. Close any app or build you started, do something light, then run it again.`
}

// What a lane may not do. shortcut: a shell command that writes a file elsewhere gets through; Join-Lanes.ps1 stops on a project folder that isn't clean.
async function laneGuard($: EngineInterface, e: ToolCallInput, copy: string) {
  const no = (what: string) => `house-rules stopped this: a lane ${what}`
  if (e.tool === 'Agent' || e.tool === 'Task') return no(`doesn't start agents of its own (the main chat counts them against this PC's memory). Do it yourself, or report it.`)
  const a = e as { file_path?: unknown; notebook_path?: unknown; command?: unknown }
  if (EDITS.includes(e.tool)) {
    const path = lower(String(a.file_path ?? a.notebook_path ?? ''))
    const project = copy.slice(0, copy.indexOf(COPIES) + 1)
    if (!path.startsWith(`${copy}/`) && (path.startsWith(project) || !path.includes('/appdata/local/temp/'))) return no(`changes files only in its own copy, ${copy}`)
    if (path.endsWith('/changelog.md')) return no(`leaves the changelog to the main chat. Put your line in your report.`)
    return undefined
  }
  if (e.tool !== 'Bash' && e.tool !== 'PowerShell') return undefined
  const command = String(a.command ?? '').replace(/[\\`]\r?\n/g, ' ')
  if (PUBLISH.test(command) || PUSH.test(command) || GH_CHANGE.test(command)) return no(`never pushes, publishes or releases: the main chat ships every lane together.`)
  if (/\bgit\b(\s+-C\s+("[^"]+"|'[^']+'|\S+))?\s+(stash|worktree|tag)\b/.test(command)) return no(`doesn't use git stash, worktree or tag: every copy shares them. Commit in your copy instead.`)
  if (/\btaskkill\b[^;&|\n]*\/im\b|\bStop-Process\b[^;&|\n]*-(Process)?Name\b|\bGet-Process\b[^;&\n]*\|\s*(Stop-Process|kill)\b|\bp?killall\b|\bpkill\b|\bbuild-server\s+shutdown\b/i.test(command))
    return no(`stops programs only by process ID: by name it would also close the owner's copy and the other lanes'.`)
  if (GIT_CHANGE.test(command) && !`${lower(await pushDir($, command, GIT_CHANGE, copy))}/`.startsWith(`${copy}/`)) return no(`uses git only in its own copy, ${copy}`)
  return undefined
}

// --- several subagents, one release (owner's rule, 2026-12-21; proof instead of a promise since 2026-12-22) ---
// The overlap gate compares chats; subagents of one chat share its ledger. So the ones that changed the project are listed in
// <common git dir>/claude-work/<session>.agents. A release then needs: every lane joined or held back (joined.json, written by
// Join-Lanes.ps1), and, after two or more, a "Joint review" subagent that really ran since the last of them finished (<session>.review).
const REVIEW_SKIP = 'joint-review:owner-skipped'
const REVIEW_CALLS = 3 // a review that read nothing isn't one
type Noted = { id: string; at: number; copy?: string }

async function agentsOf($: EngineInterface, repo: Repo, sid: string): Promise<Noted[]> {
  const list = JSON.parse(String(await $.fs.read(`${repo.shared}/${sid}.agents`).catch(() => '[]'))) as (string | Noted)[]
  return list.map(a => typeof a === 'string' ? { id: a, at: 0 } : a) // plain ids before 0.10.0
}

async function noteAgent($: EngineInterface, repo: Repo, sid: string, id: string, copy?: string) {
  const others = (await agentsOf($, repo, sid)).filter(a => a.id !== id)
  await $.fs.write(`${repo.shared}/${sid}.agents`, JSON.stringify([...others, { id, at: Date.now(), copy }]))
}

async function noteReview($: EngineInterface, agentId: string) {
  const calls = agentCalls.get(agentId) ?? 0
  const agent = (await $.agent.list()).find(a => a.id === agentId)
  if (calls < REVIEW_CALLS || !/\bjoint review\b/i.test(agent?.description ?? '')) return
  const repo = await projectRepo($, await $.session.cwd())
  if (repo) await $.fs.write(`${repo.shared}/${await $.session.id()}.review`, String(Date.now()))
}

async function reviewGate($: EngineInterface, command: string): Promise<{ deny?: string; done?: () => Promise<void> }> {
  if (!PUBLISH.test(command)) return {}
  const skip = command.includes(REVIEW_SKIP)
  try {
    const repo = await projectRepo($, await pushDir($, command, PUBLISH))
    if (!repo) return {}
    await ledgerLock // a subagent that just finished may still be being noted
    const sid = await $.session.id()
    if (liveLanes.size && !skip) return { deny: `house-rules stopped this release: ${liveLanes.size} lane(s) are still working. Wait for their reports, then join them.` }
    const agents = await agentsOf($, repo, sid)
    if (!agents.length) return {}
    const done = async () => { for (const f of ['agents', 'review']) await $.fs.remove(`${repo.shared}/${sid}.${f}`).catch(() => {}) }
    if (skip) return { done }
    const joined = JSON.parse(String(await $.fs.read(`${repo.shared}/joined.json`).catch(() => '{}'))) as Record<string, { status: string; at: number }>
    const loose = agents.filter(a => a.copy && !(joined[a.copy] && (joined[a.copy]!.status === 'held' || (joined[a.copy]!.status === 'joined' && joined[a.copy]!.at >= a.at))))
    if (loose.length) return { deny: `house-rules stopped this release: these lanes aren't in the project yet, or changed since they were joined:\n${loose.map(a => `- ${a.copy}${joined[a.copy!] ? ` (${joined[a.copy!]!.status})` : ''}`).join('\n')}\nJoin each with the parallel-work skill's Join-Lanes.ps1, or leave it out of this release with its -Hold and -Why.` }
    const last = Math.max(...agents.map(a => a.at))
    const reviewed = Number(await $.fs.read(`${repo.shared}/${sid}.review`).catch(() => 0))
    if (agents.length >= 2 && reviewed < last) return { deny: `house-rules stopped this release: ${agents.length} subagents of this chat changed this project since its last release, and no joint review has run since the last of them finished. (1) Start one subagent whose description begins "Joint review", over everything since the last release tag (\`git diff <last tag>\` plus new files), hunting for bugs where the pieces meet; tell it only to report, not edit. If another chat's work ships too, the same review covers it. (2) Fix what it finds in this chat. (3) Do one clean build and the project's smoke launch. (4) Run this same command again. Only if the owner says to skip the review, add \`# ${REVIEW_SKIP}\`.` }
    return { done }
  } catch (err) {
    return skip ? {} : { deny: `house-rules: the check for a joint review of this chat's subagents failed (${String(err).slice(0, 150)}), so this was stopped. If two or more subagents changed this project since its last release, review their changes together first; then re-run with \`# ${REVIEW_SKIP}\` added and tell the owner why.` }
  }
}

// Each identifier → the files (working tree, tracked and new) it sits in.
async function idFiles($: EngineInterface, top: string, ids: string[]) {
  const where = new Map<string, Set<string>>()
  if (!ids.length) return where
  const r = await $.process.run(['git', '-c', 'core.quotePath=false', 'grep', '--untracked', '-I', '-o', '-w', '-F', '-f', '-'], { cwd: top, stdin: ids.join('\n') + '\n', timeoutMs: 20000 })
  if (r.exitCode > 1) throw new Error('git grep failed')
  for (const line of r.stdout.split('\n')) {
    const i = line.lastIndexOf(':')
    if (i > 0) { const id = line.slice(i + 1).trim(); (where.get(id) ?? where.set(id, new Set()).get(id)!).add(line.slice(0, i)) }
  }
  return where
}

async function overlapGate($: EngineInterface, command: string): Promise<{ deny: string } | { context: string } | undefined> {
  const publish = PUBLISH.test(command)
  if ((!publish && !COMMIT.test(command)) || command.includes(OVERLAP_OK)) return undefined
  try {
    const repo = await projectRepo($, await pushDir($, command, publish ? PUBLISH : COMMIT))
    if (!repo) return undefined
    const now = await snapshot($, repo.top)
    if (!now) throw new Error("couldn't read git status/diff")
    const live = await liveFiles($, repo.top, now)
    const sid = await $.session.id()
    const ledgers = (await readLedgers($, repo.work)).filter(l => Date.now() - l.mtimeMs <= LEDGER_MS)
      .map(l => ({ ...l, files: refreshed(Object.fromEntries(Object.entries(l.files ?? {}).filter(([f]) => live(f))), now) }))
    const others = ledgers.filter(l => l.session !== sid && Object.keys(l.files).length)
    if (!others.length) return undefined
    if (!publish) {
      const staged = COMMIT_ALL.test(command) ? [...now.keys()] : (await git($, repo.top, '-c', 'core.quotePath=false', 'diff', '--cached', '--name-only'))?.split('\n')
      if (!staged) throw new Error("couldn't read the staged files")
      if (!staged.some(f => others.some(o => f in o.files))) {
        // owner's rule (2026-12-21): always bundle, never ship this chat's work by itself while another chat has work here
        const left = others.map(o => ({ name: o.title ?? o.session.slice(0, 8), files: Object.keys(o.files).filter(f => now.has(f) && !staged.includes(f)) })).filter(o => o.files.length)
        if (!left.length || !staged.filter(Boolean).length) return undefined
        return { deny: [
          `house-rules stopped this commit: another chat still has uncommitted work in this folder, and the owner's rule is to always bundle, never commit or release this chat's work by itself.`,
          ...left.map(o => `- chat "${o.name}": ${o.files.slice(0, 15).join(', ')}${o.files.length > 15 ? ` and ${o.files.length - 15} more` : ''}`),
          `Follow "Waiting on another chat": arm a watcher, let that chat finish, then ship both in one release (whichever chat releases, with this gate's checks). Only if that chat has stopped for good and the owner says to go ahead alone, re-run with \`# ${OVERLAP_OK}\` added.`,
        ].join('\n') }
      }
    }
    // This chat's side: its ledger, plus anything dirty that no other chat's ledger claims.
    const mine: Files = { ...(ledgers.find(l => l.session === sid)?.files ?? {}) }
    for (const [f, d] of now) if (!(f in mine) && !others.some(o => f in o.files)) mine[f] = await changeOf($, repo.top, d.hunks, f)
    const where = await idFiles($, repo.top, [...new Set([mine, ...others.map(o => o.files)].flatMap(s => Object.values(s).flatMap(c => c.ids)))])
    const found = others.map(o => ({ name: `"${o.title ?? o.session.slice(0, 8)}"`, files: Object.keys(o.files), ...overlap(mine, o.files, where) }))
    const list = (fs: string[]) => fs.slice(0, 15).join(', ') + (fs.length > 15 ? ` and ${fs.length - 15} more` : '')
    const step = publish ? 'release' : 'commit'
    const hits = found.filter(f => f.ranges.length || f.links.length)
    if (hits.length) return { deny: [
      `house-rules stopped this ${step}: another chat's unreleased work in this folder meets this chat's, and both would ship together.`,
      ...hits.flatMap(h => [`Chat ${h.name}:`, ...h.ranges.slice(0, 12).map(r => `- ${r}`), ...(h.links.length ? [`- identifiers both pieces of work touch: ${h.links.slice(0, 20).join(', ')}`] : [])]),
      `Before the ${step}: (1) run a subagent review over BOTH chats' changes together: give it \`git diff HEAD -- ${[...new Set(hits.flatMap(h => h.involved))].join(' ')}\` and each chat's line ranges above, and have it hunt for bugs where the two pieces of work interact; (2) fix what it finds; (3) do a clean build and the project's smoke launch; (4) add a line to the release notes saying what the owner should try by hand where the two chats' work meets; (5) re-run this same command with \`# ${OVERLAP_OK}\` appended.`,
    ].join('\n') }
    return { context: [
      `house-rules: this ${step} also carries another chat's unreleased work in this folder:`,
      ...found.map(f => `- chat ${f.name}: ${list(f.files)}` + (f.shared.length ? ` (also changed here: ${list(f.shared)}; no code overlap found: no changes within ${NEAR} lines of each other, no shared identifiers)` : ' (no overlap with this chat\'s files)')),
      `Name both chats' work in the changelog entry and in your reply.`,
    ].join('\n') }
  } catch (err) {
    return { deny: `house-rules: the check for another chat's work overlapping this one failed (${String(err).slice(0, 150)}), so this was stopped. Check by hand whether another chat's uncommitted changes in this folder meet this chat's (git status, git diff HEAD), then re-run with \`# ${OVERLAP_OK}\` added.` }
  }
}

// --- subagents for big pieces (owner's standing rule, nudged since 0.6.0) ------------------------
// The rule lives in the owner's CLAUDE.md; nothing checked it, so the owner kept having to remind Claude.
// A main-chat turn that reaches SUB_LIMIT tool calls without one Agent call gets one context line; a prompt that lists
// several pieces of work gets the routing rule up front (which pieces are worth a subagent, 0.7.0). Never blocks anything. Subagents' own calls carry an agentId: not counted.
const SUB_LIMIT = 40
const SUB_UNCOUNTED = /^(mcp__ccd_turn__|ToolSearch$)/ // the task list, wrap-up and tool loading aren't work
const LIST_LINE = /^\s*(?:\d+[.)]|[-*•])\s+\S/gm
let subCalls = 0
let subDelegated = false
let subNudged = false
const SUB_NUDGE = `house-rules: this turn has made ${SUB_LIMIT} tool calls in the main chat and none in a subagent. If a piece that will take 25 or more further steps is still ahead, the owner's standing rule sends it to a subagent (\`model: sonnet\` for a clear, narrow fix; model unset for a feature or a bug of unknown cause), and you say so in one line. If what's left is smaller, or is planning, checking or the final build and release, carry on here.`
const LIST_NUDGE = `house-rules: this prompt may list several pieces of work, or ask for a swarm. If it does: first list the pieces and the code each touches, and group the ones that meet in the same code. With 3 or more groups (2 if both are big), or when the owner says "swarm", load the parallel-work skill and run its Get-SwarmPlan.ps1, then follow its answer without asking: SWARM = start the lanes, ONE AT A TIME = the rule "Subagents: aimed, not for everything", ASK = the question box. If the owner asked for a swarm by name, swarm unless the PC has no room. Most short lists need no subagent at all.`

function subCount(tool: string, agentId: string | undefined) {
  if (agentId) return // a subagent's own call
  if (tool === 'Agent' || tool === 'Task') subDelegated = true
  else if (!SUB_UNCOUNTED.test(tool)) subCalls++
}

function subNudge(ran: ToolCallResult): ToolCallResult {
  if (subDelegated || subNudged || subCalls < SUB_LIMIT || ran.deny !== undefined) return ran
  subNudged = true
  return { ...ran, context: [...(ran.context ?? []), SUB_NUDGE] }
}

export const register: Register = on => {
  on('tool.call', async ($, e, next) => {
    noteTool(e)
    subCount(e.tool, e.agentId)
    if (waitAsked && (e.tool === 'Monitor' || ((e.tool === 'Bash' || e.tool === 'PowerShell') && (e as { run_in_background?: unknown }).run_in_background === true))) watcherArmed = true
    if (COMPUTER_USE.test(e.tool) && !(await isAway($))) return { deny: INPUT_DENY }
    if (e.agentId) agentCalls.set(e.agentId, (agentCalls.get(e.agentId) ?? 0) + 1)
    const lane = e.agentId ? await laneOf($, e.agentId) : undefined
    if (lane) {
      const reason = await laneGuard($, e, lane)
      if (reason) return { deny: reason }
    }
    if (e.tool === 'Agent' && (e as { isolation?: unknown }).isolation === 'worktree') return startLane($, e, next)
    if (e.tool === 'SendMessage') return wakeLane($, e, next)
    if (e.tool === 'AskUserQuestion') {
      // an answer picked in the question box ("Wait for the other chat") asks the same as a typed prompt
      const ran = await next(e)
      const answers = [...JSON.stringify(ran).matchAll(/=\\"([^"\\]*)\\"/g)].map(m => m[1]).join('. ')
      if (!asksToWait(answers)) return ran
      waitAsked = true; watcherArmed = false
      return { ...ran, context: [...(ran.context ?? []), WAIT_RULE] }
    }
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit') {
      const a = e as { file_path?: unknown; notebook_path?: unknown }
      const reason = await handsOffFile($, String(a.file_path ?? a.notebook_path ?? ''))
      if (reason) return { deny: reason }
    }
    if (e.tool !== 'Bash' && e.tool !== 'PowerShell') return subNudge(await focusWarning($, await next(e)))
    const command = String((e as { command?: unknown }).command ?? '')
    if (FAKE_INPUT.test(command) && !command.includes(INPUT_OK) && !(await isAway($))) return { deny: INPUT_DENY }
    const guarded = await repoGuard($, command)
    if (guarded) return { deny: guarded }
    if (PUSH.test(command) && !command.includes(PUSH_OK)) {
      const reason = await pushCheck($, command)
      if (reason) return { deny: reason }
    }
    if ((lane || liveLanes.size) && HEAVY.test(command)) {
      const full = await waitForRoom($)
      if (full) return { deny: full }
    }
    // a lane can't publish, and commits only in its own copy: the gates below are about the project folder
    const gate = lane ? undefined : await overlapGate($, command)
    const review = lane ? {} : await reviewGate($, command)
    const denied = [gate && 'deny' in gate ? gate.deny : undefined, review.deny].filter(Boolean)
    if (denied.length) return { deny: denied.join('\n\n') }
    running++
    let ran: ToolCallResult
    try { ran = await next(e) } finally { running--; lastEnd = Date.now() }
    if (gate && 'context' in gate) ran = { ...ran, context: [...(ran.context ?? []), gate.context] }
    if (ran.deny === undefined && !(ran as { isError?: boolean }).isError) await review.done?.() // a release that failed or was stopped keeps its proof for the next try
    if (/\b(git|gh)\b/.test(command)) refresh($).catch(() => {})
    return subNudge(await focusWarning($, ran))
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: `house-rules: its check failed, so this was stopped. Check by hand, then re-run with \`# ${PUSH_OK}\` or \`# ${INPUT_OK}\` added.` },
  )

  on('prompt.submit', async ($, e, next) => {
    subCalls = 0; subDelegated = false; subNudged = false
    const typed = e.text.replace(INJECTED, '')
    if (!e.command && !e.isMeta && HUMAN.includes(e.origin.kind) && ((typed.match(LIST_LINE)?.length ?? 0) >= 3 || /\bswarm/i.test(typed)))
      e = { ...e, context: [...(e.context ?? []), LIST_NUDGE] }
    if (!e.command && !e.isMeta && HUMAN.includes(e.origin.kind) && asksToWait(typed)) {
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

  on('turn.start', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined && !firstPrompt) firstPrompt = e.text.replace(/\s+/g, ' ').slice(0, 80)
    if (e.agentId && await laneOf($, e.agentId).catch(() => undefined)) { liveLanes.add(e.agentId); startingLanes.delete(e.agentId) } // also one woken by a message
    const ready = baseline($).catch(() => undefined)
    loops.set(e.agentId ?? '', { paths: new Set(), commands: [], ready })
    return ran
  })

  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    const loop = loops.get(e.agentId ?? '')
    loops.delete(e.agentId ?? '')
    if (e.agentId) liveLanes.delete(e.agentId)
    if (loop) attribute($, loop, e.agentId).catch(() => {})
    if (e.agentId && e.reason === 'answer') noteReview($, e.agentId).catch(() => {})
    if (e.agentId === undefined && waitAsked) {
      if (!watcherArmed) void $.prompt.submit({ text: WAIT_NUDGE }).catch(() => {})   // once: the next human prompt starts over
      waitAsked = false
    }
    refresh($).catch(() => {})
    if (home) syncChats($).catch(() => {})
    return ran
  })

  on('agent.spawn', async ($, e, next) => {
    const ran = await next(e)
    if (startingLanes.has(e.tool_use_id)) {
      if (ran.agentId) liveLanes.add(ran.agentId) // before it leaves startingLanes, so it's never uncounted
      startingLanes.delete(e.tool_use_id)
    }
    return ran
  })

  on('session.end', async ($, e, next) => {
    if (home) await syncChats($).catch(() => {})
    return next(e)
  })
}
