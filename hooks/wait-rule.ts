// --- waiting on another chat (owner's rule, 2026-12-21) ---------------------
// A prompt asking to wait for another chat gets the rule spelled out; a turn that then ends without a watcher armed
// (a background Bash/PowerShell or a Monitor) gets one follow-up telling it to arm one, so the owner never has to come back.
// The wait has to point at the chat: "wait for / after / until / let", then at most four words, then "other chat" or "<name> chat".
// Both words anywhere in a sentence set it off on "because this was waiting ... push the handoff to the next chat" (2026-12-23).
const WAIT_FOR_CHAT = /\b(?:wait(?:ing)? (?:for|on|until|till)|hold off|hold on|hang on|until|till|once|after|let)\s+(?:[\w'-]+\s+){0,4}?(?:(?:other|another|those)\s+(?:claude\s+)?(?:chat|session|conversation)s?|(?!(?:this|new|fresh|same|a|one|next|separate|every|each)\b)[a-z'-]+\s+(?:claude\s+)?(?:chat|session|conversation))\b/i
const ABOUT_WAITING = /^\s*(?:are|were|is|was|why|how|what|did|does|do you)\b/i // a question about it, not a request
export const WAIT_RULE = `house-rules: this prompt may be the owner asking you to wait for another chat (to release, commit or finish). If it is, follow the rule "Waiting on another chat": before this turn ends, start a run_in_background Bash until-loop (a few hours at most, printing why it stopped) that polls what shows that chat is done: a new \`gh release list\` entry, its files no longer modified in \`git status\`, its commits on origin. When it fires, check that chat with ListAgents and carry on without asking: if its release already carries your changes, confirm that and stop (no second release); otherwise pull its work and release past its version, or continue the task. Never stash, revert or commit another chat's uncommitted changes. Never end the turn asking the owner to report back. If the other chat is already done, just carry on. If this isn't such a request, ignore this.`
export const WAIT_NUDGE = 'house-rules: the owner asked this chat to wait for another chat, and the turn ended without a watcher. Follow the rule "Waiting on another chat" now: arm a run_in_background until-loop that fires when that chat has released or committed, then carry on by yourself when it fires. If the other chat is already done, finish the work instead; if the owner didn\'t ask to wait, ignore this.'

export function asksToWait(text: string) {
  return text.split(/[.!?\n]+/).some(s => WAIT_FOR_CHAT.test(s) && !ABOUT_WAITING.test(s))
}
