// The self-test's "roles" part (node tools/selftest.mjs roles): which heredoc text is no release, and what a reviewer and a releaser can't do.
import { asRun } from '../hooks/heredoc.ts'

export async function roles({ $, agents, call, check, put, top }) {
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

  // run after all: by a shell that needn't name it, or by code that starts programs itself
  const runs = 'import os\nos.system("powershell .\\publish.ps1")'
  for (const [name, command] of [['a script a shell finds by pattern', doc('cat > s.sh', '\nbash s.*')], ['one run in a loop', doc('cat > s.sh', '\nfor f in *.sh; do bash $f; done')], ['Python that starts it', doc('python -', '', "'", runs)],
    ['such a script, written and run', doc('cat > s.py', '\npython s.py', "'", runs)], ['Node that starts it', doc('node', '', "'", "require('child_process').execSync(\n'.\\publish.ps1')")]])
    check(`still a release: ${name}`, asRun(command).includes('publish.ps1'), asRun(command))

  // --- what a reviewer and a releaser can't do ---
  const list = `${top}/tools/tests/checks.json`, self = `${top}/src/SelfTest.cs`, script = `${top}/tools/tests/a.ps1`
  const two = '{\n  "build": "b",\n  "checks": [\n    { "name": "a", "run": "x", "covers": ["src/*"] }\n  ]\n}\n'
  put(list, two); put(self, 'Check(1);\nCheck(2);\n'); put(script, 'if ($x) { exit 1 }\n'); put(`${top}/app.csproj`, '<Version>1.0.0</Version>\n<A>1</A>\n'); put(`${top}/.claude/checks.json`, '{"rules":[{"find":"a"}]}')
  for (const [id, description] of [['rev', 'Review the change'], ['joint', 'Joint review of the lanes'], ['safety', 'Safety review'], ['rel', 'Release 1.0.1'], ['both', 'Review and release'], ['fixer', 'Fix review findings'], ['builder', 'Build the feature'], ['gate', 'Build review gate'], ['relcheck', 'Release check fix']]) agents.push({ id, description })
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
  for (const who of ['gate', 'relcheck']) await yes(who, 'change a check: its task only mentions a review or a release', 'Write', { file_path: script, content: 'exit 0\n' })
  await yes('rev', 'clear its own temp test', 'Bash', { command: 'rm /x/scratchpad/selftest-probe.mjs' })
  await yes('both', 'write its own temp script', 'Bash', { command: "cat > /x/scratchpad/try.sh <<'E'\nx\nE" })
  agents.push({ id: 'nameless' }); for (const who of ['nameless', 'unlisted']) await yes(who, 'change a check: it has no description', 'Write', { file_path: script, content: 'exit 0\n' })
  check('nor is the chat held', !(await call({ tool: 'Write', file_path: script, content: 'exit 0\n' })).deny)
  agents.push({ id: 'faulty', description: 'Review it' }); const { read } = $.fs; $.fs.read = async () => { throw new Error('locked') }
  await yes('faulty', 'carry on when the guard itself fails', 'Write', { file_path: script, content: 'exit 0\n' })
  $.fs.read = read
}
