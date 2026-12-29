// Runs the real hooks (hooks/register.ts) and Join-Lanes.ps1 against a throwaway project in the temp folder, with the engine faked.
//     node tools/selftest.mjs [part]   prints what failed; exit code 1 if anything did. publish.ps1 runs it before a release.
// Its parts (PARTS) don't depend on each other: without one named they all run at once, each with a throwaway project of its own.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { asRun } from '../hooks/heredoc.ts'
import { idFiles } from '../hooks/id-files.ts'
import { register } from '../hooks/register.ts'
import { testsIn } from '../hooks/test-time.ts'
import { isBuild } from '../hooks/trim-output.ts'

const PARTS = ['talk', 'lanes', 'overlap', 'projects', 'list', 'brief', 'proof', 'known', 'copy', 'holes', 'pcs', 'pcs-odd', 'trim', 'roles', 'shipped'], only = process.argv[2]
if (!only) {
  const codes = await Promise.all(PARTS.map(p => new Promise(done => {
    let out = ''; const run = spawn(process.execPath, [fileURLToPath(import.meta.url), p])
    for (const s of [run.stdout, run.stderr]) s.on('data', d => { out += d })
    run.on('close', code => { process.stdout.write(`${p}: ${out}`); done(code) })
  })))
  process.exit(codes.some(c => c !== 0) ? 1 : 0)
}
if (!PARTS.includes(only)) throw new Error(`no part ${only}: ${PARTS.join(', ')}`)

const plugin = join(dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/')
const home = mkdtempSync(join(tmpdir(), 'house-rules-')).replace(/\\/g, '/')
const top = `${home}/Music/Claude/Projects/Sample`
let failed = 0, passed = 0
const check = (name, ok, got) => { if (ok) passed++; else { failed++; console.log(`FAIL ${name}${got === undefined ? '' : `: ${JSON.stringify(got)?.slice(0, 400)}`}`) } }
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }

