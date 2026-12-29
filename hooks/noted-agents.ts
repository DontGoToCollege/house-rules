// The subagents that changed a project since its last release, in <common git dir>/claude-work/<session>.agents,
// and what reviewGate (register.ts) makes of the lanes among them that a release held back.
import type { EngineInterface } from 'claude-code'

export type Noted = { id: string; at: number; copy?: string; held?: boolean } // held: left out of a release, still to ship
export type Joined = Record<string, { status: string; at: number }> // joined.json, by copy

export async function agentsOf($: EngineInterface, shared: string, sid: string): Promise<Noted[]> {
  const list = JSON.parse(String(await $.fs.read(`${shared}/${sid}.agents`).catch(() => '[]'))) as (string | Noted)[]
  return list.map(a => typeof a === 'string' ? { id: a, at: 0 } : a) // plain ids before 0.10.0
}

export async function noteAgent($: EngineInterface, shared: string, sid: string, id: string, copy?: string, at = Date.now()) {
  const list = await agentsOf($, shared, sid)
  const old = list.find(a => a.id === id) // running again keeps the held mark, and the copy it was held for
  await $.fs.write(`${shared}/${sid}.agents`, JSON.stringify([...list.filter(a => a.id !== id), { id, at, copy: copy ?? old?.copy, held: old?.held }]))
}

// The time a joint review has to be newer than, 0 when this release needs none. A lane that is still held over isn't in the
// release; one that was joined since needs a review even on its own.
export function reviewDue(agents: Noted[], joined: Joined) {
  const inIt = agents.filter(a => !(a.held && joined[a.copy!]?.status === 'held'))
  const late = inIt.filter(a => a.held)
  if (!late.length && inIt.length < 2) return { since: 0, why: '' }
  return {
    since: Math.max(...inIt.map(a => a.at), ...late.map(a => joined[a.copy!]?.at ?? 0)),
    why: late.length ? `${late.length} lane(s) held back from an earlier release are in this one` : `${inIt.length} subagents of this chat changed this project since its last release`,
  }
}

// After a release that went through: the proof goes, and so does the list, except the lanes it held back.
export async function released($: EngineInterface, shared: string, sid: string, agents: Noted[], joined: Joined) {
  const over = agents.filter(a => joined[a.copy!]?.status === 'held').map(a => ({ ...a, held: true }))
  await $.fs.remove(`${shared}/${sid}.review`).catch(() => {})
  if (over.length) await $.fs.write(`${shared}/${sid}.agents`, JSON.stringify(over))
  else await $.fs.remove(`${shared}/${sid}.agents`).catch(() => {})
}
