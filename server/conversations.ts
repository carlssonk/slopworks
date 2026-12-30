import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Run } from '../src/model.ts'

// A conversation held by a local CLI. `from` is the session to continue. The CLI
// copies it, so an earlier review or draft can still be continued separately.
// `spent` is the running total the CLI last reported for it.
export type Spent = { cost?: number; input?: number; output?: number }
export type Thread = { from?: string; id?: string; spent?: Spent }
export class SessionMissing extends Error {}

// The agent finished without changing files. In a normal task that is an answer
// or a question for the owner. Runners that cannot continue report the message.
export class Answered extends Error {
  answer: string
  constructor(answer: string) {
    super('The agent finished without changing any files. It said: ' + answer.slice(0, 480))
    this.answer = answer.slice(0, 12000)
  }
}

// A continued session reports the total for the whole conversation: Claude Code
// for its cost, Codex for its tokens. Count only what this message added. If the
// earlier total is unknown, leave the amount out.
export function addedUsage(result: Record<string, unknown>, thread: Thread, codex: boolean) {
  const prior = thread.from ? (thread.spent ?? {}) : { cost: 0, input: 0, output: 0 }
  const since = (total: unknown, before?: number) =>
    typeof total === 'number' && before !== undefined && total >= before
      ? total - before
      : undefined
  const number = (value: unknown) => (typeof value === 'number' ? value : undefined)
  if (!codex) {
    thread.spent = { cost: number(result.total_cost_usd) }
    return { ...result, total_cost_usd: since(result.total_cost_usd, prior.cost) }
  }
  const usage = (result.usage ?? {}) as Record<string, unknown>
  thread.spent = { input: number(usage.input_tokens), output: number(usage.output_tokens) }
  return {
    usage: {
      input_tokens: since(usage.input_tokens, prior.input),
      output_tokens: since(usage.output_tokens, prior.output),
    },
  }
}

type Session = { agent: string; id: string; spent?: Spent }
type Chat = Session & {
  project: string
  version: string
  // What the agent has already been given, so it is not sent again.
  evidence: string
  screenshot?: string
  goal: string
}
type Saved = {
  chats: Record<string, Chat>
  // The session each run started from, and the one it ended with.
  from: Record<string, Session>
  runs: Record<string, Session>
}
const chatLimit = 50

// Session IDs open conversations in the owner's CLI. They stay in this file and
// are never part of the state sent to the browser, which only holds a token.
export class Conversations {
  private file: string
  private data: Saved = { chats: {}, from: {}, runs: {} }
  constructor(dir: string) {
    this.file = join(dir, 'conversations.json')
    try {
      if (existsSync(this.file))
        this.data = { ...this.data, ...JSON.parse(readFileSync(this.file, 'utf8')) }
    } catch {
      // Losing this file only means that the next message starts a new session.
    }
  }
  private save() {
    writeFileSync(this.file + '.tmp', JSON.stringify(this.data), { mode: 0o600 })
    renameSync(this.file + '.tmp', this.file)
  }
  chat(token: string | undefined, project: string, version: string, agent: string) {
    const chat = token ? this.data.chats[token] : undefined
    if (chat?.project === project && chat.version === version && chat.agent === agent) return chat
  }
  keepChat(token: string | undefined, chat: Chat) {
    const key = token && this.data.chats[token]?.project === chat.project ? token : undefined
    const id = key ?? crypto.randomUUID()
    delete this.data.chats[id]
    this.data.chats[id] = chat
    for (const old of Object.keys(this.data.chats).slice(0, -chatLimit)) delete this.data.chats[old]
    this.save()
    return id
  }
  // Decide what a new run continues. Settings can change what the agent should
  // know, so a run on other settings starts again with the full prompt.
  // So does an edited retry, because the agent has not seen the edit.
  link(
    run: Run,
    options: { parent?: Run; retry?: Run; edited?: boolean; reply?: Run; chat?: Session },
  ) {
    const { parent, retry, edited, reply, chat } = options
    const replay = run.refresh || run.rerecord || run.saved
    const source = run.saved ? retry : (reply ?? parent)
    const kept = source?.profileVersion === run.profileVersion ? source : undefined
    const from = edited
      ? undefined
      : retry
        ? this.data.from[retry.id]
        : kept
          ? this.data.runs[kept.id]
          : chat
    if (from) this.data.from[run.id] = from
    if (replay && kept && this.data.runs[kept.id]) this.data.runs[run.id] = this.data.runs[kept.id]
    if (from || this.data.runs[run.id]) this.save()
  }
  start(run: Run, agent: string): Thread {
    const from = this.data.from[run.id]
    return from?.agent === agent ? { from: from.id, spent: from.spent } : {}
  }
  finish(run: Run, agent: string, thread: Thread, runs: Run[]) {
    if (!thread.id) return
    this.data.runs[run.id] = { agent, id: thread.id, spent: thread.spent }
    const known = new Set(runs.map((item) => item.id))
    for (const map of [this.data.runs, this.data.from])
      for (const id of Object.keys(map)) if (!known.has(id)) delete map[id]
    this.save()
  }
}
