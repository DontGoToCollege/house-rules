// --- each agent of a build has one thing it can't do (owner's yes, 2026-12-29) ---
// Whoever is judged can't change the judge: a reviewer doesn't change or remove a check that's there, a releaser doesn't change app
// code. Told by the subagent's description. Guardrails, not walls: only Edit/Write/NotebookEdit and the plain shell writes are seen,
// and a fault here lets the call through.
import type { EngineInterface, ToolCallInput } from 'claude-code'
import { HEREDOC } from './test-time.ts'

// "Build review gate" and "Release check fix" are builders: a verb in front, or a thing named after, makes it one
const REVIEWER = /^\s*(?!(?:fix|address|apply|add|build|make|implement|write|update|improve|change|redesign|rework|remove|create|finish|polish)\b)(?:[\w-]+\s+)?review(?![\w-])/i
const RELEASER = /^\s*(?:release(?![\w-])(?!\s+(?:check|gate|button|script|page|view|screen|pane|window|flow)\b)|review and release\b)/i
const rolesOf = (description: string) => ({ reviewer: REVIEWER.test(description), releaser: RELEASER.test(description) })

const CHECKS = /\/tools\/tests\/(?!.*\.md$)|\/\.claude\/checks\.json$|\/[^/]*self-?test[^/]*\.(?:cs|ps1|psm1|py|mjs|js|ts|rs|cpp|sh|lua)$/i
const SOURCE = /\.(?:cs|xaml|csproj|sln|slnx|props|targets|resx|manifest|ts|tsx|js|jsx|mjs|cjs|py|ps1|psm1|rs|c|cpp|h|hpp|java|kt|go|html|css|lua|sh|cmd|bat|ahk|json|xml|ya?ml|toml|svg|glsl|hlsl)$/i
const OWN = /\/scratchpad\/|\/\.claude\/handoffs\//i

const CHECK_PATH = String.raw`(?:tools[\\/]+tests(?=[\\/"'\s)]|$)|\.claude[\\/]+checks\.json|[\w.-]*self-?test[\w.-]*\.(?:cs|ps1|py|mjs|js|ts|sh)\b)`
const DESTROYS = new RegExp(String.raw`^\s*(?:(?:rm|del|erase|rmdir|rd|ri|mv|move|truncate|Remove-Item|Move-Item|Rename-Item|Clear-Content|Set-Content|Out-File)(?![\w-])|git\s+(?:-C\s+\S+\s+)?(?:rm|mv|checkout|restore)\s|sed\s(?=.*(?<=\s)-i)).*${CHECK_PATH}`, 'i')
const OVERWRITES = new RegExp(String.raw`(?<![>=-])>(?![>&=])\s*["']?[^\s"'|;&<>]*${CHECK_PATH}`, 'i')
const WRITES_CODE = /^\s*(?:cat|echo|printf|tee)\b.*(?<![=-])>\s*["']?[^\s"'|;&<>]*\.(?:cs|xaml|csproj|ts|py|mjs|js|rs|cpp|h|go|java|kt|lua|ps1|psm1|sh)\b/i

const reviewNo = (what: string) => `house-rules stopped this: a reviewer doesn't change or remove a check that's already there (${what}). You may fix app code, and add new checks or self-test lines (with Edit or Write, keeping every line that's there). If a check is wrong, report it to the chat: which one, why, and what it should say.`
const releaseNo = (what: string) => `house-rules stopped this: a releaser doesn't change app code (${what}): only version numbers, the changelog and notes, and holding a piece back with git (revert). Report what's wrong to the chat.`

/** The ban, as the agent's prompt says it up front; nothing for an agent with none. */
export function roleBrief(description: string) {
  const { reviewer, releaser } = rolesOf(description)
  return [
    reviewer ? "Reviewer (house-rules): you may fix app code and add new checks or self-test lines, but not change or delete an existing one (tools/tests, .claude/checks.json, self-test files). Report a wrong check to the chat." : '',
    releaser ? "Releaser (house-rules): you may change version numbers, the changelog and notes, and hold a piece back with git, but not otherwise edit or write app code. Report what needs fixing to the chat." : '',
  ].filter(Boolean).join('\n')
}

// every line that was there is still there, in order; a comma added after one isn't a change
const lines = (s: string) => s.split('\n').map(l => l.trim().replace(/[,;]$/, '')).filter(Boolean)
function linesKept(before: string, after: string) {
  const now = lines(after)
  let at = 0
  return lines(before).every(l => (at = now.indexOf(l, at) + 1) > 0)
}
// in a list of checks, each one that was there is there unchanged
const kept = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) ? Array.isArray(b) && a.every(x => b.some(y => JSON.stringify(x) === JSON.stringify(y)))
    : a && typeof a === 'object' ? !!b && Object.entries(a).every(([k, v]) => kept(v, (b as Record<string, unknown>)[k]))
      : a === b
