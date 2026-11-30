import { schedules, task } from "@trigger.dev/sdk"
import { chat, defaultStorage } from "@trigger.dev/sdk/ai"
import { AgentChat } from "@trigger.dev/sdk/chat"
import { and, eq } from "drizzle-orm"
import { nanoid } from "nanoid"

import { loadLimits, recordEvent, spendOf } from "@/chats/budget-data"
import { loadGroupState } from "@/chats/governance-data"
import { db } from "@/db"
import { agentTurns, automations, type Automation } from "@/db/schema"
import { dropSchedule } from "@/lib/automation-schedules"
import { budgetOf, describeScope } from "@/lib/budget"
import type { botChat, BotUIMessage } from "@/trigger/chat"
import { textOf } from "@/trigger/context"

const RESULT_LENGTH = 500
// How long the chat has to start answering.
const START_WITHIN_MS = 2 * 60_000

const loadTranscript = chat.createLoadTranscriptAction(defaultStorage)

// The turn that answers the message, once it's over, from the turn ledger:
// the chat records each turn against the message it follows.
async function turnAfter(chatId: string, messageId: string, limitMs: number) {
  const started = Date.now()
  while (Date.now() - started < limitMs) {
    const turn = await db.query.agentTurns.findFirst({
      where: and(
        eq(agentTurns.chatId, chatId),
        eq(agentTurns.afterMessageId, messageId)
      ),
      columns: { status: true },
    })
    if (!turn && Date.now() - started > START_WITHIN_MS) return null
    if (turn && turn.status !== "pending" && turn.status !== "running") {
      return turn.status
    }
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
  return null
}

// The answer's text, for the automation's list. The transcript is saved
// just after the turn is recorded done, so it's read until the answer shows.
async function answerAfter(chatId: string, messageId: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const { messages } = await loadTranscript({ chatId })
      const index = messages.findIndex((message) => message.id === messageId)
      const answer = index === -1 ? undefined : messages[index + 1]
      if (answer?.role === "assistant") return textOf(answer).trim()
    } catch (error) {
      console.error("Couldn't read the answer", error)
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  return ""
}

async function finish(
  automation: Automation,
  values: Pick<Automation, "lastStatus" | "lastResult"> & {
    nextRunAt?: Date | null
  }
) {
  await db
    .update(automations)
    .set({ lastRunAt: new Date(), ...values })
    .where(eq(automations.id, automation.id))
}

// Sends the automation's message to its chat, as if the user had, for its
// bot to answer, and waits for the answer. A paused automation's schedule
// doesn't run it, and nothing runs once a spend limit is used up.
async function runAutomation(
  automationId: string,
  { scheduled, next }: { scheduled: boolean; next?: Date }
) {
  const automation = await db.query.automations.findFirst({
    where: eq(automations.id, automationId),
  })
  if (!automation || (scheduled && !automation.enabled)) return
  const nextRunAt = next ?? automation.nextRunAt

  const state = await loadGroupState(automation.chatId)
  if (state.userId !== automation.userId) return
  const limits = await loadLimits(state.userId)
  const budget = budgetOf(limits, await spendOf(state.userId, state.id))
  if (budget.exhausted) {
    await finish(automation, {
      lastStatus: "skipped",
      lastResult: `Spend limit reached: ${describeScope(budget.scopes[0])}.`,
      nextRunAt,
    })
    return
  }
  const bot =
    state.members.find((member) => member.id === automation.botId) ??
    state.members[0]
  if (!bot) {
    await finish(automation, {
      lastStatus: "failed",
      lastResult: "The chat has no bots left.",
      nextRunAt,
    })
    return
  }

  const message: BotUIMessage = {
    id: `automation-${nanoid()}`,
    role: "user",
    parts: [{ type: "text", text: automation.prompt }],
    metadata: { automation: { id: automation.id, name: automation.name } },
  }
  const agent = new AgentChat<typeof botChat>({
    agent: "bot-chat",
    id: state.id,
    clientData: { botId: bot.id },
    streamTimeoutSeconds: limits.maxTaskMinutes * 60,
  })
  try {
    // The answer is read from the turn ledger and the transcript, not this
    // stream: dropping it doesn't stop the turn.
    const stream = await agent.sendRaw([message])
    void stream.cancel().catch(() => {})
    const status = await turnAfter(
      state.id,
      message.id,
      (limits.maxTaskMinutes + 2) * 60_000
    )
    const answer =
      status === "done" ? await answerAfter(state.id, message.id) : ""
    await finish(automation, {
      lastStatus: status === "done" ? "done" : "failed",
      lastResult:
        status === "done"
          ? answer.slice(0, RESULT_LENGTH) || null
          : status
            ? `The turn ${status === "stopped" ? "was stopped" : "failed"}.`
            : "The chat didn't answer in time.",
      nextRunAt,
    })
  } catch (error) {
    await finish(automation, {
      lastStatus: "failed",
      lastResult: (error instanceof Error
        ? error.message
        : String(error)
      ).slice(0, RESULT_LENGTH),
      nextRunAt,
    })
  }
  await recordEvent({
    chatId: state.id,
    botId: bot.id,
    category: "did",
    title: `Ran the automation “${automation.name}”`,
  })
}

// Each automation is one imperative schedule on this task, made by
// actions/automation.ts, with the automation's ID as its external ID.
export const scheduledAutomation = schedules.task({
  id: "run-automation",
  maxDuration: 3600,
  // A retry would send the message again.
  retry: { maxAttempts: 1 },
  run: async (payload) => {
    const exists =
      payload.externalId &&
      (await db.query.automations.findFirst({
        where: eq(automations.id, payload.externalId),
        columns: { id: true },
      }))
    // Its automation went with its chat: the schedule goes too.
    if (!exists) return dropSchedule(payload.scheduleId)
    await runAutomation(exists.id, {
      scheduled: true,
      next: payload.upcoming[0],
    })
  },
})

export const automationNow = task({
  id: "run-automation-now",
  maxDuration: 3600,
  retry: { maxAttempts: 1 },
  run: async ({ automationId }: { automationId: string }) => {
    await runAutomation(automationId, { scheduled: false })
  },
})
