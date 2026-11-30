import { schedules } from "@trigger.dev/sdk"
import { and, eq, inArray } from "drizzle-orm"

import { db } from "@/db"
import { automations, type Automation } from "@/db/schema"

export const AUTOMATION_TASK = "run-automation"

// Runs start on time: no window spreading them over the hour. Trigger.dev's
// free plan still applies its own.
export function scheduleOf(
  automation: Pick<Automation, "id" | "cron" | "timezone">
) {
  return {
    task: AUTOMATION_TASK,
    cron: automation.cron,
    timezone: automation.timezone,
    externalId: automation.id,
    deduplicationKey: `automation-${automation.id}`,
    window: "0m",
  } as const
}

export async function dropSchedule(scheduleId: string | null) {
  if (!scheduleId) return
  await schedules.del(scheduleId).catch((error: unknown) => {
    if ((error as { status?: number }).status !== 404) throw error
  })
}

// A chat's automations' schedules, before the chat goes: its rows go with
// it, but Trigger.dev's schedules wouldn't.
export async function dropChatSchedules(chatIds: string[], userId: string) {
  if (chatIds.length === 0) return
  const rows = await db.query.automations.findMany({
    where: and(
      inArray(automations.chatId, chatIds),
      eq(automations.userId, userId)
    ),
    columns: { scheduleId: true },
  })
  await Promise.all(rows.map((row) => dropSchedule(row.scheduleId)))
}
