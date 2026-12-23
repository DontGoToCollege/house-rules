import type { EngineInterface, ToolCallResult } from 'claude-code'

// --- am I stuck? (owner's request, 2026-12-23) --------------------------------
// A command that has said nothing for 3 minutes gets Claude told to look whether it's still getting anywhere, then again after 6 more, 12 more...
// A job in the background is judged by its output file; one in the foreground by how long it has run (the message also moves it to the background).
// shortcut: main chat's shell commands only, not subagents or Monitor; add those if one of them is ever found hanging unnoticed.
const LOOK_MS = 30_000
export const QUIET_MS = 3 * 60_000
const ENDED = /\[(?:exited with code -?\d+|killed)\]\s*$/
const OUTPUT = /Output is being written to: (.+?\.output)/

type Job = { what: string; file?: string; size: number; since: number; next: number }
const jobs = new Map<string, Job>()
let timer: { cancel: () => void } | undefined

export async function watched($: EngineInterface, e: object, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const { agentId, tool_use_id, description, command } = e as { agentId?: string; tool_use_id: string; description?: string; command?: string }
  if (agentId) return run()
  const what = String(description || command).replace(/\s+/g, ' ').slice(0, 100)
  const add = async (key: string, file?: string) => { jobs.set(key, { what, file, size: -1, since: await $.clock.now(), next: QUIET_MS }) }
  await add(tool_use_id)
  timer ??= $.clock.every(LOOK_MS, () => { look($).catch(() => {}) })
  try {
    const ran = await run()
    const file = JSON.stringify(ran).match(OUTPUT)?.[1].replace(/\\+/g, '/')
    if (file) await add(file, file)
    return ran
  } finally { jobs.delete(tool_use_id) }
}

async function look($: EngineInterface) {
  const now = await $.clock.now(), quiet: string[] = []
  for (const [key, job] of jobs) {
    if (job.file) {
      const size = (await $.fs.stat(job.file).catch(() => undefined))?.size
      if (size === undefined || (size !== job.size && ENDED.test(await $.fs.read(job.file).catch(() => '')))) { jobs.delete(key); continue }
      if (size !== job.size) { job.size = size; job.since = now; job.next = QUIET_MS }
    }
    if (now - job.since < job.next) continue
    quiet.push(`"${job.what}" (${Math.round((now - job.since) / 60_000)} min${job.file ? `, output ${job.file}` : ', in the foreground'})`)
    job.next = job.next * 2 + QUIET_MS // 3, 9, 21, 45 minutes: a job that is meant to be quiet costs little
  }
  if (!jobs.size) { timer?.cancel(); timer = undefined }
  if (quiet.length) await $.prompt.submit({ wait: false, text: `house-rules: nothing new from ${quiet.join(' and ')}. Look now, with one short command, whether it's still getting anywhere: is its process there and using CPU or disk, is the thing it waits for alive, did an error or a question stop it? Stuck: stop it, tell the owner in one line what happened, and fix or restart it. Fine: carry on (tell the owner in one line how far it is if they're waiting on it).` })
}