// --- the faked engine ---
const agents = [], said = []
let clock = 0, tick
let room = { lanes: 2, limit: 'memory', ok: true, commitFreeGB: 20, ramFreeGB: 10, diskFreeGB: 50 }
const $ = {
  process: {
    run: async (argv, o = {}) => {
      if (o.timeoutMs > 600000) throw new Error('the engine allows ten minutes at most')
      if (argv[0] === 'cmd') return { exitCode: 0, stdout: home.replace(/\//g, '\\'), stderr: '' }
      if (argv.some(a => String(a).endsWith('pc-room.ps1'))) return { exitCode: 0, stdout: JSON.stringify(room), stderr: '' }
      if (argv[0] !== 'git' && !argv.some(a => /(Check-Project|guest-spans|Run-Tests)\.ps1$/.test(a))) return { exitCode: 1, stdout: '', stderr: '' }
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
  agent: { list: async () => agents }, ui: { status() {} }, prompt: { submit: async p => { said.push(p.text) } },
  clock: { now: async () => clock, every: (_, fn) => { tick = fn; return { cancel() { tick = undefined } } } },
}
const hooks = {}
register((name, fn) => { hooks[name] = fn; return { catch() {} } })
const call = (e, next = async x => ({ result: 'ran', got: x })) => hooks['tool.call']($, { tool_use_id: `t${Math.random()}`, ...e }, next)
const say = text => hooks['prompt.submit']($, { text, origin: { kind: 'composer' } }, async e => (e.context ?? []).join('\n'))
const settle = () => new Promise(r => setTimeout(r, 800)) // turn.complete notes agents without being waited for

try {
  put(`${top}/app.cs`, Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n') + '\n')
  put(`${top}/other.cs`, 'other\n'); put(`${top}/CHANGELOG.md`, '# log\n'); put(`${top}/app.csproj`, '<Version>1.0.0</Version><Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors>\n')
  put(`${top}/README.md`, 'x\n'); put(`${top}/LICENSE`, 'x\n')
  git(top, 'init', '-q', '-b', 'main')
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['core.autocrlf', 'false']]) git(top, 'config', k, v)
  git(top, 'add', '-A'); git(top, 'commit', '-qm', 'start'); git(top, 'tag', 'v1.0.0')
  const head = git(top, 'rev-parse', 'HEAD')
  await hooks['session.start']($, {}, async e => e)

  if (only === 'talk') {
  // --- what the owner types ---
  check('a plain message passes', (await say('hello there')) === '')
  check('a list of requests brings up the swarm check', (await say('1. fix a\n2. fix b\n3. add c')).includes('Get-SwarmPlan.ps1'))
  check('the word swarm does too', (await say('swarm these please')).includes('Get-SwarmPlan.ps1'))
  check('waiting on another chat is noticed', (await say('wait for the other chat to release')).includes('Waiting on another chat'))
  for (const text of ['After other chat', 'can you wait for the other chat?', 'hold off until the FileHub chat is done', 'let the other chat finish first', 'do it once that session has released', 'i want you to wait on those other chats'])
    check(`a request to wait: ${text}`, (await say(text)).includes('Waiting on another chat'))
  for (const text of ["it needs to be able to go through blockers too because there's been times where it's like \"oh because this was waiting\" or \"it looked like you were doing something\" or whatever, doesnt matter just push the handoff to the next chat",
    'before anything, explain why everything took so long today, we had to go across 3-4 separate chats, many many subagents, and were all running about an hour each',
    'are you eating tokens waiting for the other chat?', 'after this chat start a new chat', 'once i drag it onto another tab it should open', "let's make these changes first before handoff"])
    check(`not a request to wait: ${text.slice(0, 50)}`, !(await say(text)).includes('Waiting on another chat'))
  await say('next task')
  let nudge; for (let i = 0; i < 40; i++) nudge = (await call({ tool: 'Read', file_path: 'x' })).context?.join() ?? nudge
  check('a long turn without a subagent is nudged to sonnet at medium effort', nudge?.includes('`model: sonnet`, `effort: medium` for a clear, narrow fix'), nudge)
  check('a session report is not the owner', !(await say('<side-sessions-event>wait for the other chat</side-sessions-event>')).includes('Waiting on another chat'))
  await say('wait for the other chat'); await hooks['turn.complete']($, { reason: 'answer' }, async e => e)
  check('a turn that waits without a watcher is not woken', !said.length, said)

  // --- a command that goes quiet ---
  const minutes = async n => { for (let i = 0; i < n * 2; i++) { clock += 30_000; tick?.(); await new Promise(r => setTimeout(r, 5)) } }
  const out = `${home}/job.output`; put(out, 'one\n')
  await call({ tool: 'PowerShell', command: 'build', description: 'Builds it', run_in_background: true }, async () => ({ result: `Output is being written to: ${out.replace(/\//g, '\\')}. You will be notified` }))
  const quick = async () => JSON.stringify(await call({ tool: 'Bash', command: 'dir' }, async () => ({ result: 'ok' })))
  await minutes(2); check('a job gets its three minutes', !(await quick()).includes('nothing new'))
  await minutes(2)
  const noted = await quick(); check('it rides along on the next command', noted.includes('nothing new') && noted.includes('Builds it') && noted.includes('job.output'), noted)
  check('once', !(await quick()).includes('nothing new'))
  put(out, 'one\ntwo\n'); await minutes(2); check('one that says something is left alone', !(await quick()).includes('nothing new'))
  await minutes(17); check('a note nothing carried never becomes a message', !said.length, said)
  check('it waits for the next command', (await quick()).includes('Builds it'))
  put(out, 'one\ntwo\n\n[exited with code 0]\n'); await minutes(20); check('a finished job is forgotten', !tick && !(await quick()).includes('nothing new'))
  let done; const slow = call({ tool: 'Bash', command: 'sleep 400' }, () => new Promise(r => { done = () => r({ result: 'ok' }) }))
  await new Promise(r => setTimeout(r, 300)); await minutes(9); check('a long command in the foreground says nothing', !said.length, said)
  done(); await slow

  // --- a builder that tests too long ---
  const tested = async (n, e) => JSON.stringify(await call({ tool: 'PowerShell', ...e }, async () => { clock += n * 60_000; return { result: 'ok' } }))
  const test = { agentId: 'plainAgent', command: 'powershell -File x/tools/tests/redo-app.ps1' }, over = "the owner's limit for a builder"
  check('nine minutes of tests are fine', !(await tested(9, test)).includes(over))
  check('building does not count', !(await tested(9, { ...test, command: 'dotnet build' })).includes(over))
  check('past ten it is told', (await tested(2, test)).includes('taken 11 minutes'))
  check('and the next test is refused', (await tested(1, test)).includes('"deny"'))
  check('not reading, committing or closing one', !(await tested(1, { ...test, command: 'cat x/tools/tests/redo-app.ps1; git commit -m "x --test"; ./App.exe --test --exit' })).includes('"deny"'))
  check('nor the safety set for files', !(await tested(1, { ...test, command: `${test.command} # tests:files-at-risk` })).includes('"deny"'))
  const turn = (text, agentId = 'plainAgent') => hooks['turn.start']($, { agentId, text }, async e => e)
  await turn('[SYSTEM NOTIFICATION - NOT USER INPUT] a command ended'); check('a notice is not new work', (await tested(1, test)).includes('"deny"'))
  await turn('now fix the two that failed'); check('the chat sending it on is', !(await tested(1, test)).includes('"deny"'))
  const fails = async (n, output, e = {}) => { for (let i = 0; i < n; i++) await call({ tool: 'PowerShell', ...test, ...e }, async () => ({ result: output })) }
  await fails(2, 'ok 1\nREDO: 2 bad'); check('two failures may be mended', !(await tested(0, test)).includes('"deny"'))
  await fails(3, 'ok 1\nREDO: 2 bad'); const third = await tested(0, test); check('three are the end of that script', third.includes('has failed 3 times'), third)
  check('but not of another', !(await tested(0, { ...test, command: 'powershell -File x/tools/tests/crop-app.ps1' })).includes('"deny"'))
  const later = `${home}/later.output`; put(later, 'busy\n')
  await call({ tool: 'PowerShell', agentId: 'patient', command: test.command, run_in_background: true }, async () => ({ result: `Output is being written to: ${later}. You will` }))
  clock += 11 * 60_000; check('a test in the background counts too', (await tested(0, { ...test, agentId: 'patient' })).includes('taken 11 minutes'))
  clock += 60 * 60_000; put(later, 'REDO: 0 bad\n[exited with code 0]\n'); utimesSync(later, new Date(), new Date(Date.now() - 66 * 60_000)); check('only until it ended', !(await tested(0, { ...test, agentId: 'patient' })).includes('"deny"'))
  for (const [command, want] of [['& "C:/a b/tools/tests/redo-app.ps1" -Only x', 'redo-app.ps1'], ['cd x; bash tools/tests/zip-ui.sh', 'zip-ui.sh'], ["cat > tools/tests/a.ps1 <<'E'\n& tools/tests/b.ps1 --test\nE", undefined], ['sed -i s/x/y/ tools/tests/a.ps1', undefined], ['cut -c1-90 tools/tests/a.ps1', undefined], ['tools/tests/a.ps1 -Only x', 'a.ps1'], ['powershell -File C:/t/scratchpad/try.ps1', 'try.ps1'], ['& "$sp\\wait.ps1" $sp', 'wait.ps1'], ['Start-Process a.exe "--test --tray"', '']])
    { const got = testsIn(command); check(`reads as a test: ${command.slice(0, 40)}`, got.runs === (want !== undefined) && (got.scripts[0] ?? '') === (want ?? ''), got) }
  check('a test script of its own counts too', (await tested(11, { agentId: 'other', command: 'powershell -File C:/x/scratchpad/try.ps1' })).includes(over))
  check('the chat itself is not counted', !(await tested(30, { command: test.command })).includes(over))

  // --- how many agents (this project has no past agents, so the typical figures) ---
  const plan = (lanes, room = 8, used = 0) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/parallel-work/Get-SwarmPlan.ps1`, '-Project', top, '-Lanes', lanes, '-Room', String(room), '-FiveHourUsed', String(used), '-WeeklyUsed', '0'], { encoding: 'utf8' }).stdout
  for (const [name, lanes, want, room] of [
    ['eight small fixes share four agents', 'S,S,S,S,S,S,S,S', /^SWARM : 4 agents/],
    ['three small fixes are not worth it', 'S,S,S', /^ONE AT A TIME/],
    ['tied requests stay together', 'S+S,M,M,M', /^SWARM[\s\S]*1S\+2S/],
    ['no more agents than the PC has room for', 'M,M,M,M,M,M', /: 3 agents is the best/, 3],
    ['no room, no swarm', 'L,L,L,L', /^ONE AT A TIME/, 1],
    ['eight normal fixes get an agent each', 'M,M,M,M,M,M,M,M', /8 agents: .*best/],
  ]) { const got = plan(lanes, room); check(name, want.test(got), got) }
  { const got = plan('L,L,L', 8, 95); check('little usage left is a warning, never a stop', /^SWARM/.test(got) && got.includes('USAGE: RISK'), got) }
  check('plenty of usage left', plan('M,M,M').includes('USAGE: fits'))
  { const got = plan('L-files-sonnet,L-sonnet-files,L,L'); check('-files and -sonnet go in either order, and two releases are timed', /^SWARM/.test(got) && /quick pieces out after about 49 min, file pieces after about 106\./.test(got), got) }
  { const got = plan('M-files,L,L,L,L'); check('file work never shares an agent', / \| 1M \| /.test(got), got) }
  { const got = plan('M,M,M,M,M,M,M,M'); check('quick pieces alone are timed as before', got.includes('8 agents: about 40 min') && !got.includes('Releases:'), got) }

  }
  if (only === 'trim') {
  // --- long build output is trimmed; everything else goes through as it was ---
  const lines = Array.from({ length: 400 }, (_, i) => i === 150 ? 'app.cs(3,1): error CS1002: ; expected' : i === 220 ? 'FIX no README' : i === 260 ? 'warning CS0168: unused' : `step ${i} compiling something long enough`)
  const long = lines.join('\n'), words = `Exit code 1\n${long}`
  const failing = { isError: true, result: `Error: ${words}`, text: words, ref: 7, context: ['from another gate'] }
  const passing = { result: { stdout: long, stderr: '' }, text: long, ref: 7, context: ['from another gate'] }
  const answered = { result: { stdout: long, stderr: 'error: on stderr', interrupted: false }, text: long, ref: 8 }
  const through = (command, given, e = {}) => call({ tool: 'Bash', command, ...e }, async () => given)
  const saved = text => text.match(/All of it is in (.+?) : /)?.[1]
  // the first trim of a session sweeps the folder, without being waited for and whatever a delete does
  const old = name => { const p = `${home}/house-rules-output/${name}`; put(p, 'x'); const then = new Date(Date.now() - 8 * 86400_000); utimesSync(p, then, then); return p }
  const [gone, locked, other] = ['gone.txt', 'locked.txt', 'other.log'].map(old); const fresh = `${home}/house-rules-output/fresh.txt`; put(fresh, 'x')
  const { list, remove } = $.fs; let listed
  const held = new Promise(r => { listed = r })
  $.fs.list = async p => { await held; return list(p) }; $.fs.remove = async p => { if (p.endsWith('locked.txt')) throw new Error('in use'); return remove(p) }
  check('the first trim does not wait for the sweep', (await through('dotnet build', passing)).result?.stdout.includes('[house-rules trimmed') && existsSync(gone))
  listed(); await settle()
  check('it drops saved output over a week old', !existsSync(gone))
  check('and nothing newer, nothing else, past one it cannot delete', existsSync(fresh) && existsSync(other) && existsSync(locked))
  $.fs.list = list; $.fs.remove = remove
  const later = old('later.txt'); await through('dotnet build', passing); await settle()
  check('only on the first trim', existsSync(later))
  const passes = await through('npm test', { result: { stdout: Array.from({ length: 600 }, (_, i) => `test number ${i} passed`).join('\n'), stderr: '' } })
  check('passed lines that are cut are not counted as errors', passes.result?.stdout.includes('[house-rules trimmed') && !passes.result.stdout.includes('more error/warning'), passes.result?.stdout?.slice(-200))
  const odd = await through('dotnet build', { result: { stdout: lines.map((l, i) => i === 180 ? 'fatal: not a git repository' : i === 200 ? 'REDO: 2 bad' : l).join('\n'), stderr: '' } })
  check('fatal and bad lines are kept', odd.result?.stdout.includes('fatal: not a git') && odd.result.stdout.includes('REDO: 2 bad'))
  const red = await through('cd x && dotnet build app.csproj 2>&1', passing)
  check('a long build is trimmed', red.result?.stdout.length < long.length / 2 && red.ref === undefined, red)
  check('it keeps the other context', !red.isError && red.context?.[0] === 'from another gate', red)
  for (const part of ['step 0 ', 'error CS1002', 'FIX no README', 'warning CS0168', 'step 399 ', 'lines left out]']) check(`it keeps: ${part}`, red.result.stdout.includes(part))
  check('and not the middle', !red.result.stdout.includes('step 100 '))
  check('the full output is in the file it names', saved(red.result.stdout) && readFileSync(saved(red.result.stdout), 'utf8') === long, saved(red.result.stdout))
  const green = await through('dotnet publish -c Release', answered)
  check('an answered one keeps its record, stderr folded in', green.result?.stdout.includes('error: on stderr') && green.result.stderr === '' && green.result.interrupted === false && green.result.stdout.length < long.length / 2 && !green.isError && green.ref === undefined && green.text === undefined, green)
  check('saved with both', readFileSync(saved(green.result.stdout), 'utf8') === `${long}\nerror: on stderr`)
  const many = await through('npm test', { result: { stdout: Array.from({ length: 900 }, (_, i) => `error ${i}`).join('\n'), stderr: '' } })
  check('a flood of errors is capped, and says by how many', many.result.stdout.includes('[752 more error/warning lines'), many.result?.stdout?.slice(-200))
  const untouched = async (name, command, given = passing, e) => { const got = await through(command, given, e); check(`untouched: ${name}`, got === given, got) }
  await untouched('a failed build', 'dotnet build', failing)
  await untouched('a result that is only text', 'dotnet build', { result: words, text: words })
  await untouched('one with the error flag and a record', 'dotnet build', { ...passing, isError: true })
  await untouched('short output', 'dotnet build', { result: { stdout: 'x', stderr: '' } })
  await untouched('a command that is no build', 'cat publish.ps1')
  await untouched('the escape hatch', 'dotnet build # full-output:ok')
  await untouched('a background command', 'dotnet build', passing, { run_in_background: true })
  await untouched('one moved to the background', 'dotnet build', { result: { stdout: long, stderr: '', backgroundTaskId: 'b1' } })
  await untouched('one the engine already saved', 'dotnet build', { result: { stdout: long, stderr: '', persistedOutputPath: 'x' } })
  await untouched('a refused call', 'dotnet build', { deny: long })
  const write = $.fs.write; $.fs.write = async () => { throw new Error('disk full') }
  await untouched('when the file cannot be saved', 'dotnet build')
  $.fs.write = write
  for (const [command, want] of [['dotnet build', true], ['& "C:\\Program Files\\dotnet\\dotnet.exe" test', true], ['.\\publish.ps1 -CheckOnly', true], ['powershell -NoProfile -File "C:/a b/skills/pc-testing/Run-Tests.ps1" -Project x', false], ['.\\publish.ps1; & "C:/a b/Run-Tests.ps1" -Project x', false], ['git add -A; git commit -m "add diff view"; ./publish.ps1', true], ['$out = npm run build:prod', true], ['pnpm test | tail -50', true], ['cargo test', true], ['node tools/selftest.mjs trim', true], ['& $exe --selftest', true], ['bash -c "cd x && msbuild a.sln"', true], ['bash tools/tests/zip-ui.sh', true],
    ['cat publish.ps1', false], ['grep msbuild build.log', false], ['git log --grep "dotnet build"', false], ['git -C x diff publish.ps1', false], ['gh run view 5 --log', false], ['echo --selftest', false], ['git commit -m "fix; dotnet build"', false], ['dotnet build | grep error', false], ['dotnet build; cat notes.txt', false], ['dotnet build; tail -n 300 build.log', false], ['dotnet build; head -20 build.log', false], ['dotnet build && tail build.log', false], ['dotnet build | tail -n 300 2>&1', true], ['dotnet build 2>&1 | head -50', true], ['dotnet test | tail -n +5 2>/dev/null', true], ['Get-Content publish.ps1', false], ['node -e "1"', false], ['npm install', false], ["cat > a.sh <<'E'\ndotnet build\nE", false]])
    check(`${want ? 'a' : 'no'} build: ${command}`, isBuild(command) === want)
  }
  if (only === 'roles') {
  // --- heredoc text that nothing runs isn't a release ---
  const body = 'x = """\ngh release create v1\n.\\publish.ps1\n"""'
  const doc = (before, after = '', q = "'", inside = body) => `${before} <<${q}EOF${q}\n${inside}\nEOF${after}`
  for (const [name, command] of [['a script for Python, then run', doc('cd x; cat > s.py', '\npython s.py')], ['one fed to Python', doc('python -')], ['one fed to Node', doc('cd x && node')],
    ['a commit message', doc('git commit -m "$(cat', '\n)"')], ['one on standard input', doc('git commit -F -')], ['notes, only written', doc('cat > notes.md', '\ngit add notes.md')], ['a shell script nothing runs', doc('cat > later.sh', '\necho done')]])
    check(`not a release: ${name}`, !asRun(command).includes('publish.ps1') && !asRun(command).includes('gh release'), asRun(command))
  for (const [name, command] of [['fed to bash', doc('bash')], ['fed to PowerShell', doc('powershell -Command -')], ['piped to a shell', doc('cat', '', "'").replace('\n', ' | bash\n')], ['written and run', doc('cat > s.sh', '\nbash s.sh')],
    ['written and run directly', doc('cat > s.sh', '\n./s.sh')], ['a file with no ending, run', doc('cat > go', '\nbash go')], ['a .py given to a shell', doc('cat > s.py', '\nsh s.py')], ['an argument of bash -c', doc('bash -c "$(cat', '\n)"')],
    ['one the shell expands', doc('cat > s.py', '', '', '$(.\\publish.ps1)')], ['sent to another computer', doc('ssh box')], ['shown, not written', doc('cat')]])
    check(`still a release: ${name}`, asRun(command).includes('publish.ps1'), asRun(command))

  // --- what a reviewer and a releaser can't do ---
  const list = `${top}/tools/tests/checks.json`, self = `${top}/src/SelfTest.cs`, script = `${top}/tools/tests/a.ps1`
  const two = '{\n  "build": "b",\n  "checks": [\n    { "name": "a", "run": "x", "covers": ["src/*"] }\n  ]\n}\n'
  put(list, two); put(self, 'Check(1);\nCheck(2);\n'); put(script, 'if ($x) { exit 1 }\n'); put(`${top}/app.csproj`, '<Version>1.0.0</Version>\n<A>1</A>\n'); put(`${top}/.claude/checks.json`, '{"rules":[{"find":"a"}]}')
  for (const [id, description] of [['rev', 'Review the change'], ['joint', 'Joint review of the lanes'], ['safety', 'Safety review'], ['rel', 'Release 1.0.1'], ['both', 'Review and release'], ['fixer', 'Fix review findings'], ['builder', 'Build the feature']]) agents.push({ id, description })
  const by = (agentId, tool, input) => call({ tool, agentId, ...input })
  const no = async (who, name, tool, input) => { const r = await by(who, tool, input); check(`${who} may not ${name}`, /a (reviewer|releaser) doesn't/.test(r.deny ?? ''), r) }
  const yes = async (who, name, tool, input) => { const r = await by(who, tool, input); check(`${who} may ${name}`, !r.deny, r) }
  const edit = (file_path, old_string, new_string) => ({ file_path, old_string, new_string })
  for (const who of ['rev', 'joint', 'safety', 'both']) await no(who, 'drop a self-test line', 'Edit', edit(self.replace(/\//g, '\\'), 'Check(2);\n', ''))
  await no('rev', 'change one', 'Edit', edit(self, 'Check(2)', 'Check(3)'))
  await no('rev', 'change a test script', 'Edit', edit(script, 'exit 1', 'exit 0'))
  await no('rev', 'write over it', 'Write', { file_path: script, content: 'exit 0\n' })
  await no('rev', 'let a check wait', 'Edit', edit(list, '"covers": ["src/*"] }', '"covers": ["src/*"], "canWait": true }'))
  await no('rev', 'drop a check', 'Write', { file_path: list, content: '{"build":"b","checks":[]}' })
  await no('rev', "change the project's own rules", 'Write', { file_path: `${top}/.claude/checks.json`, content: '{"rules":[]}' })
  for (const command of ['rm tools/tests/a.ps1', 'Remove-Item -Recurse tools\\tests', 'git rm -q src/SelfTest.cs', 'git checkout HEAD~1 -- tools/tests/checks.json', 'sed -i s/1/0/ tools/tests/a.ps1', "echo '{}' > .claude/checks.json", '"x" | Set-Content tools\\tests\\a.ps1'])
    await no('rev', command, 'Bash', { command })
  for (const command of ['cat tools/tests/a.ps1', 'powershell -File tools/tests/a.ps1 > run.log 2>&1', './App.exe --selftest > selftest.log', 'git diff HEAD~1 -- tools/tests', "sed -n '1,5p' tools/tests/a.ps1", 'rm dist/old.exe; git log --oneline -- tools/tests'])
    await yes('rev', command, 'Bash', { command })
  await yes('rev', 'add a self-test line', 'Edit', edit(self, 'Check(2);\n', 'Check(2);\nCheck(3);\n'))
  put(self, 'Check(1);\nCheck(2);\nCheck(3);\n')
  await yes('rev', 'mend the line it added', 'Edit', edit(self, 'Check(3)', 'Check(4)'))
  await yes('rev', 'add a check', 'Edit', edit(list, '["src/*"] }\n', '["src/*"] },\n    { "name": "b", "run": "y", "covers": ["src/*"] }\n'))
  await yes('rev', 'write a new test script', 'Write', { file_path: `${top}/tools/tests/new.ps1`, content: 'exit 1\n' })
  await yes('rev', 'fix app code', 'Edit', edit(`${top}/app.csproj`, '<A>1</A>', '<A>2</A>'))
  await yes('rel', 'raise the version', 'Edit', edit(`${top}/app.csproj`, '1.0.0', '1.0.1'))
  await yes('rel', 'write the changelog', 'Write', { file_path: `${top}/CHANGELOG.md`, content: '# new\n' })
  await no('rel', 'edit app code', 'Edit', edit(`${top}/app.csproj`, '<A>1</A>', '<A>2</A>'))
  await no('rel', 'write an app file', 'Write', { file_path: `${top}/new.cs`, content: 'x' })
  await no('both', 'write one by a heredoc', 'Bash', { command: "cat > src/A.cs <<'E'\nx\nE" })
  await yes('rel', 'revert a piece', 'Bash', { command: 'git revert --no-edit abc123 && git checkout v1.0.0 -- src/A.cs' })
  await yes('rel', 'keep its build output', 'Bash', { command: 'dotnet build > build.log 2>&1; sed -i s/1.0.0/1.0.1/ app.csproj' })
  await yes('fixer', 'change a check', 'Edit', edit(script, 'exit 1', 'exit 2'))
  await yes('builder', 'change a check', 'Write', { file_path: script, content: 'exit 0\n' })
  check('nor is the chat held', !(await call({ tool: 'Write', file_path: script, content: 'exit 0\n' })).deny)
  agents.push({ id: 'faulty', description: 'Review it' }); const { read } = $.fs; $.fs.read = async () => { throw new Error('locked') }
  await yes('faulty', 'carry on when the guard itself fails', 'Write', { file_path: script, content: 'exit 0\n' })
  $.fs.read = read
  }
  if (only === 'brief') {
  // --- the testing steps in an agent's prompt ---
  const sent = async (e = {}) => { let got; await call({ tool: 'Agent', description: 'x', prompt: 'do it', ...e }, async x => { got = x.prompt; return { result: 'ran' } }); return got }
  const mark = 'Testing (added by house-rules)', count = (text, part) => text.split(part).length - 1
  check('no test list: the prompt is left alone', (await sent()) === 'do it')
  put(`${top}/tools/tests/checks.json`, '{"checks":[]}')
  const got = await sent()
  check('a project with a test list: the builder gets the steps', got.startsWith('do it') && got.includes(mark) && got.includes('10 minutes') && got.includes('three tries') && got.includes(`"${plugin}/skills/pc-testing/Run-Tests.ps1" -Project "<folder>" -Prove`) && got.includes('house-rules:pc-testing'), got)
  check('not twice', count(await sent({ prompt: got }), mark) === 1)
  check('a reviewer is told its ban, once', count(await sent({ description: 'Joint review' }), 'Reviewer (house-rules)') === 1 && count(await sent({ description: 'Joint review', prompt: await sent({ description: 'Joint review' }) }), 'Reviewer (house-rules)') === 1)
  const shipper = await sent({ description: 'Review and release' }); check('who does both gets both', shipper.includes('Reviewer (house-rules)') && shipper.includes('Releaser (house-rules)'), shipper)
  for (const subagent_type of ['Explore', 'Plan', 'web-fetch', 'claude-code-guide', 'statusline-setup']) check(`not for ${subagent_type}`, (await sent({ subagent_type })) === 'do it')
  const lane = await sent({ isolation: 'worktree', tool_use_id: 'brief-lane' })
  check('a lane gets them once, with its rules', count(lane, mark) === 1 && count(lane, '10 minutes') === 1 && lane.includes('three tries per test script') && lane.includes('-Prove') && lane.includes('Lane rules'), lane)
  put(`${home}/Music/Claude/Projects/Bare/x.txt`, 'x')
  const elsewhere = `work in ${home.replace(/\//g, '\\')}\\Music\\Claude\\Projects\\Bare and change it`
  check('the project the prompt names decides: none without a list', (await sent({ prompt: elsewhere })) === elsewhere)
  rmSync(`${top}/tools`, { recursive: true }); put(`${home}/Music/Claude/Projects/Bare/tools/tests/checks.json`, '{}')
  check('and one with a list, from a folder without', (await sent({ prompt: elsewhere })).includes(mark))
  }
  if (only === 'lanes') {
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
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/parallel-work/Join-Lanes.ps1`, '-Repo', top, ...a, ...(a.includes('-Lanes') && !a.includes('-Start') ? ['-Start', 'none'] : [])], { encoding: 'utf8' })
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
  const unstarted = joinLanes('-Lanes', copies[0], '-Build', 'exit 0', '-Start', '')
  check('joining needs -Start', unstarted.code === 2 && unstarted.out.includes('-Start none'), unstarted)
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
  const shut = joinLanes('-Lanes', copies[2], '-Build', 'exit 0', '-Start', "if ((Get-Content other.cs) -eq 'broken') { exit 1 }")
  check('a lane the app no longer starts with is taken back out', /BROKEN\s+three: the app doesn't start/.test(shut.out) && git(top, 'rev-parse', 'HEAD') === before && text === readFileSync(`${top}/app.cs`, 'utf8'), shut)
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
  const listed = () => JSON.parse(readFileSync(`${top}/.git/claude-work/chat1.agents`, 'utf8'))
  const onlyHeld = () => listed().length === 1 && listed()[0].id === 'a2' && listed()[0].held === true
  check('and only the held lane stays on the list', onlyHeld(), listed())
  const cleaned = joinLanes('-CleanUp')
  check('clean-up removes joined copies and keeps a held one', !existsSync(`${top}/.claude/worktrees/_join`) && !existsSync(copies[0]) && !existsSync(copies[1]) && existsSync(copies[2]), cleaned)

  // --- the held lane: no part of other releases, and its own release needs its own review ---
  const alone = await release()
  check('a lane still held does not block a release it is not in', !alone.deny && onlyHeld(), alone)
  agents.push({ id: 'b', cwd: top, description: 'builder', status: 'running' })
  await hooks['turn.start']($, { agentId: 'b', text: '' }, async e => e)
  await call({ tool: 'Edit', agentId: 'b', file_path: `${top}/CHANGELOG.md` }, async () => { writeFileSync(`${top}/CHANGELOG.md`, '# log\n- unrelated\n'); return { result: 'ok' } })
  await hooks['turn.complete']($, { agentId: 'b', reason: 'answer' }, async e => e)
  await settle()
  const unrelated = await release()
  check('nor with one other agent beside it, which needs no review', !unrelated.deny && onlyHeld(), unrelated)
  git(top, 'checkout', '-q', '--', 'CHANGELOG.md')
  await wake('a2'); await finish('a2')
  check('a held lane that runs again is listed once, still held', onlyHeld(), listed())
  check("the owner's skip keeps it on the list", !(await release(' # joint-review:owner-skipped')).deny && onlyHeld(), listed())
  git(copies[2], 'reset', '-q', '--hard', head); change(2, 'other.cs', 'other\n', 'later\n')
  const late = joinLanes('-Lanes', copies[2], '-Build', 'exit 0', '-Start', 'exit 0')
  check('a held lane can be joined later, without running again', late.code === 0 && /JOINED\s+three: lane 2/.test(late.out), late)
  check('its release needs a review of its own, though it is the only agent', (await release()).deny?.includes('no joint review'))
  await finish('r')
  const second = await release()
  check('and then goes through, emptying the list', !second.deny && !existsSync(`${top}/.git/claude-work/chat1.agents`), second)

  // --- a version number and the changelog are nothing to review; a review that edits still counts ---
  put(`${top}/app.manifest`, '<assemblyIdentity version="1.0.0.0" name="Sample.app"/>\n'); git(top, 'add', '-A'); git(top, 'commit', '-qm', 'clean')
  const rewrite = (f, from, to) => writeFileSync(`${top}/${f}`, readFileSync(`${top}/${f}`, 'utf8').replace(from, to))
  const work = async (id, changes, { description = 'builder', commit } = {}) => { // one run of a subagent that edits
    if (!agents.some(a => a.id === id)) agents.push({ id, cwd: top, description, status: 'running' })
    await hooks['turn.start']($, { agentId: id, text: '' }, async e => e)
    await call({ tool: 'Bash', agentId: id, command: 'git diff' }); await call({ tool: 'Bash', agentId: id, command: 'git status' })
    for (const [f, from, to] of changes) await call({ tool: 'Edit', agentId: id, file_path: `${top}/${f}` }, async () => { from === undefined ? put(`${top}/${f}`, to) : rewrite(f, from, to); return { result: 'ok' } })
    if (commit) await call({ tool: 'Bash', agentId: id, command: commit }, async () => { git(top, 'add', '-A'); git(top, 'commit', '-qm', id); return { result: 'ok' } })
    await hooks['turn.complete']($, { agentId: id, reason: 'answer' }, async e => e)
    await settle()
  }
  const noted = id => existsSync(`${top}/.git/claude-work/chat1.agents`) && listed().some(a => a.id === id)
  const bump = (from, to) => [['app.csproj', `>${from}<`, `>${to}<`], ['app.manifest', `"${from}.0"`, `"${to}.0"`], ['CHANGELOG.md', '# log\n', `# log\n- ${to}\n`]]
  rewrite('app.csproj', /<Version>[\d.]+<\/Version>/, '<Version>1.0.0</Version>\n'); git(top, 'commit', '-qam', 'own line')
  await work('one', [['app.cs', 'line 7\n', 'line seven\n'], ['src/New.cs', undefined, 'class New {}\n']]); await work('two', [['other.cs', /.*/, 'two']])
  await work('fresh-review', [['app.cs', 'line 8\n', 'line eight\n']], { description: 'Joint review of everything since the last tag' })
  const reviewed = await release()
  check('a joint review that also edits satisfies the gate', !reviewed.deny, reviewed)
  for (const commit of [undefined, 'git add -A; git commit -m release']) {
    const n = commit ? 3 : 2, how = commit ? ' and commits it all' : ''
    await work(`m${n}`, [['app.cs', `line ${n}0\n`, `line ${n}0!\n`], ['src/New.cs', 'class', `/*${n}*/class`]]); await work(`p${n}`, [['other.cs', /$/, `${n}`]])
    await work('fresh-review', [], {})
    for (const c of ['git diff', 'git log', 'git status']) await call({ tool: 'Bash', agentId: 'fresh-review', command: c })
    await work('fresh-review', [])
    await work(`bumper${n}`, bump(`1.0.${n - 2}`, `1.0.${n - 1}`), { commit })
    check(`an agent that only raises the version and writes the changelog${how} is not noted`, !noted(`bumper${n}`), listed())
    const out = await release()
    check(`so the review still stands${how}`, !out.deny, out)
  }
  await work('c', [['app.cs', 'line 40\n', 'line forty\n']]); await work('d', [['other.cs', /$/, 'd']]); await work('fresh-review', [])
  for (const [id, what, changes, options] of [['code', 'a line of code beside the version', [['app.csproj', '>1.0.2<', '>1.0.3<'], ['app.cs', 'line 41\n', 'line x\n']]],
    ['newfile', 'a new file', [['src/Extra.cs', undefined, 'x\n']]], ['dirty', 'a file another agent left new', [['src/Extra.cs', 'x', 'y']]],
    ['beside', 'more on the version line', [['app.csproj', '</Version>', '</Version><A>1</A>']]], ['sneaks', 'code it committed itself', [['app.cs', 'line 42\n', 'line y\n']], { commit: 'git commit -am x' }],
    ['undo', 'a change of another agent taken back', [['app.cs', 'line y\n', 'line 42\n']]]]) {
    await work(id, changes, options); check(`still counted: ${what}`, noted(id), listed())
  }
  check('and the release wants a new review', (await release()).deny?.includes('no joint review'))

  }
  if (only === 'overlap') {
  // --- the search behind the overlap check: many names at once, and names that are part of others ---
  const many = Array.from({ length: 3000 }, (_, i) => `someName_${i}`)
  put(`${top}/names.cs`, `${many.join('\n')}\nFoo.Bar my-name XFooX\n`); put(`${top}/names2.cs`, 'Foo\n')
  const began = Date.now(), found = await idFiles($, top, [...many, 'Foo', 'Foo.Bar', 'my-name', 'not_there'])
  check('3,000 names are searched in seconds', Date.now() - began < 10000 && many.every(n => found.get(n)?.has('names.cs')), Date.now() - began)
  check('a dotted name, its first half and a name with a dash are told apart',
    found.get('Foo.Bar')?.has('names.cs') && found.get('Foo')?.has('names2.cs') && found.get('my-name')?.has('names.cs') && !found.has('not_there'), [...found].filter(([n]) => !n.startsWith('someName')))
  rmSync(`${top}/names.cs`); rmSync(`${top}/names2.cs`)
  const commit = command => call({ tool: 'Bash', command })
  check('a folder in a variable is read from the command', !(await commit(`W="${top}"; git -C "$W" commit -m x`)).deny)
  check('one that is set elsewhere gets a clear reason', (await commit('git -C "$W" commit -m x')).deny?.includes('without a variable'))

  // --- another chat's note about a file this chat is changing now ---
  git(top, 'add', '-A'); git(top, 'commit', '-qm', 'released', '--allow-empty')
  const note = (at, hash = 'gone') => put(`${top}/.git/claude-work/chat2.json`, JSON.stringify({ session: 'chat2', title: 'The other', updated: at, files: { 'app.cs': { hunks: [{ start: 9, end: 9, hash }], ids: [], at } } }))
  writeFileSync(`${top}/app.cs`, readFileSync(`${top}/app.cs`, 'utf8').replace('line 9\n', 'line nine\n'))
  git(top, 'commit', '-qam', 'their work'); git(top, 'tag', 'v1.1.0')
  writeFileSync(`${top}/app.cs`, readFileSync(`${top}/app.cs`, 'utf8').replace('line 10\n', 'line ten\n'))
  note(Date.now() - 3600000)
  const past = await commit(`git -C "${top}" commit -am mine`)
  check('work that shipped since no longer counts as theirs', !past.deny && !past.context, past)
  note(Date.now() + 5000)
  const open = await commit(`git -C "${top}" commit -am mine`)
  check('work noted after the last release does', open.context?.join().includes('The other'), open)
  rmSync(`${top}/.git/claude-work/chat2.json`); git(top, 'checkout', '-q', '--', 'app.cs')

  }
  if (['projects', 'list', 'proof', 'known', 'copy', 'holes', 'pcs', 'pcs-odd', 'shipped'].includes(only)) {
  // --- the project check: a second project, released once with one file already too big ---
  const rules = `${home}/Music/Claude/Projects/Rules`
  const lines = n => 'x\n'.repeat(n)
  put(`${rules}/README.md`, 'See `old.cs`, `elsewhere.cs` and `<name>.cs`.\n'); put(`${rules}/LICENSE`, 'x\n'); put(`${rules}/old.cs`, 'x\n')
  put(`${rules}/src/Big.cs`, lines(900)); put(`${rules}/src/App.csproj`, '<Nullable>enable</Nullable><TreatWarningsAsErrors>true</TreatWarningsAsErrors>')
  const part = (name, space, cls) => put(`${rules}/src/${name}.cs`, `namespace ${space};\npublic sealed partial class ${cls} : Base\n${lines(700)}`)
  for (const n of [1, 2, 3]) { part(`Wide.${n}`, 'App', 'Wide'); part(`SelfTest.${n}`, 'App', 'SelfTest') }
  part('Wide.Other', 'App.Other', 'Wide'); put(`${rules}/docs/notes/area.md`, 'x'.repeat(13000)); put(`${rules}/docs/notes/small.md`, 'x')
  git(rules, 'init', '-q', '-b', 'main')
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['core.autocrlf', 'false']]) git(rules, 'config', k, v)
  git(rules, 'add', '-A'); git(rules, 'commit', '-qm', 'start'); git(rules, 'tag', 'v1.0.0')
  const publish = (extra = '') => call({ tool: 'PowerShell', command: `& "${rules}/publish.ps1"${extra}` })
  if (only === 'projects') {
  const fine = await publish()
  check('a big file that did not grow may ship', !fine.deny, fine)
  const told = (fine.context ?? []).join('\n')
  check('a passing release warns of a class spread too wide', told.includes('class Wide is 2106 lines over 3 files'), fine)
  check('and of a long area note', told.includes('docs/notes/area.md is 13000 bytes'), fine)
  check('and of nothing else', told.split('\nNOTE ').length === 4, fine) // those two and Big.cs
  // everything wrong at once (each check takes over a second): every line named, and nothing else
  put(`${rules}/src/Big.cs`, lines(901)); put(`${rules}/src/New.cs`, lines(801)); put(`${rules}/CLAUDE.md`, 'x'.repeat(11000))
  put(`${rules}/src/App.csproj`, '<Project><UseWPF>true</UseWPF></Project>'); put(`${rules}/src/A.cs`, 'fine\nBad.Call()\n'); rmSync(`${rules}/LICENSE`)
  const own = (find, where) => ({ find, in: [where], except: ['*/Big.cs'], why: `because ${find}` })
  put(`${rules}/.claude/checks.json`, JSON.stringify({ rules: [own('Bad\\.Call', 'src/*.cs'), own('x', 'src/Big.cs'), own('Fine', 'src/A.cs')] }))
  const wrong = await publish()
  const named = [
    ['a big file that grew', /Big\.cs is 901 lines.*up from 900 at v1\.0\.0/], ['a new file over the limit', /New\.cs is 801 lines/],
    ['a CLAUDE.md over 10 KB', /CLAUDE\.md is 11000 bytes/], ['a missing LICENSE', /no LICENSE/],
    ['warnings let through', /lets compiler warnings through/], ['null checks off', /null checks off/],
    ['a window title without the version', /no window title has the version/],
    ['a broken rule of its own', /src\/A\.cs:2 breaks a rule of this project: because Bad/], ['a rule that checks nothing any more', /checks nothing: because x/],
  ]
  for (const [name, want] of named) check(`the check stops ${name}`, want.test(wrong.deny ?? ''), wrong)
  check('and names nothing else', wrong.deny?.split('\nFIX ').length === named.length + 1, wrong)
  rmSync(`${rules}/.claude/checks.json`)
  const titled = (use, line) => { put(`${rules}/src/App.csproj`, `<Project><${use}>true</${use}></Project>`); put(`${rules}/src/A.cs`, line); return !/no window title/.test(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `& "${plugin}/skills/release/Check-Project.ps1" -Project "${rules}"; exit 0`], { encoding: 'utf8' })) }
  check('a WinForms window may set its title with Text', titled('UseWindowsForms', '  this.Text = $"Sample {Version}";\n'))
  check("a label's text is not a title", !titled('UseWindowsForms', '  label.Text = $"{Version}";\n  Text = Version,\n'))
  check('nor is Text in a WPF app', !titled('UseWPF', '  Text = $"Sample {Version}";\n'))
  git(rules, 'checkout', '-q', '--', '.')
  for (const f of ['src/New.cs', 'src/A.cs', 'CLAUDE.md']) rmSync(`${rules}/${f}`)
  put(`${rules}/.claude/checks.json`, '{ not json')
  check("a check that can't run stops the release", (await publish()).deny?.includes("couldn't run"))
  // the real false alarm (2026-12-29): a Python script written through a heredoc only mentioned the release commands
  const scripted = await call({ tool: 'Bash', command: `cd ${rules}; cat > s.py <<'EOF'\ncmds = """\npublish.ps1\ngh release create v1\n"""\nEOF\npython s.py` })
  check('text written to a Python script is not a release', !scripted.deny, scripted)
  check('the same text fed to bash is', (await call({ tool: 'Bash', command: `cd ${rules}; bash <<'EOF'\ngh release create v1\nEOF` })).deny?.includes("couldn't run"))
  check('a test build is not checked', !(await publish(' -Test')).deny)
  check("the owner's word lets it through", !(await publish(' # project-check:owner-skipped')).deny)
  rmSync(`${rules}/.claude/checks.json`)
  git(rules, 'rm', '-q', 'old.cs'); git(rules, 'commit', '-qm', 'drop')
  const stale = await publish()
  check('the check stops notes that name a deleted file, and only that one', /README\.md:1 names old\.cs/.test(stale.deny ?? '') && !stale.deny.includes('elsewhere'), stale)
  }
  // --- the test list: one run, only what the changes call for, and no release before it passed ---
  if (['list', 'proof', 'known', 'copy', 'holes', 'pcs', 'pcs-odd', 'shipped'].includes(only)) {
  put(`${rules}/README.md`, 'x\n')
  const rawList = (...checks) => put(`${rules}/tools/tests/checks.json`, JSON.stringify({ build: "Add-Content built.log 'once'", checks }))
  // the other parts aren't about proofs: theirs are written here, as the runner would
  const text = c => { const p = `${rules}/tools/tests`, run = [c.run].flat().join(' '); return `${run}|${c.pass ?? ''}|${c.bad ?? ''}` + (existsSync(p) ? readdirSync(p).filter(f => f.endsWith('.ps1') && run.includes(f)).sort().map(f => readFileSync(`${p}/${f}`, 'utf8')).join('') : '') }
  const listOf = (...checks) => { rawList(...checks); put(`${rules}/.git/claude-work/tests-proven.json`, JSON.stringify(Object.fromEntries(checks.map(c => [c.name, { print: createHash('sha256').update(text(c)).digest('hex').toUpperCase(), tries: 0 }])))) }
  const one = (name, run, covers = ['src/A*'], more = {}) => ({ name, covers, run: `Add-Content "ran.$PID.log" '${name}'; ${run}`, where: 'here', ...more })
  const tests = (...a) => { const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/pc-testing/Run-Tests.ps1`, '-Project', rules, ...a], { encoding: 'utf8' }); return { code: r.status, text: r.stdout + r.stderr } }
  // each check writes a file of its own: two adding to one at the same moment lose a line
  const ran = () => readdirSync(rules).filter(f => /^ran\..*log$/.test(f)).flatMap(f => { const l = readFileSync(`${rules}/${f}`, 'utf8').trim().split(/\r?\n/); rmSync(`${rules}/${f}`); return l }).sort().join()
  put(`${rules}/.gitignore`, '*.log\n'); put(`${rules}/src/App.csproj`, `${readFileSync(`${rules}/src/App.csproj`, 'utf8')}\n`); put(`${rules}/src/A.cs`, 'one\n'); put(`${rules}/src/B.cs`, 'one\n')
  await new Promise(r => setTimeout(r, 1100)) // the newest release is found by its date, in whole seconds
  git(rules, 'add', '-A'); git(rules, 'commit', '-qm', 'list'); git(rules, 'tag', 'v1.0.1')
  if (only === 'list') {
  const good = one('good', "'fine: 0 bad'", ['src/A*'], { pass: ': 0 bad' }), mend = one('mends', 'if (!(Test-Path src/fix*)) { exit 3 }')
  listOf(good, mend, one('words', "'fine: 2 bad'", ['src/B*'], { pass: ': 0 bad' }), one('hangs', 'Start-Sleep 60', ['src/B*'], { minutes: 0.3 }), one('other', "'x'", ['src/Big*']), one('starts', "'x'", ['src/C*'], { general: true }))
  check('nothing changed, nothing due', tests('-Gate').code === 0 && !(await publish()).deny)
  put(`${rules}/src/A.cs`, 'two\n'); put(`${rules}/src/B.cs`, 'two\n'); put(`${rules}/src/C.cs`, 'new\n')
  const before = await publish()
  check('no release before the list ran', before.deny?.includes('NOT PASSED  good') && !before.deny.includes('other'), before)
  check("the owner's word lets it through", !(await publish(' # tests:owner-skipped')).deny)
  const first = tests()
  check('one run does every due check, past failures', first.code === 1 && ran() === 'good,hangs,mends,starts,words', first)
  check('it says what failed and why', /FAILED  mends: exit code 3/.test(first.text) && /FAILED  words: its output has no/.test(first.text) && /FAILED  hangs: stopped after/.test(first.text) && /PASSED  2 of 5: good, starts/.test(first.text), first)
  check('and what nothing covers but a general check', first.text.includes('NO CHECK COVERS 1 changed file(s): src/C.cs'), first)
  const starts = one('starts', "'x'", ['src/C*'], { general: true })
  listOf(good, mend, starts); check('deleting a failed check does not help', (await publish()).deny?.includes('TAKEN OFF THE LIST after testing started: words, hangs'))
  const calm = ['words', 'hangs'].map(n => one(n, "'now: 0 bad'", ['src/B*']))
  listOf(good, mend, starts, ...calm); put(`${rules}/src/fixed.cs`, 'x\n'); put(`${rules}/src/B.cs`, 'three\n')
  const second = tests()
  check('the next run repeats only what is needed', ran() === 'hangs,mends,mends,mends,mends,words', second)
  check('then all have passed', second.code === 0 && second.text.includes('PASSED  5 of 5'), second)
  check('and a check that passed with nothing changed had to do it four times', second.text.includes('mends: it failed once before with nothing changed'), second)
  const through = await publish()
  check('the release goes through and names what is not covered', !through.deny && through.context?.join().includes('src/C.cs'), through)
  put(`${rules}/src/App.csproj`, readFileSync(`${rules}/src/App.csproj`, 'utf8') + '<Version>2.0.0</Version>\n'); put(`${rules}/notes.md`, 'x')
  listOf({ ...good, covers: ['src/A*', 'src/App.csproj'] }, mend, starts, ...calm); check('a new version number and notes change nothing', tests('-Gate').code === 0, tests('-Gate'))
  put(`${rules}/src/A.cs`, 'three\n'); check('changed code makes its checks due again', /NOT PASSED  good.*changed since it passed[\s\S]*3 of 5/.test(tests('-Gate').text), tests('-Gate'))
  put(`${rules}/tools/tests/checks.json`, JSON.stringify({ build: 'exit 5', checks: [good] })); ran()
  const unbuilt = tests(); check('a failed build runs nothing', unbuilt.code === 1 && ran() === '' && unbuilt.text.includes('nothing ran'), unbuilt)
  put(`${rules}/tools/tests/checks.json`, '{ not json'); check('a list that cannot be read stops the release', (await publish()).deny?.includes("couldn't be used"))
  rmSync(`${rules}/tools`, { recursive: true })
  }
  if (only === 'shipped') {
  // --- what shipped stays: gone, covering less or newly waiting stops the release ---
  const a = one('a', "'x'", ['src/A*', 'src/B*'], { pass: 'x' }), b = one('b', "'y'", ['src/B*']), old = one('old', "'z'", ['src/Old*', 'gone/*'])
  put(`${rules}/src/Old.cs`, 'x\n'); listOf(a, b, old); git(rules, 'add', '-A'); await new Promise(r => setTimeout(r, 1100)); git(rules, 'commit', '-qm', 'listed'); git(rules, 'tag', 'v1.0.2'); put(`${rules}/since.md`, 'x') // a tag on exactly this code is skipped
  const gate = (...x) => tests('-Gate', ...x), weak = want => { const r = gate(); return r.code === 1 && r.text.includes('SHIPPED CHECKS WEAKENED since v1.0.2') && want.test(r.text) || (console.log(r.text), false) }
  check('the list as shipped passes', gate().code === 0, gate())
  listOf(a, old); check('a shipped check that is gone', weak(/b: gone/))
  listOf(a, { ...b, covers: ['src/Big*'] }, old); check('one that covers less', weak(/b: no longer covers src\/B\.cs/))
  listOf(a, { ...b, canWait: true }, old); check('one that newly waits', weak(/b: newly says canWait/))
  check("the owner's narrow way lets it through", gate('-RemovalOk').code === 0 && !(await publish(' # tests:removal-owner-ok')).deny)
  put(`${rules}/src/A.cs`, 'changed\n'); check('but nothing else', gate('-RemovalOk').code === 1 && (await publish(' # tests:removal-owner-ok')).deny?.includes('NOT PASSED  a')); git(rules, 'checkout', '-q', '--', 'src/A.cs')
  listOf(a, { ...b, name: 'renamed' }, old); check('a rename is fine', gate().code === 0, gate())
  listOf(a, b, { ...old, covers: ['src/Old*'] }); check('so is dropping a pattern that matches nothing', gate().code === 0, gate())
  rmSync(`${rules}/src/Old.cs`); listOf(a, b); check('and a check whose files are all gone', gate().code === 0, gate())
  }
  if (['proof', 'known', 'copy'].includes(only)) {
  // --- a check is proven before it counts: it passes now and fails on the last release, or on its "bad" ---
  const all = name => new RegExp(`^${name}`, 'm'), gate = () => tests('-Gate')
  put(`${rules}/src/A.cs`, 'two\n'); put(`${rules}/src/B.cs`, 'two\n')
  const sees = one('sees', "if ((Get-Content src/A.cs) -ne 'two') { 'old: 1 bad'; exit 1 }; 'new: 0 bad'", ['src/A*'], { pass: '0 bad' })
  const blind = one('blind', "'0 bad'", ['src/A*']), wrong = one('wrong', 'exit 4', ['src/A*']), lost = one('lost', "'CANNOT TEST: no drive N:'; exit 1", ['src/A*'])
  const app = one('starts', "'x'", ['src/*'], { general: true }), aimed = one('aimed', "'0 bad'", ['src/B*'], { bad: "'1 bad'; exit 1" })
  if (only === 'proof') {
  rawList(sees, blind, wrong, lost, app, aimed)
  const early = tests(); check('an unproven check stops the run before it starts', early.code === 1 && early.text.includes('Nothing ran: 5 check(s)') && !ran(), early)
  const tried = tests('-Prove')
  check('one that fails on the last release is proven', all('PROVEN  sees: it passes now and fails on v1.0.1').test(tried.text) && tried.text.includes('old: 1 bad'), tried)
  check('one that passes there too is not', tried.code === 1 && all('NOT PROVEN  blind: it passes on v1.0.1 too').test(tried.text), tried)
  check('nor one that fails now', all('NOT PROVEN  wrong: on the code as it is it fails: exit code 4').test(tried.text), tried)
  check("one that couldn't test says why", all("NOT PROVEN  lost: on the code as it is it couldn't test: no drive N:").test(tried.text), tried)
  check('a "bad" of its own will do', all('PROVEN  aimed: it passes now and fails on its "bad"').test(tried.text), tried)
  check('the copy of the last release is gone', git(rules, 'worktree', 'list').split('\n').length === 1, git(rules, 'worktree', 'list')); ran()
  check('what is proven is not tried again', !tests('-Prove', '-Only', 'sees').text.includes('PROVEN') && !ran())
  tests('-Prove', '-Only', 'blind'); tests('-Prove', '-Only', 'blind'); ran()
  const tired = tests('-Prove', '-Only', 'blind'); check('three failed tries are the end of it', tired.code === 1 && tired.text.includes('three tries failed') && !ran(), tired)
  check('until the chat hands it out again', tests('-Prove', '-Only', 'blind', '-Retry').text.includes('it passes on v1.0.1 too') && ran() !== '')
  rawList(sees, app, aimed); check('proven ones run', tests().code === 0 && gate().code === 0, gate()); ran()
  }
  if (only === 'known') {
  // --- a failure that can wait, and a run that could not test ---
  const nice = { canWait: true }
  const slow = one('slow', "'too slow'; exit 1", ['src/A*'], nice), worse = one('worse', "if ((Get-Content src/A.cs) -eq 'two') { exit 1 }", ['src/A*'], nice)
  const must = one('must', 'exit 1', ['src/A*']), away = one('away', "'CANNOT TEST: no test PC'", ['src/A*'])
  listOf(sees, app, aimed, slow, worse, must, away)
  const one1 = tests(); ran()
  check('no worse than the last release: a known issue at once', all('KNOWN ISSUE  slow: failed: exit code 1. It can ship: v1.0.1 fails it too').test(one1.text), one1)
  check('worse than it: still a failure, and only fixes from here', all('FAILED  worse: exit code 1').test(one1.text) && one1.text.includes('From here only fixes'), one1)
  check('a check that could not test never ran, whatever its exit code', all("NEVER RAN  away: it couldn't test: no test PC").test(one1.text) && !/FAILED  away/.test(one1.text), one1)
  const two2 = tests(), reran = ran()
  check('after its second try it is one too, and the known one is not run again', all('KNOWN ISSUE  worse').test(two2.text) && reran.includes('worse') && !reran.includes('slow'), [two2, reran])
  check('what must pass still holds the release, and says to stop mending', gate().code === 1 && all('NOT PASSED  must').test(gate().text) && two2.text.includes('hold that piece back'), two2)
  listOf(sees, app, aimed, slow, worse, { ...must, canWait: true }, away); tests(); ran()
  check('calling it canWait afterwards does not help', all('NOT PASSED  must').test(gate().text), gate())
  listOf(sees, app, aimed, slow, worse, one('must', "if (Test-Path gone.log) { 'CANNOT TEST: no drive'; exit 1 }", ['src/A*']), one('away', "'x'", ['src/A*'])); put(`${rules}/gone.log`, 'x'); tests(); ran()
  check('a failed check that then could not run says both', /NOT PASSED  must.*failed: exit code 1 \(that was an earlier run; in the last one it never ran.*no drive/.test(gate().text), gate())
  rmSync(`${rules}/gone.log`); tests(); ran(); const through = await publish()
  check('the release goes through and names the known issues', !through.deny && through.context?.join().includes('KNOWN ISSUE  worse'), through)
  check('a known one can still be asked for', tests('-Only', 'slow').text.includes('1 checks to run') && ran().includes('slow'))
  // a bug that isn't fixed yet: fails now and on the last release, and its "good" shows the check isn't just broken
  const bug = one('bug', "if (!(Test-Path fixed.log)) { 'still broken'; exit 1 }", ['src/A*'], { ...nice, good: "'made to pass'" })
  const sour = one('sour', 'exit 1', ['src/A*'], { ...nice, good: 'exit 2' }), firm = one('firm', 'exit 1', ['src/A*'], { good: "'x'" })
  rawList(bug, sour, firm); const tried = tests('-Prove'); ran()
  check('a known bug is proven by its "good"', all('PROVEN  bug: a known bug: it fails now and on v1.0.1').test(tried.text), tried)
  check('not when the "good" fails too', all('NOT PROVEN  sour: its "good" doesn\'t pass either').test(tried.text), tried)
  check('nor for a check that may not wait', all('NOT PROVEN  firm: on the code as it is it fails').test(tried.text), tried)
  rmSync(`${rules}/.git/claude-work/tests-done.json`); rawList(bug); const open = tests(); ran()
  check('it shows as a known issue and holds nothing', open.code === 0 && all('KNOWN ISSUE  bug').test(open.text) && gate().code === 0, [open, gate()])
  put(`${rules}/fixed.log`, 'x'); const fixed = tests('-Only', 'bug'); ran()
  check('and is reported when it starts passing', all('NOW PASSES  bug').test(fixed.text) && all('NOW PASSES  bug').test(gate().text), [fixed, gate()])
  }
  if (only === 'copy') {
  // --- from an agent's own copy: proving works there, the list does not ---
  rawList(sees, app, aimed, one('new', "if (!(Test-Path src/New.cs)) { exit 1 }", ['src/New*'])); put(`${rules}/src/New.cs`, 'x\n'); git(rules, 'add', '-A'); await new Promise(r => setTimeout(r, 1100)); git(rules, 'commit', '-qm', 'next')
  git(rules, 'worktree', 'add', '-q', '--detach', `${home}/lane`)
  const lane = (...a) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/pc-testing/Run-Tests.ps1`, '-Project', `${home}/lane`, ...a], { encoding: 'utf8' })
  check('an agent proves its check in its own copy', /^PROVEN  new/m.test(lane('-Prove').stdout) && lane().status === 2 && !gate().text.includes('NOT PROVEN'), gate())
  git(rules, 'tag', 'v1.0.2'); rmSync(`${rules}/.git/claude-work/tests-proven.json`); put(`${rules}/src/New.cs`, 'y\n')
  check('what the last release had needs no new proof', !gate().text.includes('NOT PROVEN'), gate())
  }
  }
  if (only.startsWith('pcs')) {
  // --- the list on pretend test PCs: a module that only keeps lock files, and hands one to another project when want.txt says it waits ---
  const lab = `${home}/lab`, files = re => readdirSync(lab).filter(f => re.test(f)).sort(), said = re => files(re).map(f => readFileSync(`${lab}/${f}`, 'utf8').trim())
  put(`${lab}/TestPC.psm1`, String.raw`function Mine { @(Get-ChildItem $PSScriptRoot -Filter in-use*.txt | Where-Object { @(Get-Content $_.FullName)[1] -eq $env:CLAUDE_CODE_SESSION_ID }) }
function Note([string]$t) { [IO.File]::WriteAllText("$PSScriptRoot\ev-$([DateTime]::UtcNow.Ticks)-$PID.txt", $t) }
function Reset-MyTestPC { if (Test-Path "$PSScriptRoot\nowipe.txt") { throw 'cannot wipe' }; Note 'wiped' }
function Enter-TestPC([string]$Who, [double]$WaitMinutes = 60, [string]$Project) {
  if (Mine) { return Reset-MyTestPC }
  $until = (Get-Date).AddMinutes($WaitMinutes)
  while ($true) {
    foreach ($n in 1..[int](Get-Content "$PSScriptRoot\total.txt")) { try { $f = [IO.File]::Open("$PSScriptRoot\in-use$n.txt", 'CreateNew'); $b = [Text.Encoding]::UTF8.GetBytes((($Who, $env:CLAUDE_CODE_SESSION_ID, $Project) -join [Environment]::NewLine)); $f.Write($b, 0, $b.Length); $f.Close(); return } catch [IO.IOException] { } }
    if ((Get-Date) -ge $until) { throw 'none free' }; Start-Sleep -Milliseconds 200
  }
}
function Exit-TestPC { foreach ($f in Mine) { if (Test-Path "$PSScriptRoot\want.txt") { Remove-Item "$PSScriptRoot\want.txt"; [IO.File]::WriteAllText($f.FullName, (('Other', 'other', 'Other') -join [Environment]::NewLine)) } else { Remove-Item $f.FullName } } }
function Test-TestPCFree([string]$Project) { !(Test-Path "$PSScriptRoot\want.txt") -and @(Get-ChildItem $PSScriptRoot -Filter in-use*.txt).Count -lt [int](Get-Content "$PSScriptRoot\total.txt") }
function Test-GiveBack([string]$Project) { (Test-Path "$PSScriptRoot\want.txt") -and @(Get-ChildItem $PSScriptRoot -Filter in-use*.txt).Count -gt 1 }
Export-ModuleMember -Function Reset-MyTestPC, Enter-TestPC, Exit-TestPC, Test-TestPCFree, Test-GiveBack`)
  process.env.TESTPC_MODULE = `${lab}/TestPC.psm1`
  let round = 0
  const go = (total, ...checks) => {
    for (const f of files(/^(ev|in-use|want|nowipe)/)) rmSync(`${lab}/${f}`); rmSync(`${rules}/.git/claude-work/tests-done.json`, { force: true }); put(`${lab}/total.txt`, String(total)); put(`${rules}/src/A.cs`, `round ${++round}\n`); listOf(...checks.map(c => ({ ...c, where: 'testpc' })))
    return tests()
  }
  const pc = (name, seconds, more = {}, then = '') => ({ name, covers: ['src/A*'], run: `[IO.File]::WriteAllText("${lab}/ev-$([DateTime]::UtcNow.Ticks)-$PID.txt", "${name} on $env:CLAUDE_CODE_SESSION_ID"); ${then}; Start-Sleep ${seconds}`, ...more })
  if (only === 'pcs') {
  const many = [pc('one', 10), pc('two', 10), pc('three', 10), pc('four', 3), pc('long', 22)]   // enough work that a third PC, asked for 10 s after the second, still finds some
  const alone = go(3, ...many)
  check('a project alone gets every test PC', alone.code === 0 && new Set(said(/^ev/).map(t => t.split(' on ')[1])).size === 3, [alone, said(/^ev/)])
  check('and gives them all back', !files(/^in-use/).length, files(/^in-use/))
  const sorted = go(1, ...many); check('the longest starts first, by the last run', sorted.code === 0 && said(/^ev/)[0]?.startsWith('long') && said(/^ev/).at(-1).startsWith('four'), [sorted, said(/^ev/)])
  const shared = go(3, pc('one', 4), pc('two', 4), pc('three', 4), pc('four', 3), pc('five', 3), pc('six', 3), pc('long', 6, { minutes: 2 }, `while (@(Get-ChildItem "${lab}" -Filter in-use*.txt).Count -lt 3) { Start-Sleep -Milliseconds 100 }; Set-Content "${lab}/want.txt" x`))
  check('another project that waits gets one, between two checks', shared.code === 0 && shared.text.split('gives a test PC to another project').length === 2 && said(/^in-use/).length === 1 && said(/^in-use/)[0].startsWith('Other'), [shared, said(/^in-use/)])
  } else {
  const wiped = go(1, pc('counts', 3, { clean: true, minutes: 9 }), pc('one', 1, { minutes: 2 }), pc('two', 1, { minutes: 2 }))
  check('a check that wants it clean leaves it wiped for the next one, and only then', wiped.code === 0 && /^counts,wiped,(one,two|two,one)$/.test(said(/^ev/).map(t => t.split(' ')[0]).join()), said(/^ev/))
  const broke = go(1, pc('bad', 2, { minutes: 9 }, 'throw "no"'), pc('one', 1, { minutes: 2 }))
  check('after a failure too, and the report says why', broke.code === 1 && /FAILED  bad: exit code 1\r?\n    no/.test(broke.text) && said(/^ev/).map(t => t.split(' ')[0]).join() === 'bad,wiped,one', [broke, said(/^ev/)])
  const self = go(1, pc('borrows', 1, { minutes: 9 }, `Import-Module "${lab}/TestPC.psm1"; Enter-TestPC me; Exit-TestPC`), pc('one', 1))
  check('a script that borrows and returns by itself breaks nothing', self.code === 0 && !files(/^in-use/).length, [self, files(/^in-use/)])
  // it fails, then passes with nothing changed: four tries, each on a clean one, though the script gives its own back
  const moody = pc('moody', 0, {}, `Import-Module "${lab}/TestPC.psm1"; Enter-TestPC me; Exit-TestPC; if (!(Test-Path "${lab}/calm.txt")) { throw "moody" }`)
  go(1, moody); put(`${lab}/calm.txt`, 'x'); const four = tests()
  check('and it can still be tried four times', four.code === 0 && four.text.includes('then passed 4 times') && !files(/^in-use/).length, four)
  go(3, pc('one', 0)); const owner = said(/^ev/)[0].split(' on ')[1]; put(`${rules}/src/A.cs`, 'again\n')
  for (const n of [2, 3]) put(`${lab}/in-use${n}.txt`, `old\n${owner.slice(0, -1)}${n}\nRules`); tests()
  check('what a killed run left borrowed is given back', !files(/^in-use/).length, files(/^in-use/))
  go(1, pc('counts', 0, { clean: true, minutes: 9 }, `Set-Content "${lab}/nowipe.txt" x`), pc('one', 0, { minutes: 2 })); const dirty = tests('-Gate')
  check('nothing passes on one that could not be wiped, and it is given back', /NOT PASSED  one.*cannot wipe/.test(dirty.text) && !files(/^in-use/).length, [dirty, files(/^in-use/)])
  }
  delete process.env.TESTPC_MODULE
  }
  if (only === 'holes') {
  // --- ways round the list, each found open once ---
  const gate = () => tests('-Gate')
  const change = (f, text) => put(`${rules}/${f}`, text)
  change('tools/tests/lib.ps1', "'help'\n"); change('tools/tests/try.ps1', '. "$PSScriptRoot/lib.ps1"\n'); change('tools/tests/unused.ps1', 'x\n'); change('tools/tests/ib.ps1', 'x\n')
  const bad = (covers, name = 'bad') => one(name, 'exit 1', covers), uses = one('uses', '& tools/tests/try.ps1', ['src/B*'])
  listOf(bad(['src/A*']), uses, one('two commands', '', ['src/B*'], { run: ['Add-Content "ran.$PID.log" two', 'cmd /c exit 3', 'Add-Content "ran.$PID.log" after'] }),
    one('leaves a program', "Start-Process ping -NoNewWindow -ArgumentList '-n', '15', '127.0.0.1'", ['src/B*']))
  git(rules, 'add', '-A'); git(rules, 'commit', '-qm', 'more'); await new Promise(r => setTimeout(r, 1100)); git(rules, 'commit', '-q', '--allow-empty', '-m', 'x'); git(rules, 'tag', 'v1.0.2')
  change('src/A.cs', 'two\n'); change('src/B.cs', 'two\n')
  const ranAll = tests()
  check('the first command that fails ends a check', ran() === 'bad,leaves a program,two,uses' && /FAILED  two commands: exit code 3/.test(ranAll.text), ranAll)
  check('a program left behind does not break the run', /PASSED  2 of 4: uses, leaves a program/.test(ranAll.text), ranAll)
  const rest = [uses, one('two commands', "'x'", ['src/B*']), one('leaves a program', "'x'", ['src/B*'])]
  listOf(bad(['src/Z*']), ...rest); tests(); ran()
  check('covering less does not help, also after another run', /NOT PASSED  bad/.test(gate().text), gate())
  listOf(one('bad', "'mended'", ['src/A*']), ...rest)
  check('all mended', tests().code === 0 && gate().code === 0, gate()); ran()
  change('tools/tests/unused.ps1', 'y\n'); change('tools/tests/ib.ps1', 'y\n'); check('a script no check uses changes nothing, also when its name is the end of another', gate().code === 0, gate())
  change('tools/tests/lib.ps1', "'other'\n"); check('a changed helper makes only its check due again', /^NOT PASSED  uses[^\n]*\r?\n3 of 4/.test(gate().text), gate())
  check('and it runs alone', tests().code === 0 && ran() === 'uses')
  for (const [f, text] of [['src/LicenseWindow.cs', 'x\n'], ['src/New.cs', 'var version = Broken();\n']]) { change(f, text); check(`${f} is real code`, gate().text.includes(f), gate()) }
  const failing = one('bad', 'exit 1', ['src/A*']); listOf(failing, ...rest)
  git(rules, 'add', '-A'); git(rules, 'commit', '-qm', 'next'); git(rules, 'tag', 'v1.0.3')
  check('tagging first does not empty the list', /NOT PASSED  bad/.test(gate().text), gate())
  put(`${rules}/.git/claude-work/tests-done.json`, '{ "tag": "v1'); check('results cut short count as never run', gate().code === 1 && gate().text.includes('never ran'), gate())
  rmSync(`${rules}/tools/tests/checks.json`); check('nor does deleting it', (await publish()).deny?.includes('the last release had it'))
  }
  }
  }
  if (only === 'projects') {
  // --- a test copy of an app starts in its test mode ---
  const apps = `${home}/Music/Claude/Projects`
  for (const [app, code] of [['Tester', 'args.Contains("--test")'], ['Smoker', 'if (a == "--smoke" || a == "--selftest")'], ['Plain', 'nothing']]) {
    put(`${apps}/${app}/src/App.cs`, code); execFileSync('git', ['init', '-q', `${apps}/${app}`])
  }
  const dev = app => `${apps}/${app}/src/${app}/bin/Debug/net10.0-windows/${app}.exe`, back = p => p.replace(/\//g, '\\')
  put(`${home}/scratch/bad.ps1`, 'param($Exe, $Out)\n$p = Start-Process $Exe -ArgumentList "--tray" -PassThru\n')
  put(`${home}/scratch/good.ps1`, 'param($Exe)\n& $Exe --test @args\n')
  put(`${home}/scratch/query.ps1`, 'param($Exe, $List)\nforeach ($q in Get-Content $List) { & "$PSScriptRoot\\good.ps1" -Exe $Exe --hub $q }\n')
  put(`${home}/scratch/outer.ps1`, 'param($Exe)\n& "$PSScriptRoot\\bad.ps1" -Exe $Exe\n')
  const T = dev('Tester')
  for (const [name, agent, command, stopped] of [
    ['a driving launch without the flag (what happened)', true, `& "${back(T)}" --hub "artist:beat"`, true],
    ['the same through a variable', true, `$exe = "${back(T)}"\n& $exe --test --tray\n& $exe --hub`, true],
    ['the same in Git Bash', true, `EXE="${T}"; "$EXE" --hub x`, true],
    ['a found exe', true, 'exe=$(find src/Tester/bin -name Tester.exe | head -1); "$exe" --tray', true],
    ['Start-Process', false, `Start-Process -FilePath "${back(T)}" -ArgumentList "--tray"`, true],
    ['a start through WMI', false, `Invoke-CimMethod Win32_Process -MethodName Create -Arguments @{CommandLine="\`"${back(T)}\`" --tray"}`, true],
    ['a script that starts it', false, `powershell -File ${home}/scratch/bad.ps1 -Exe "${T}"`, true],
    ['a script handed the exe by position', false, `powershell -File ${home}/scratch/bad.ps1 "${T}" out.txt`, true],
    ['a temp copy', false, `& "C:/Temp/try/Tester.exe" --selftest`, true],
    ["the owner's copy, from an agent", true, `& "${apps}/Tester/Tester.exe" --exit`, true],
    ['dotnet run', false, `cd "${apps}/Plain/src/Plain"; dotnet run`, true],
    ['an app with no test mode', false, `& "${dev('Plain')}" --smoke`, true],
    ['an app with only a smoke mode, without it', true, `& "${dev('Smoker')}"`, true],
    ['the flag', true, `& "${back(T)}" --test --hub "artist:beat"`, false],
    ['the flag through variables', true, `$a = '--test','--tray'\n$exe = "${back(T)}"\nStart-Process $exe -ArgumentList $a`, false],
    ['a guarded script', true, `powershell -File ${home}/scratch/good.ps1 -Exe "${T}" --hub x`, false],
    ['a guarded script run by another', true, `powershell -File ${home}/scratch/query.ps1 -Exe "${T}" -List q.txt`, false],
    ['a guarded script behind &', true, `& "${home}/scratch/good.ps1" -Exe "${T}" --hub x`, false],
    ['a script run by another', true, `& "${home}/scratch/outer.ps1" -Exe "${T}"`, true],
    ['a script behind Start-Process', true, `Start-Process powershell -ArgumentList '-File ${home}/scratch/bad.ps1 -Exe ${T}'`, true],
    ['writing Python that mentions one', true, `cat > x.py <<'E'\n& "${T}" --hub\nE\npython x.py`, false],
    ['a smoke run', true, `Start-Process "${dev('Smoker')}" '--smoke' -Wait`, false],
    ["the owner's copy, from the chat", false, `Start-Process "${apps}/Tester/Tester.exe" -ArgumentList '--tray'`, false],
    ['the marker, from the chat', false, `& "${dev('Plain')}" # test-launch:ok`, false],
    ['copying one', true, `Copy-Item "${T}" C:/Temp/x.exe`, false],
    ['hashing one', false, `s="sha256:$(sha256sum ${apps}/Tester/Versions/Archive/Tester-1.0.1.exe | cut -d' ' -f1)"`, false],
    ['listing processes', true, `Get-CimInstance Win32_Process -Filter "Name='Tester.exe'" | ? ExecutablePath -eq "${T}"`, false],
    ['another program', true, 'Start-Process calc.exe', false],
    ['writing a script', true, `cat > notes.txt <<'E'\n& "${T}" --hub\nE\necho done`, false],
  ]) {
    const got = await call({ tool: command.startsWith('cat') || /^(EXE|exe|s)=/.test(command) ? 'Bash' : 'PowerShell', command, ...(agent ? { agentId: 'plainAgent' } : {}) })
    check(`test launches: ${stopped ? 'stops' : 'allows'} ${name}`, !!got.deny?.includes('outside its test mode') === stopped, got)
  }
  put(`${apps}/Tester/tools/tests/checks.json`, JSON.stringify({ checks: [{ name: 'bare', run: `& "${T}" --hub x` }] }))
  const listRun = `powershell -File C:/x/Run-Tests.ps1 -Project "${apps}/Tester"`
  check('a test list that starts the app bare is stopped', (await call({ tool: 'PowerShell', command: listRun })).deny?.includes('The check "bare"'))
  check('reading the list is not', !(await call({ tool: 'PowerShell', command: `${listRun} -List` })).deny)
  // --- what can only run inside a test PC is left alone; everything on this computer is read as before ---
  const G = 'C:\\Test\\Tester.exe', H = `& "${back(T)}" --hub x`
  put(`${home}/scratch/guest.ps1`, '\uFEFF# drives it in the test PC\nparam($Exe)\n$app = Copy-ToTestPC $Exe\ntry { Start-TestApp $app "--tray"; Invoke-TestPC { & C:\\Test\\Tester.exe --hub x } }\nfinally { Exit-TestPC }\n')
  put(`${home}/scratch/mixed.ps1`, 'param($Exe)\nStart-TestApp C:\\Test\\Tester.exe\n& $Exe --tray\n')
  put(`${home}/scratch/fake.ps1`, 'function Invoke-TestPC($b) { & $b }\n')
  for (const [name, stopped, command, tool = 'PowerShell'] of [
    ['Start-TestApp', false, `Start-TestApp ${G} '--tray' -Admin`],
    ['Start-TestApp with a path in a variable', false, `$app = "${G}"\nStart-TestApp $app "--hub $app"`],
    ['a launch in an Invoke-TestPC block', false, `Invoke-TestPC { & ${G} --hub x }`],
    ['a long block', false, `$r = Invoke-TestPC -Script {\n  param($n) # don't stop }\n  Start-Process ${G} -ArgumentList "}"\n  Invoke-CimMethod Win32_Process Create -Arguments @{ CommandLine = '${G} --hub' }\n} -ArgumentList 3`],
    ['a script that only starts it in the test PC', false, `& "${home}/scratch/guest.ps1" -Exe "${T}"`],
    ['the same script from Git Bash', false, `powershell -File ${home}/scratch/guest.ps1 -Exe "${T}"`, 'Bash'],
    ['both in one command', true, `Start-TestApp ${G}\n${H}`],
    ['both in one script', true, `& "${home}/scratch/mixed.ps1" -Exe "${T}"`],
    ['this computer after the block', true, `Invoke-TestPC { hostname } | ForEach-Object { ${H} }`],
    ['a block kept in a variable', true, `$go = { ${H} }\nInvoke-TestPC $go`],
    ['a block run here', true, `Invoke-TestPC { ${H} }.Invoke()`],
    ['a launch in ArgumentList', true, `Invoke-TestPC { } -ArgumentList (${H})`],
    ['a launch in a Start-TestApp argument', true, `Start-TestApp (Start-Process "${back(T)}" -PassThru).Path`],
    ['a launch inside its string', true, `Start-TestApp x "$(${H})"`],
    ['the names only in quotes', true, `Write-Output “Invoke-TestPC {”; ${H}; Write-Output “}”`],
    ['the names only in a comment', true, `# Invoke-TestPC {\n${H}\n# }`],
    ['a stand-in of its own', true, `function Invoke-TestPC($b) { & $b }\nInvoke-TestPC { ${H} }`],
    ['a stand-in from a script', true, `. "${home}/scratch/fake.ps1"\nInvoke-TestPC { ${H} }`],
    ['text PowerShell cannot read', true, `Invoke-TestPC { ${H}`],
    ['the names in Git Bash', true, `Invoke-TestPC {\n"${T}" --hub x\n}`, 'Bash'],
  ]) {
    const got = await call({ tool, command, agentId: 'plainAgent' })
    check(`test PC: ${stopped ? 'stops' : 'allows'} ${name}`, !!got.deny?.includes('outside its test mode') === stopped, got)
  }
  check('the marker does not work for an agent', (await call({ tool: 'PowerShell', agentId: 'plainAgent', command: `& "${dev('Plain')}" # test-launch:ok` })).deny?.includes('no test mode yet'))
  }
} catch (err) { failed++; console.log(`FAIL the self-check itself: ${err.stack}`) }
finally { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) }
if (!passed && !failed) { failed++; console.log('FAIL this part checked nothing') }
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
