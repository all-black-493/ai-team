import "server-only"

import { cache } from "react"
import { auth } from "@clerk/nextjs/server"
import { and, eq, inArray } from "drizzle-orm"

import { db } from "@/db"
import { sandboxes } from "@/db/schema"

// The signed-in user's sandboxes, oldest first: each bot's own, and the ones
// their groups share, with the bots that work in each.
export const getUserSandboxes = cache(async () => {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) return []

  const rows = await db.query.sandboxes.findMany({
    where: eq(sandboxes.userId, userId),
    orderBy: (sandboxes, { asc }) => [asc(sandboxes.createdAt)],
    columns: {
      id: true,
      name: true,
      os: true,
      cpu: true,
      memory: true,
      disk: true,
      groupChatId: true,
    },
    with: {
      bot: { columns: { id: true, name: true, avatar: true } },
      group: { columns: { id: true, name: true } },
      members: {
        columns: {},
        with: { bot: { columns: { id: true, name: true, avatar: true } } },
      },
    },
  })

  return rows.map(({ bot, group, members, groupChatId, ...sandbox }) => ({
    ...sandbox,
    shared: groupChatId !== null,
    group: group ? { id: group.id, name: group.name ?? "Group" } : null,
    bots: bot ? [bot] : members.map((member) => member.bot),
  }))
})

export type MonitoredSandbox = Awaited<
  ReturnType<typeof getUserSandboxes>
>[number]

// Daytona's IDs for those of these sandboxes the signed-in user owns.
export async function ownedSandboxes(ids: string[]) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated || ids.length === 0) return []
  return db
    .select({
      id: sandboxes.id,
      daytonaId: sandboxes.daytonaId,
      botId: sandboxes.botId,
    })
    .from(sandboxes)
    .where(and(eq(sandboxes.userId, userId), inArray(sandboxes.id, ids)))
}
