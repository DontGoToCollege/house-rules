// --- heredoc text that nothing runs isn't a release step ---
// A Python script written through a heredoc named publish.ps1 and `gh release create`, and the release gates refused the command.
// Only what's surely not run is left out: written to a file no shell is given, a message, or fed to a program that isn't a shell and,
// for Python, Node and Ruby, whose text starts no programs.
const HEREDOC = /(?<!<)<<-?[ \t]*(["']?)(\w+)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2(?=[\s)]|$)/g
const SHELL = /(?:^|[\s|;&(/\\"'`])(?:bash|sh|zsh|dash|pwsh|powershell|cmd|source|eval|xargs|ssh|iex|Invoke-Expression)(?:\.exe)?(?=$|[\s;|&)"'`])|(?:^|[;&|\n])\s*\.\s/i
const PROGRAM = /^\s*(?:\w+=\S*\s+)*(?:[^\s"']*\/)?(python[\d.]*|py|node|ruby|git|gh)(?:\.exe)?(?:\s[^<]*)?$/i
const WRITER = /^\s*(?:cat|tee)\b/
const MESSAGE = /(?:\s-m|--(?:message|body|notes|title))[\s=]+"?\$\(\s*cat\s*$/
const TARGET = /(?:>|\btee\s+(?:-a\s+)?)\s*["']?(?:[^\s"'<>]*[\\/])?([\w.-]+)["']?(?=\s|$)/
const CALLS = /\b(?:subprocess|child_process|Popen|os\.(?:system|popen|startfile|exec\w*|spawn\w*))\b|\bfrom\s+os\s+import\b/
const DATA = /\.(?:py|mjs|js|ts|cs|json|md|txt|ya?ml|xml|html|csv|toml|ini)$/i

function unrun(line: string, head: string, rest: string, after: string, calls: boolean) {
  const program = head.match(PROGRAM)?.[1]
  if (program) return /^(git|gh)$/i.test(program) || !calls
  if (!WRITER.test(head) || rest.includes('|')) return false
  if (MESSAGE.test(line)) return true
  const file = `${head} ${rest}`.match(TARGET)?.[1]
  if (!file) return false
  // a shell later in the command may find a script without naming it (s.*, a loop): then only a data file is surely not run
  return DATA.test(file) ? !after.includes(file) || (!SHELL.test(after) && !calls) : !after.includes(file) && !SHELL.test(after)
}

/** A Bash command without the heredoc bodies nothing runs. In doubt a body stays. */
export function asRun(command: string) {
  return command.replace(HEREDOC, (all, quote: string, end: string, rest: string, body: string, at: number) => {
    const line = command.slice(command.lastIndexOf('\n', at) + 1, at)
    const head = line.split(/&&|\|\||[;|&(]/).pop()!
    const runs = !quote && /\$\(|`/.test(body) // the shell runs these while it writes
    return runs || SHELL.test(rest) || !unrun(line, head, rest, command.slice(at + all.length), CALLS.test(body)) ? all : `<<${end}${rest}\n${end}`
  })
}
