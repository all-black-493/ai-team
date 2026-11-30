"use server"

import { auth } from "@clerk/nextjs/server"
import { schedules, tasks } from "@trigger.dev/sdk"
import { and, eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { getChat } from "@/chats/queries"
import { db } from "@/db"
import {
  automationInsertSchema,
  automations,
  type AutomationInsert,
} from "@/db/schema"
import { dropSchedule, scheduleOf } from "@/lib/automation-schedules"
import { attempt } from "@/lib/result"
import type { automationNow } from "@/trigger/automations"

const idSchema = z.string().min(1)

async function session() {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }
  return userId
}

async function ownAutomation(userId: string, automationId: string) {
  const automation = await db.query.automations.findFirst({
    where: and(
      eq(automations.id, idSchema.parse(automationId)),
      eq(automations.userId, userId)
    ),
  })
  if (!automation) {
    throw new Error("Automation not found")
  }
  return automation
}

// The chat must be the user's, and the bot one of its members.
async function checkTarget(values: AutomationInsert) {
  const chat = await getChat(values.chatId)
  if (!chat) {
    throw new Error("Chat not found")
  }
  if (values.botId && !chat.members.some((bot) => bot.id === values.botId)) {
    throw new Error("That bot isn't in the chat")
  }
  if (chat.members.length === 0) {
    throw new Error("The chat has no bots to run it")
  }
}

function refresh(...chatIds: string[]) {
  revalidatePath("/automations")
  for (const chatId of new Set(chatIds)) revalidatePath(`/chats/${chatId}`)
}

function scheduleError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return new Error(`Trigger.dev couldn't schedule it: ${message}`)
}

// Saves the automation and attaches its Trigger.dev schedule, paused if the
// automation is. Returns the automation.
export async function createAutomation(input: AutomationInsert) {
  return attempt(async () => {
    const userId = await session()
    const values = automationInsertSchema.parse(input)
    await checkTarget(values)
    const [row] = await db
      .insert(automations)
      .values({ ...values, botId: values.botId || null, userId })
      .returning()
    try {
      const schedule = await schedules.create(scheduleOf(row))
      if (!row.enabled) await schedules.deactivate(schedule.id)
      const [saved] = await db
        .update(automations)
        .set({
          scheduleId: schedule.id,
          nextRunAt: row.enabled ? (schedule.nextRun ?? null) : null,
        })
        .where(eq(automations.id, row.id))
        .returning()
      refresh(row.chatId)
      return saved
    } catch (error) {
      await db.delete(automations).where(eq(automations.id, row.id))
      throw scheduleError(error)
    }
  })
}

export async function updateAutomation(
  automationId: string,
  input: AutomationInsert
) {
  return attempt(async () => {
    const userId = await session()
    const existing = await ownAutomation(userId, automationId)
    const values = automationInsertSchema.parse(input)
    await checkTarget(values)
    const next = { ...existing, ...values, botId: values.botId || null }
    let schedule
    try {
      schedule = existing.scheduleId
        ? await schedules.update(existing.scheduleId, scheduleOf(next))
        : await schedules.create(scheduleOf(next))
      schedule = next.enabled
        ? await schedules.activate(schedule.id)
        : await schedules.deactivate(schedule.id)
    } catch (error) {
      throw scheduleError(error)
    }
    const [saved] = await db
      .update(automations)
      .set({
        ...values,
        botId: next.botId,
        scheduleId: schedule.id,
        nextRunAt: next.enabled ? (schedule.nextRun ?? null) : null,
      })
      .where(eq(automations.id, existing.id))
      .returning()
    refresh(existing.chatId, saved.chatId)
    return saved
  })
}

export async function setAutomationEnabled(
  automationId: string,
  enabled: boolean
) {
  return attempt(async () => {
    const userId = await session()
    const automation = await ownAutomation(userId, automationId)
    const on = z.boolean().parse(enabled)
    let nextRunAt: Date | null = null
    if (automation.scheduleId) {
      try {
        const schedule = on
          ? await schedules.activate(automation.scheduleId)
          : await schedules.deactivate(automation.scheduleId)
        nextRunAt = on ? (schedule.nextRun ?? null) : null
      } catch (error) {
        throw scheduleError(error)
      }
    }
    await db
      .update(automations)
      .set({ enabled: on, nextRunAt })
      .where(eq(automations.id, automation.id))
    refresh(automation.chatId)
  })
}

export async function deleteAutomation(automationId: string) {
  return attempt(async () => {
    const userId = await session()
    const automation = await ownAutomation(userId, automationId)
    await dropSchedule(automation.scheduleId)
    await db.delete(automations).where(eq(automations.id, automation.id))
    refresh(automation.chatId)
  })
}

// Runs it once now, whether or not it's paused.
export async function runAutomationNow(automationId: string) {
  return attempt(async () => {
    const userId = await session()
    const automation = await ownAutomation(userId, automationId)
    await tasks.trigger<typeof automationNow>("run-automation-now", {
      automationId: automation.id,
    })
  })
}
