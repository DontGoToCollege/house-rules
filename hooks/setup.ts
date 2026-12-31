/// <summary>Whose setup this is (the one place that decides the projects folder), and what follows from it.</summary>
import type { EngineInterface } from 'claude-code'

// A friend's copy has ~/.claude/house-rules.json, or the starter kit's settings.json (same keys). The owner has neither.
const FILES = ['house-rules.json', 'claude-rules/settings.json']
export type Setup = { projects: string; configured: boolean; handsOff: string[]; owner: string }

/** Never throws: a file that is unreadable or malformed, or a key that is missing or wrong, falls back. */
export async function setupOf($: EngineInterface, home: string | undefined): Promise<Setup> {
  let configured = false, json: Record<string, unknown> = {}
  for (const f of FILES) {
    const path = `${home}/.claude/${f}`
    if (!home || !(await $.fs.exists(path).catch(() => false))) continue
    configured = true
    try {
      const read = JSON.parse(String(await $.fs.read(path)).replace(/^\uFEFF/, ''))
      if (read && typeof read === 'object') { json = read; break }
    } catch { /* the next file, else the defaults */ }
  }
  const folder = winPath(String(json.projectsFolder ?? '').trim().replace(/\\/g, '/').replace(/^~(?=\/|$)/, home ?? '~')).replace(/(?!^)\/{2,}/g, '/').replace(/\/+$/, '')
  // A full path below a drive, and never the user folder or one holding it: every folder in there would count as a project.
  const usable = /^([A-Za-z]:\/|\/)./.test(folder) && !/\/\.\.?(\/|$)/.test(folder) && !`${home}/`.toLowerCase().startsWith(`${folder.toLowerCase()}/`)
  return {
    projects: usable ? folder : `${home}/Music/Claude/Projects`,
    configured,
    handsOff: [json.handsOff ?? []].flat().filter((n): n is string => typeof n === 'string').map(n => n.trim().replace(/^[\\/]+|[\\/]+$/g, '')).filter(Boolean),
    owner: typeof json.owner === 'string' ? json.owner : '',
  }
}

let login = ''
/** The settings' hands-off names as repos of the signed-in account. With no account to be had: of any owner. */
export async function handsOffRepos($: EngineInterface, s: Setup) {
  if (!s.handsOff.length) return []
  login ||= await $.process.run(['gh', 'api', 'user', '--jq', '.login'], { timeoutMs: 20000 })
    .then(r => r.exitCode === 0 ? r.stdout.trim() : '', () => '')
  return s.handsOff.map(n => n.includes('/') ? n : `${login || s.owner}/${n}`)
}

// Git Bash paths (/c/Users/...) to ones git.exe understands
export const winPath = (p: string) => p.replace(/^\/([a-zA-Z])\//, '$1:/')

/** The project folder `cwd` is in, lower-cased, or undefined outside the projects folder. */
export function projectOf(cwd: string, projects: string) {
  const path = winPath(cwd.replace(/\\/g, '/')).toLowerCase()
  return path.startsWith(`${projects.toLowerCase()}/`) ? path.slice(projects.length + 1).split('/')[0] || undefined : undefined
}

/** A hands-off name that is the folder, directly in the projects folder, holding `path`. */
export function handsOffFolder(s: Setup, path: string) {
  const folder = projectOf(path, s.projects)
  return s.handsOff.map(n => n.split('/').at(-1)!).find(n => n.toLowerCase() === folder)
}

async function folderNames($: EngineInterface, dir: string) {
  const entries = await $.fs.list(dir).catch(() => [])
  return entries.filter(e => e.kind === 'dir' && !e.name.startsWith('.') && !e.name.startsWith('_')).map(e => e.name)
}

// --- a chat outside every project folder (opt-in tracking) -----------------
// Such a chat isn't synced or flagged for backup. On its first prompt Claude gets the project names so it can join
// an existing one, or ask the owner (question box) before turning new project work into a project.
export async function projectNudge($: EngineInterface, home: string | undefined) {
  if (!home) return undefined
  const s = await setupOf($, home), projects = s.projects
  if (projectOf(await $.session.cwd(), projects) !== undefined) return undefined
  // Folders here, plus projects whose chats come from other computers (claude-chats keeps one folder per project).
  const names = [...new Set([...(await folderNames($, projects)), ...(await folderNames($, `${home}/.claude/claude-chats`))])].sort()
  // chat sync, the band and the repos named as hands-off are the owner's own: left out for anyone with a settings file
  const own = !s.configured
  return [
    `house-rules: this chat isn't in a project folder (${own ? 'Projects' : projects}\\<Project>), so it isn't tracked${own ? `: its chats don't sync through claude-chats and the band doesn't flag its GitHub backup` : ''}. That's right for one-off questions, troubleshooting and personal things: say nothing about it then.`,
    `Existing projects: ${names.join(', ')}.`,
    `If this request is work on one of them, move the session into its folder with change_directory (gh repo clone it into ${own ? 'Projects' : projects} first if it isn't on this computer and isn't hands-off).`,
    `If it matches none but looks like real project work the owner will come back to (an app, script, mod, site or tool being built or kept up), ask once through the question box whether to make it a project. Only on a yes: agree a folder name with the owner that isn't a hands-off repo (${own ? 'the rules list them, such as AutoHotkey' : s.handsOff.length ? `${s.handsOff.join(', ')}, and any the rules list` : 'the rules list them'}; never clone, touch or reuse those), follow the new-project skill, and move the session into the new folder${own ? '; from then on its chats sync and the band tracks its backup' : ''}. On a no, or no answer, carry on here and don't ask again in this chat.`,
  ].join('\n')
}
