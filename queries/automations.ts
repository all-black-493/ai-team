import "server-only"

import { auth } from "@clerk/nextjs/server"
import { and, eq } from "drizzle-orm"

import { db } from "@/db"
import { automations } from "@/db/schema"

// The signed-in user's automations, newest first, with the chat each runs
// in and the bot that answers (null for the chat's first).
export async function getAutomations(chatId?: string) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) return []
  return db.query.automations.findMany({
    where: and(
      eq(automations.userId, userId),
      chatId ? eq(automations.chatId, chatId) : undefined
    ),
    orderBy: (automations, { desc }) => [desc(automations.createdAt)],
    with: {
      bot: { columns: { id: true, name: true, avatar: true } },
    },
  })
}

export type UserAutomation = Awaited<ReturnType<typeof getAutomations>>[number]