const json = (s: string) => { try { return JSON.parse(s.replace(/^\uFEFF/, '')) as unknown } catch { return undefined } }
function keeps(file: string, before: string, after: string) {
  if (!/checks\.json$/i.test(file) || json(before) === undefined) return linesKept(before, after)
  return kept(json(before), json(after))
}
const unversioned = (s: string) => s.split('\n').map(l => l.replace(/version/i.test(l) ? /\d+(\.\d+)+/g : /\d+\.\d+\.\d+(\.\d+)?/g, '#')).join('\n')

const roles = new Map<string, ReturnType<typeof rolesOf>>()
// per agent and file: what was there before it started on it, so it may still mend what it added itself
const seen = new Map<string, { before: string; after: string }>()

export async function roleGuard($: EngineInterface, e: ToolCallInput): Promise<string | undefined> {
  const id = e.agentId
  if (!id) return undefined
  try {
    let role = roles.get(id)
    if (!role) {
      const description = (await $.agent.list()).find(a => a.id === id)?.description
      if (description === undefined) return undefined
      roles.set(id, role = rolesOf(description))
    }
    if (!role.reviewer && !role.releaser) return undefined
    const a = e as { command?: unknown; file_path?: unknown; notebook_path?: unknown; content?: unknown; old_string?: unknown; new_string?: unknown; replace_all?: unknown }
    if (e.tool === 'Bash' || e.tool === 'PowerShell') {
      for (const part of String(a.command ?? '').replace(HEREDOC, '$3').split(/\n|;|&&|\||\{|\}/)) {
        if (OWN.test(part.replace(/\\/g, '/'))) continue // its own temp files
        if (role.reviewer && (DESTROYS.test(part) || OVERWRITES.test(part))) return reviewNo(part.trim().slice(0, 120))
        if (role.releaser && WRITES_CODE.test(part)) return releaseNo(part.trim().slice(0, 120))
      }
      return undefined
    }
    if (e.tool !== 'Edit' && e.tool !== 'Write' && e.tool !== 'NotebookEdit') return undefined
    const path = `/${String(a.file_path ?? a.notebook_path ?? '').replace(/\\/g, '/')}`, file = path.slice(1)
    const check = role.reviewer && CHECKS.test(path), code = role.releaser && SOURCE.test(path)
    if (OWN.test(path) || (!check && !code)) return undefined
    const now = (await $.fs.exists(file)) ? String(await $.fs.read(file)).replace(/\r/g, '') : ''
    const old = String(a.old_string ?? '').replace(/\r/g, ''), put = String((e.tool === 'Write' ? a.content : a.new_string) ?? '').replace(/\r/g, '')
    const next = e.tool === 'Write' ? put : a.replace_all ? now.split(old).join(put) : now.replace(old, () => put)
    if (code && unversioned(now) !== unversioned(next)) return releaseNo(file)
    if (!check) return undefined
    const key = `${id} ${file.toLowerCase()}`, last = seen.get(key)
    const before = last?.after === now ? last.before : now
    if (!keeps(file, before, next)) return reviewNo(file)
    seen.set(key, { before, after: next })
    return undefined
  } catch { return undefined }
}
