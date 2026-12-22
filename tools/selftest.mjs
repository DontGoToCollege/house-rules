// Runs the real hooks (hooks/register.ts) and Join-Lanes.ps1 against a throwaway project in the temp folder, with the engine faked.
//     node tools/selftest.mjs      prints what failed; exit code 1 if anything did. publish.ps1 runs it before a release.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { register } from '../hooks/register.ts'

const plugin = join(dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/')
const home = mkdtempSync(join(tmpdir(), 'house-rules-')).replace(/\\/g, '/')
const top = `${home}/Music/Claude/Projects/Sample`
let failed = 0, passed = 0
const check = (name, ok, got) => { if (ok) passed++; else { failed++; console.log(`FAIL ${name}${got === undefined ? '' : `: ${JSON.stringify(got)?.slice(0, 400)}`}`) } }
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }

// --- the faked engine ---
const agents = []
let room = { lanes: 2, limit: 'memory', ok: true, commitFreeGB: 20, ramFreeGB: 10, diskFreeGB: 50 }
const $ = {
  process: {
    run: async (argv, o = {}) => {
      if (o.timeoutMs > 600000) throw new Error('the engine allows ten minutes at most')
      if (argv[0] === 'cmd') return { exitCode: 0, stdout: home.replace(/\//g, '\\'), stderr: '' }
      if (argv.some(a => String(a).endsWith('pc-room.ps1'))) return { exitCode: 0, stdout: JSON.stringify(room), stderr: '' }
      if (argv[0] !== 'git') return { exitCode: 1, stdout: '', stderr: '' }
      const r = spawnSync(argv[0], argv.slice(1), { cwd: o.cwd, input: o.stdin, encoding: 'utf8' })
      return { exitCode: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
    },
    hookEnv: async () => ({ CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PID: '0' }),
    spawn: async function* () {},
  },
  fs: {
    read: async p => readFileSync(p, 'utf8'), write: async (p, t) => put(p, t), exists: async p => existsSync(p), remove: async p => rmSync(p),
    stat: async p => { const s = statSync(p); return { kind: s.isDirectory() ? 'dir' : 'file', size: s.size, mtimeMs: s.mtimeMs } },
    list: async p => readdirSync(p).map(name => { const s = statSync(join(p, name)); return { name, kind: s.isDirectory() ? 'dir' : 'file', mtimeMs: s.mtimeMs } }),
  },
  session: { cwd: async () => top, id: async () => 'chat1', info: async () => ({ transcriptPath: `${home}/none` }) },
  agent: { list: async () => agents }, ui: { status() {} }, prompt: { submit: async () => {} },
}
const hooks = {}
register((name, fn) => { hooks[name] = fn; return { catch() {} } })
const call = (e, next = async x => ({ result: 'ran', got: x })) => hooks['tool.call']($, { tool_use_id: `t${Math.random()}`, ...e }, next)
const say = text => hooks['prompt.submit']($, { text, origin: { kind: 'composer' } }, async e => (e.context ?? []).join('\n'))
const settle = () => new Promise(r => setTimeout(r, 800)) // turn.complete notes agents without being waited for

try {
  put(`${top}/app.cs`, Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n') + '\n')
  put(`${top}/other.cs`, 'other\n'); put(`${top}/CHANGELOG.md`, '# log\n'); put(`${top}/app.csproj`, '<Version>1.0.0</Version>\n')
  git(top, 'init', '-q', '-b', 'main')
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['core.autocrlf', 'false']]) git(top, 'config', k, v)
  git(top, 'add', '-A'); git(top, 'commit', '-qm', 'start'); git(top, 'tag', 'v1.0.0')
  const head = git(top, 'rev-parse', 'HEAD')
  await hooks['session.start']($, {}, async e => e)

  // --- what the owner types ---
  check('a plain message passes', (await say('hello there')) === '')
  check('a list of requests brings up the swarm check', (await say('1. fix a\n2. fix b\n3. add c')).includes('Get-SwarmPlan.ps1'))
  check('the word swarm does too', (await say('swarm these please')).includes('Get-SwarmPlan.ps1'))
  check('waiting on another chat is noticed', (await say('wait for the other chat to release')).includes('Waiting on another chat'))
  check('a session report is not the owner', !(await say('<side-sessions-event>wait for the other chat</side-sessions-event>')).includes('Waiting on another chat'))

  // --- how many agents (this project has no past agents, so the typical figures) ---
  const plan = (lanes, room = 8) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/parallel-work/Get-SwarmPlan.ps1`, '-Project', top, '-Lanes', lanes, '-Room', String(room), '-FiveHourUsed', '0', '-WeeklyUsed', '0'], { encoding: 'utf8' }).stdout
  for (const [name, lanes, want, room] of [
    ['eight small fixes share four agents', 'S,S,S,S,S,S,S,S', /^SWARM : 4 agents/],
    ['three small fixes are not worth it', 'S,S,S', /^ONE AT A TIME/],
    ['tied requests stay together', 'S+S,M,M,M', /^SWARM[\s\S]*1S\+2S/],
    ['no more agents than the PC has room for', 'M,M,M,M,M,M', /: 3 agents is the best/, 3],
    ['no room, no swarm', 'L,L,L,L', /^ONE AT A TIME/, 1],
    ['eight normal fixes get an agent each', 'M,M,M,M,M,M,M,M', /8 agents: .*best/],
  ]) { const got = plan(lanes, room); check(name, want.test(got), got) }

  // --- starting lanes: room for two, three asked for in one message ---
  const copies = ['one', 'two', 'three'].map(n => `${top}/.claude/worktrees/${n}`)
  const start = i => call({ tool: 'Agent', description: `lane ${i}`, prompt: 'do it', isolation: 'worktree', tool_use_id: `lane${i}` }, async x => {
    const r = await hooks['agent.spawn']($, { tool_use_id: `lane${i}`, prompt: x.prompt }, async () => {
      agents.push({ id: `a${i}`, cwd: copies[i], description: `lane ${i}`, status: 'running' })
      return { agentId: `a${i}` }
    })
    return { result: r, got: x }
  })
  const started = await Promise.all([start(0), start(1), start(2)])
  check('two lanes start', started.filter(r => !r.deny).length === 2, started)
  check('the third is refused', started.filter(r => r.deny?.includes('room for 2')).length === 1, started)
  check('a lane gets the lane rules and the commit', started[0].got?.prompt.startsWith('do it') && started[0].got.prompt.includes(head))
  check('the copies are hidden from git status', readFileSync(`${top}/.git/info/exclude`, 'utf8').includes('.claude/worktrees/'))
  for (const c of copies) git(top, 'worktree', 'add', '-q', '-b', c.split('/').at(-1), c)

  // --- what a lane may do ---
  const lane = (tool, input) => call({ tool, agentId: 'a0', ...input })
  const allowed = async (name, tool, input) => { const r = await lane(tool, input); check(`lane may ${name}`, !r.deny, r) }
  const refused = async (name, tool, input) => { const r = await lane(tool, input); check(`lane may not ${name}`, r.deny?.includes('a lane '), r) }
  await allowed('edit its copy', 'Edit', { file_path: `${copies[0]}/app.cs`.replace(/\//g, '\\') })
  await allowed('commit in its copy', 'Bash', { command: 'git add -A && git commit -m "x"' })
  await allowed('build', 'Bash', { command: 'dotnet build app.csproj' })
  await allowed('stop a process by ID', 'PowerShell', { command: 'Stop-Process -Id 1234' })
  await refused('edit the project folder', 'Edit', { file_path: `${top}/app.cs` })
  await refused('edit another copy', 'Write', { file_path: `${copies[1]}/app.cs` })
  await refused('edit the changelog', 'Edit', { file_path: `${copies[0]}/CHANGELOG.md` })
  await refused('start agents', 'Agent', { prompt: 'x' })
  await refused('push', 'Bash', { command: 'git push' })
  await refused('publish', 'PowerShell', { command: '.\\publish.ps1' })
  await refused('release', 'Bash', { command: 'gh release create v2' })
  await refused('stash', 'Bash', { command: 'git stash' })
  await allowed('mention a tag or a stash in a message', 'Bash', { command: 'git commit -m "Fix tag editing, add stash button"' })
  await refused('commit in the project folder', 'Bash', { command: `git -C "${top}" commit -am x` })
  await refused('close programs by name', 'PowerShell', { command: 'Get-Process FileHub | Stop-Process -Force' })
  room = { ...room, ok: false }
  check('a build with too little memory is held', (await lane('Bash', { command: 'dotnet build' })).deny?.includes('too low'))
  check('light commands go on', !(await lane('Bash', { command: 'git status' })).deny)
  room = { ...room, ok: true }

  // --- joining: two that fit, one that meets the first in the same line ---
  const change = (i, file, from, to) => {
    const p = `${copies[i]}/${file}`
    writeFileSync(p, readFileSync(p, 'utf8').replace(from, to)); git(copies[i], 'commit', '-qam', `lane ${i}`)
  }
  change(0, 'app.cs', 'line 5\n', 'line five\n'); git(copies[0], 'commit', '-q', '--amend', '-m', 'Café — lane 0'); change(1, 'app.cs', 'line 50\n', 'line fifty\n'); change(2, 'app.cs', 'line 5\n', 'line V\n')
  const joinLanes = (...a) => {
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/parallel-work/Join-Lanes.ps1`, '-Repo', top, ...a], { encoding: 'utf8' })
    return { code: r.status, out: r.stdout + r.stderr }
  }
  const release = (extra = '') => call({ tool: 'PowerShell', command: `.\\publish.ps1${extra}` })
  const finish = async id => { // one run of a subagent, three calls long
    await hooks['turn.start']($, { agentId: id, text: '' }, async e => e)
    for (const command of ['git diff', 'git log', 'git status']) await call({ tool: 'Bash', agentId: id, command })
    await hooks['turn.complete']($, { agentId: id, reason: 'answer' }, async e => e)
    await settle()
  }
  agents.push({ id: 'a2', cwd: copies[2], description: 'lane 2', status: 'running' })
  check('no release while no lane has finished yet', (await release()).deny?.includes('still working'))
  await finish('a0')
  check('no release while a lane is working', (await release()).deny?.includes('still working'))
  await finish('a1')
  check('no release before the lanes are joined', (await release()).deny?.includes("aren't in the project yet"))

  // two reported, two others take the room: waking a third is refused
  const wake = id => call({ tool: 'SendMessage', to: id, message: 'fix it' }, async x => { await hooks['turn.start']($, { agentId: id, text: '' }, async e => e); return { result: 'sent', got: x } })
  const woken = [await wake('a0'), await wake('a1'), await wake('a2')]
  check('a woken lane needs room too', !woken[0].deny && !woken[1].deny && woken[2].deny?.includes('room for 2'), woken)
  agents.find(a => a.id === 'a1').status = 'killed'
  check('a lane that died gives its place back', !(await wake('a2')).deny)
  agents.find(a => a.id === 'a1').status = 'running'
  for (const id of ['a0', 'a1', 'a2']) await finish(id)

  writeFileSync(`${top}/other.cs`, 'someone else is here\n')
  check('joining refuses a folder with uncommitted work', joinLanes('-Lanes', copies[0], '-Build', 'exit 0').code === 2)
  git(top, 'checkout', '-q', '--', 'other.cs')
  const other = joinLanes('-Lanes', copies[0], '-Build', `Set-Content '${top}/theirs.cs' 'mine'; git -C '${top}' add -A; git -C '${top}' commit -qm theirs`)
  check("another chat's commit during a join survives, and nothing goes in", other.code === 1 && /STOPPED/.test(other.out) && existsSync(`${top}/theirs.cs`) && git(top, 'log', '-1', '--format=%s') === 'theirs' && !readFileSync(`${top}/app.cs`, 'utf8').includes('line five'), other)
  const joined = joinLanes('-Lanes', copies.join(','), '-Build', 'if (-not (Test-Path app.cs)) { exit 1 }', '-Check', 'exit 0')
  const text = readFileSync(`${top}/app.cs`, 'utf8')
  check('different parts of one file both go in', text.includes('line five') && text.includes('line fifty'), joined)
  check('a title keeps its accents', git(top, 'log', '--format=%s').includes('Café — lane 0'), git(top, 'log', '--format=%s'))
  check('the same line is reported as a conflict', joined.code === 1 && /CONFLICT\s+three: .*app\.cs/.test(joined.out), joined)
  check('a conflict leaves the project clean', git(top, 'status', '--porcelain') === '')
  change(2, 'app.cs', 'line V\n', 'line 5\n'); change(2, 'other.cs', 'other\n', 'broken\n')
  const before = git(top, 'rev-parse', 'HEAD')
  const broke = joinLanes('-Lanes', copies[2], '-Build', "if ((Get-Content other.cs) -eq 'broken') { 'error: broken'; exit 1 }")
  check('a lane that breaks the build is taken back out',
    /BROKEN\s+three/.test(broke.out) && git(top, 'rev-parse', 'HEAD') === before && readFileSync(`${top}/other.cs`, 'utf8') === 'other\n', broke)
  change(2, 'app.csproj', '1.0.0', '1.0.1')
  check('a lane that changes the version is refused', /REFUSED\s+three: .*version/.test(joinLanes('-Lanes', copies[2], '-Build', 'exit 0').out))

  // --- the release needs every lane settled and a review that really ran ---
  await finish('a2')
  check('a lane left behind stops the release', (await release()).deny?.includes('three'))
  joinLanes('-Hold', copies[2], '-Why', 'next release')
  check('a check-only run is not a release', !(await release(' -CheckOnly')).deny)
  check('no release without a joint review', (await release()).deny?.includes('no joint review'))
  check('the old marker no longer passes', (await release(' # joint-review:ok')).deny?.includes('no joint review'))
  agents.push({ id: 'r', cwd: top, description: 'Joint review of the lanes', status: 'running' })
  await finish('r')
  await finish('a0')
  check('a lane that ran after joining has to be joined again', (await release()).deny?.includes('changed since'))
  const again = joinLanes('-Lanes', copies[0], '-Build', 'exit 0')
  check('joining a lane with nothing new is fine', again.code === 0 && /ALREADY IN\s+one/.test(again.out), again)
  check('but the review has to be newer than its run', (await release()).deny?.includes('no joint review'))
  await finish('r')
  await call({ tool: 'PowerShell', command: '.\\publish.ps1' }, async () => ({ result: 'the build failed', isError: true }))
  await call({ tool: 'PowerShell', command: '.\\publish.ps1' }, async () => ({ deny: 'another plugin said no' }))
  check('a failed or stopped release keeps the list', existsSync(`${top}/.git/claude-work/chat1.agents`))
  const shipped = await release()
  check('then the release goes through', !shipped.deny, shipped)
  check('and the list is emptied', !existsSync(`${top}/.git/claude-work/chat1.agents`))
  const cleaned = joinLanes('-CleanUp')
  check('clean-up removes joined copies and keeps a held one', !existsSync(`${top}/.claude/worktrees/_join`) && !existsSync(copies[0]) && !existsSync(copies[1]) && existsSync(copies[2]), cleaned)
} catch (err) { failed++; console.log(`FAIL the self-check itself: ${err.stack}`) }
finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) }
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
