import type { EngineInterface, ToolCallResult } from 'claude-code'

// --- am I stuck? (owner's request, 2026-12-23) --------------------------------
// A command running in the background that has written nothing for 3 minutes gets Claude told to look whether it's still getting anywhere,
// then again after 9, 21, 45. Behind the scenes: the note rides along on Claude's next shell command, never as a message in the chat.
// Only when nothing carried it for 15 minutes (Claude is idle, waiting for that very command) does it become one message.
// shortcut: main chat's shell commands only, not subagents or Monitor; add those if one of them is ever found hanging unnoticed.
const LOOK_MS = 30_000
export const QUIET_MS = 3 * 60_000
const UNREAD_MS = 15 * 60_000
const ENDED = /\[(?:exited with code -?\d+|killed)\]\s*$/
const OUTPUT = /Output is being written to: (.+?\.output)/

type Job = { what: string; file: string; size: number; since: number; next: number; asked?: number }
const jobs = new Map<string, Job>()
let timer: { cancel: () => void } | undefined

export async function watched($: EngineInterface, e: object, run: () => Promise<ToolCallResult>): Promise<ToolCallResult> {
  const { agentId, description, command } = e as { agentId?: string; description?: string; command?: string }
  const ran = await run()
  if (agentId) return ran
  const file = JSON.stringify(ran).match(OUTPUT)?.[1].replace(/\\+/g, '/')
  if (file) {
    jobs.set(file, { what: String(description || command).replace(/\s+/g, ' ').slice(0, 100), file, size: -1, since: await $.clock.now(), next: QUIET_MS })
    timer ??= $.clock.every(LOOK_MS, () => { look($).catch(() => {}) })
  }
  await look($)
  const quiet = await take($, () => true)
  return quiet ? { ...ran, context: [...(ran.context ?? []), quiet] } : ran
}

async function look($: EngineInterface) {
  const now = await $.clock.now()
  for (const [key, job] of jobs) {
    const size = (await $.fs.stat(job.file).catch(() => undefined))?.size
    if (size === undefined || (size !== job.size && ENDED.test(await $.fs.read(job.file).catch(() => '')))) { jobs.delete(key); continue }
    if (size !== job.size) { job.size = size; job.since = now; job.next = QUIET_MS; job.asked = undefined }
    if (now - job.since < job.next) continue
    job.asked ??= now
    job.next = job.next * 2 + QUIET_MS // 3, 9, 21, 45 minutes: a job that is meant to be quiet costs little
  }
  if (!jobs.size) { timer?.cancel(); timer = undefined }
  const unread = await take($, job => now - job.asked! >= UNREAD_MS)
  if (unread) await $.prompt.submit({ wait: false, text: unread })
}

/** The note about the quiet jobs that match, each told once; undefined when there are none. */
async function take($: EngineInterface, which: (job: Job) => boolean) {
  const now = await $.clock.now(), quiet = [...jobs.values()].filter(job => job.asked !== undefined && which(job))
  for (const job of quiet) job.asked = undefined
  if (!quiet.length) return
  return `house-rules: nothing new from ${quiet.map(job => `"${job.what}" (${Math.round((now - job.since) / 60_000)} min, output ${job.file})`).join(' and ')}. If you don't already know it's fine, check quickly whether it's getting anywhere (its process using CPU or disk, what it waits for alive, no error or question). Fine: carry on and don't mention this. Stuck: stop it, tell the owner in one line, and fix or restart it.`
}
