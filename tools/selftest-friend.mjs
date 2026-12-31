// Part "friend" of selftest.mjs: a setup with a settings file (a friend's) works in its own folder and account, without
// the owner's chat sync. Only the hooks and New-Project.ps1 as they are run, so these checks also load on older versions.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export async function friend({ $, check, put, git, home, top, plugin }) {
  const folder = `${home}/Claude Projects`, lantern = `${folder}/Lantern`, outside = `${home}/elsewhere`
  let here = outside, chat = 'chat1', account = false, synced = 0, front
  const run = $.process.run
  $.process.run = async (argv, o = {}) => {
    if (argv[0] === 'gh' && argv[2] === 'user') return { exitCode: account ? 0 : 1, stdout: account ? 'pal\n' : '', stderr: '' }
    if (o.env?.CHATS_SYNC) synced++
    return run(argv, o)
  }
  $.session.cwd = async () => here
  $.session.id = async () => chat
  $.process.spawn = async function* () { yield { stream: 'stdout', text: await new Promise(r => { front = r }) } }

  // each load is a chat of its own: what a chat is told once, it is told again
  let loads = 0
  const load = async () => {
    const { register } = await import(`../hooks/register.ts?friend${++loads}`)
    const hooks = {}
    register((name, fn) => { hooks[name] = fn; return { catch() {} } })
    const pass = async e => e
    await hooks['session.start']($, {}, pass)
    return {
      call: (e, next = async () => ({ result: 'ran' })) => hooks['tool.call']($, { tool_use_id: `t${Math.random()}`, ...e }, next),
      say: text => hooks['prompt.submit']($, { text, origin: { kind: 'composer' } }, async e => (e.context ?? []).join('\n')),
      turn: () => hooks['turn.start']($, { text: 'work' }, pass),
      done: () => hooks['turn.complete']($, { reason: 'answer' }, pass),
      end: () => hooks['session.end']($, {}, pass),
    }
  }
  const soon = async ok => { for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 100)); return ok() }

  put(`${outside}/x.txt`, 'x')
  await load()
  check('no settings file: chat sync runs', await soon(() => synced > 0), synced)
  await new Promise(r => setTimeout(r, 500)) // session.start doesn't wait for a sync: none of these may be counted below

  put(`${folder}/Taxes/a.txt`, 'x\n')
  put(`${lantern}/app.cs`, 'one\n'); put(`${lantern}/other.cs`, 'one\n'); put(`${lantern}/tools/tests/checks.json`, '{"checks":[]}')
  git(lantern, 'init', '-q', '-b', 'main')
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['core.autocrlf', 'false']]) git(lantern, 'config', k, v)
  git(lantern, 'add', '-A'); git(lantern, 'commit', '-qm', 'start')

  const kit = `${home}/.claude/claude-rules/settings.json`, own = `${home}/.claude/house-rules.json`
  const settings = '\uFEFF' + JSON.stringify({ owner: 'pal', projectsFolder: '~\\Claude Projects', newRepos: 'private', handsOff: ['Taxes'] })
  for (const [name, file] of [['kit settings', kit], ['house-rules.json', own]]) {
    const is = (what, ok, got) => check(`${name}: ${what}`, ok, got)
    put(file, settings); here = outside; synced = 0; account = false
    const c = await load()
    const told = await c.say('make me an app')
    is("the nudge lists that folder's projects", told.includes('Existing projects: Lantern, Taxes.') && told.includes(folder), told)
    is('and says nothing of what is only the owner\'s', !/claude-chats|AutoHotkey|the band/.test(told), told)
    here = lantern
    is('inside a project it is silent', (await (await load()).say('hello')) === '')

    const refused = async (what, e) => { const r = await c.call(e); is(`refuses ${what}`, r.deny?.includes('hands-off'), r) }
    const allowed = async (what, e) => { const r = await c.call(e); is(`allows ${what}`, !r.deny, r) }
    here = outside
    await refused('deleting a hands-off repo when gh cannot say who is signed in', { tool: 'Bash', command: 'gh repo delete pal/Taxes --yes' })
    account = true
    await refused('gh repo delete <login>/Taxes', { tool: 'Bash', command: 'gh repo delete pal/Taxes --yes' })
    await refused('the same by its bare name', { tool: 'PowerShell', command: 'gh repo delete Taxes --yes' })
    await refused('an edit in the hands-off folder', { tool: 'Edit', file_path: `${folder}/Taxes/a.txt`.replace(/\//g, '\\') })
    await refused('a commit from the hands-off folder', { tool: 'Bash', command: `cd "${folder}/Taxes" && git commit -m x` })
    await allowed('reading it', { tool: 'Bash', command: 'gh repo view pal/Taxes' })
    await allowed('another repo', { tool: 'Bash', command: 'gh repo delete pal/Taxes-old --yes' })
    await allowed('an edit in another project', { tool: 'Edit', file_path: `${lantern}/app.cs` })

    let got
    await c.call({ tool: 'Agent', description: 'x', prompt: `change ${folder}/Lantern` }, async e => { got = e.prompt; return { result: 'ran' } })
    is("the agent brief finds the project's test list", got.includes('Testing (added by house-rules)'), got)
    const launch = await c.call({ tool: 'PowerShell', agentId: 'b', command: `& "${lantern}/bin/Debug/Lantern.exe"` })
    is('a test copy outside test mode is blocked', launch.deny?.includes('starts Lantern outside its test mode'), launch)

    here = lantern
    front = undefined
    const watcher = await load()
    await soon(() => front) // started by session.start, which doesn't wait for it
    const watched = await watcher.call({ tool: 'Bash', command: 'dir' }, async () => { front(`9\t${lantern.replace(/\//g, '\\')}\\Lantern.exe\n`); await new Promise(r => setTimeout(r, 50)); return { result: 'ran' } })
    is('a project app taking the focus is noticed', watched.context?.join().includes("took the owner's focus"), watched)

    chat = 'one'; await c.turn()
    await c.call({ tool: 'Edit', file_path: `${lantern}/app.cs` }, async () => { put(`${lantern}/app.cs`, `two ${name}\n`); return { result: 'ran' } })
    await c.done()
    is('the two-chats ledger is kept', await soon(() => existsSync(`${lantern}/.git/claude-work/one.json`)))
    chat = 'two'; put(`${lantern}/other.cs`, 'two\n'); git(lantern, 'add', 'other.cs')
    const commit = await c.call({ tool: 'Bash', command: 'git commit -m mine' })
    is("and guards the other chat's work", commit.deny?.includes('another chat still has uncommitted work'), commit)
    await c.end(); await new Promise(r => setTimeout(r, 200))
    is('chat sync is never started', synced === 0, synced)
    git(lantern, 'reset', '-q', '--hard'); rmSync(`${lantern}/.git/claude-work`, { recursive: true, force: true }); rmSync(file)
  }

  // --- a settings file that is no use falls back, and nothing ordinary is stopped ---
  const exe = `& "${top}/bin/Debug/Sample.exe"`
  const bad = { 'not JSON': '{ not json', 'null': 'null', 'a list': '[]', 'no keys': '{}', 'wrong types': '{"projectsFolder": 5, "handsOff": 7, "owner": []}', 'a relative folder': '{"projectsFolder": "Code"}', 'a folder, not a file': undefined }
  for (const [name, text] of Object.entries(bad)) {
    if (text === undefined) mkdirSync(own, { recursive: true }); else put(own, text)
    here = top; synced = 0
    const c = await load()
    const got = [await c.say('hi')]
    for (const e of [{ tool: 'Bash', command: 'git status' }, { tool: 'PowerShell', command: 'dir' }, { tool: 'Edit', file_path: `${top}/app.cs` }, { tool: 'Agent', description: 'x', prompt: 'x' }]) got.push((await c.call(e)).deny)
    await c.turn(); await c.done(); await c.end()
    check(`settings file ${name}: nothing is denied and nothing throws`, got.every(g => !g), got)
    check(`settings file ${name}: the default folder`, (await c.call({ tool: 'PowerShell', agentId: 'b', command: exe })).deny?.includes('starts Sample outside'))
    await new Promise(r => setTimeout(r, 200))
    check(`settings file ${name}: still no chat sync`, synced === 0, synced)
    rmSync(own, { recursive: true })
  }
  // --- a folder that would make far too much a project is not taken ---
  const usual = `${home}/Music/Claude/Projects`, up = home.slice(0, home.lastIndexOf('/'))
  const { setupOf } = await import('../hooks/setup.ts')
  for (const f of ['~', '~\\', home, `${up}`, `${home.replace(/\//g, '//')}`, 'C:\\', 'C:', 'C:Code', '~\\..', '~/x/../..', '/', '\\\\']) {
    put(own, JSON.stringify({ projectsFolder: f }))
    const got = (await setupOf($, home)).projects
    check(`projectsFolder ${JSON.stringify(f)}: the default folder`, got === usual, got)
  }
  for (const [f, want] of [['D:\\Code\\', 'D:/Code'], ['~\\Music', `${home}/Music`], ['/d/Code', 'd:/Code']]) {
    put(own, JSON.stringify({ projectsFolder: f, handsOff: ['Taxes\\', '/', ''] }))
    const got = await setupOf($, home)
    check(`projectsFolder ${JSON.stringify(f)} is taken, odd hands-off names are cleaned`, got.projects === want && got.handsOff.join() === 'Taxes', got)
  }
  rmSync(own)

  put(own, '{ not json'); put(kit, settings); here = outside
  check('a broken house-rules.json falls back to the kit settings', (await (await load()).say('hi')).includes('Existing projects: Lantern, Taxes.'))
  rmSync(own); rmSync(kit)

  // --- a new project, as the owner and as a friend (gh stubbed) ---
  const stubs = `${home}/stubs`
  const make = (login, name) => {
    put(`${stubs}/gh.cmd`, `@echo ${login}\r\n`)
    const env = { ...process.env, USERPROFILE: home.replace(/\//g, '\\') }
    const path = Object.keys(env).find(k => k.toLowerCase() === 'path')
    env[path] = `${stubs.replace(/\//g, '\\')};${env[path]}`
    return spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/new-project/New-Project.ps1`, '-Name', name, '-Description', 'd'], { encoding: 'utf8', env })
  }
  const all = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name === '.git' ? [] : e.isDirectory() ? all(join(dir, e.name)) : [readFileSync(join(dir, e.name), 'utf8')]).join('\n')
  const mine = make('DontGoToCollege', 'Mine'), at = `${home}/Music/Claude/Projects/Mine`
  check("the owner's new project goes where it did, in their name", existsSync(`${at}/LICENSE`) && readFileSync(`${at}/LICENSE`, 'utf8').includes('DontGoToCollege'), mine.stderr)
  put(kit, settings)
  const made = make('pal', 'Widget'), widget = `${folder}/Widget`
  check("a friend's goes in their folder", existsSync(`${widget}/LICENSE`), made.stdout + made.stderr)
  const text = existsSync(widget) ? all(widget) : ''
  check('in their name, with nothing of the owner\'s', /Copyright \(c\) \d{4} pal/.test(text) && text.includes('github.com/pal/Widget') && !text.includes('DontGoToCollege'), text.slice(0, 200))
  put(kit, '{"projectsFolder": "~"}')
  const wide = make('pal', 'Wide')
  check('their whole user folder is not taken for a new project either', existsSync(`${home}/Music/Claude/Projects/Wide/LICENSE`) && !existsSync(`${home}/Wide`), wide.stdout + wide.stderr)
  put(`${stubs}/gh.cmd`, '@if "%1"=="api" exit /b 1\r\n@echo pal\r\n')
  const env = { ...process.env, USERPROFILE: home.replace(/\//g, '\\') }
  const key = Object.keys(env).find(k => k.toLowerCase() === 'path')
  env[key] = `${stubs.replace(/\//g, '\\')};${env[key]}`
  const offline = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', `${plugin}/skills/new-project/New-Project.ps1`, '-Name', 'Offline', '-Description', 'd'], { encoding: 'utf8', env })
  check('a new project is still made when GitHub cannot be reached', existsSync(`${home}/Music/Claude/Projects/Offline/LICENSE`), offline.stdout + offline.stderr)
  rmSync(kit)
}
