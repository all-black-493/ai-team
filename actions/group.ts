"use server"

import { auth } from "@clerk/nextjs/server"
import { and, eq, inArray, isNull, notInArray, or } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { recordEvent } from "@/chats/budget-data"
import { deleteKnowledgeFiles } from "@/chats/knowledge-data"
import { db } from "@/db"
import {
  bots,
  chatMembers,
  chats,
  groupChatInsertSchema,
  groupRoles,
  knowledgeCollections,
  messageFlagInsertSchema,
  messageFlags,
  sandboxes,
  type GroupChatInsert,
  type MessageFlagInsert,
} from "@/db/schema"
import {
  BUILT_IN_ROLES,
  DEFAULT_MODERATOR,
  type BuiltInRole,
} from "@/lib/governance"
import {
  createSandbox,
  deleteSandbox,
  messageOf,
  resizeSandbox,
  specOf,
} from "@/lib/sandbox"
import { OWN_SANDBOX, arrangeSandboxes } from "@/lib/sandbox-plan"
import { dropChatSchedules } from "@/lib/automation-schedules"

// Server Function arguments come straight from the client.
const chatIdSchema = z.string().min(1)

const isBuiltIn = (kind: string | undefined): kind is BuiltInRole =>
  kind !== undefined && kind in BUILT_IN_ROLES

// Only the user's own bots, and none that belong to a group: any other ID
// matches no row, and throws.
async function assertOwnBots(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: string,
  botIds: string[]
) {
  const owned = await tx
    .select({ id: bots.id })
    .from(bots)
    .where(
      and(
        eq(bots.userId, userId),
        isNull(bots.groupChatId),
        inArray(bots.id, botIds)
      )
    )
  if (owned.length !== botIds.length) {
    throw new Error("Bot not found")
  }
}

type SharedSandbox = GroupChatInsert["sandboxes"][number]
type Made = Awaited<ReturnType<typeof createSandbox>> & {
  shared: SharedSandbox
}

// Makes a group's new shared sandboxes, before any transaction so the slow
// calls don't hold one open. If one can't be made, the rest are deleted
// again and it throws.
async function makeShared(wanted: SharedSandbox[], userId: string) {
  const settled = await Promise.allSettled(
    wanted.map(async (shared): Promise<Made> => ({
      ...(await createSandbox(specOf(shared), { userId })),
      shared,
    }))
  )
  const made = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : []
  )
  const failed = settled.find((result) => result.status === "rejected")
  if (failed) {
    await dropMade(made, userId)
    throw failed.reason
  }
  return made
}

async function dropMade(made: Made[], userId: string) {
  await Promise.all(
    made.map((one) =>
      deleteSandbox(one.daytonaId, { userId }).catch((error) =>
        console.error(`Couldn't delete unsaved sandbox ${one.daytonaId}`, error)
      )
    )
  )
}

// A made sandbox's row, for the group that shares it.
const sharedRow = (made: Made, userId: string, chatId: string) => ({
  ...specOf(made.shared),
  daytonaId: made.daytonaId,
  cpu: made.cpu,
  memory: made.memory,
  disk: made.disk,
  name: made.shared.name,
  userId,
  groupChatId: chatId,
})

// A named chat with two or more of the user's bots, each in the built-in
// role picked for it. Every group also gets the built-in roles and a
// moderator bot of its own, to keep it to its constitution. Returns the
// chat, to open it.
export async function createGroupChat(input: GroupChatInsert) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const values = groupChatInsertSchema.parse(input)
  const { name, botIds, roles, sandboxMode } = values
  // The sandboxes the group's bots share, and where each bot works.
  const plan = arrangeSandboxes(values, botIds)
  const made = await makeShared(plan.sandboxes, userId)

  const chat = await db
    .transaction(async (tx) => {
      await assertOwnBots(tx, userId, botIds)

      const [chat] = await tx
        .insert(chats)
        .values({ userId, kind: "group", name, sandboxMode })
        .returning()

      const shared =
        made.length > 0
          ? await tx
              .insert(sandboxes)
              .values(made.map((one) => sharedRow(one, userId, chat.id)))
              .returning({ id: sandboxes.id, daytonaId: sandboxes.daytonaId })
          : []
      const sandboxFor = (botId: string) => {
        const key = plan.placement[botId]
        if (!key || key === OWN_SANDBOX) return null
        const daytonaId = made.find((one) => one.shared.key === key)?.daytonaId
        return shared.find((row) => row.daytonaId === daytonaId)?.id ?? null
      }

      const created = await tx
        .insert(groupRoles)
        .values(
          (Object.keys(BUILT_IN_ROLES) as BuiltInRole[]).map((kind) => ({
            chatId: chat.id,
            kind,
            name: BUILT_IN_ROLES[kind].name,
            description: BUILT_IN_ROLES[kind].description,
            permissions: [...BUILT_IN_ROLES[kind].permissions],
          }))
        )
        .returning({ id: groupRoles.id, kind: groupRoles.kind })
      const roleId = (kind: BuiltInRole) =>
        created.find((role) => role.kind === kind)?.id

      // No sandbox and no chat of its own: it belongs to this group alone.
      const [moderator] = await tx
        .insert(bots)
        .values({ userId, ...DEFAULT_MODERATOR, groupChatId: chat.id })
        .returning({ id: bots.id })

      // A millisecond apart, so the members keep the order they were picked
      // in, with the moderator last: chats list them by when they joined.
      const joinedAt = Date.now()
      await tx.insert(chatMembers).values([
        ...botIds.map((botId, index) => {
          const kind = roles[botId]
          return {
            chatId: chat.id,
            botId,
            roleId: roleId(isBuiltIn(kind) ? kind : "member"),
            sandboxId: sandboxFor(botId),
            joinedAt: new Date(joinedAt + index),
          }
        }),
        {
          chatId: chat.id,
          botId: moderator.id,
          roleId: roleId("moderator"),
          joinedAt: new Date(joinedAt + botIds.length),
        },
      ])

      return chat
    })
    .catch(async (error) => {
      await dropMade(made, userId)
      throw error
    })

  revalidatePath("/", "layout")
  return chat
}

// The group settings: its name, the user's bots in it and every bot's role.
// The group's own bots, such as its moderator, always stay. Bots that stay
// keep their place in the order; new ones join at the end. Returns the chat.
export async function updateGroupChat(chatId: string, input: GroupChatInsert) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const id = chatIdSchema.parse(chatId)
  const values = groupChatInsertSchema.parse(input)
  const { name, botIds, roles, sandboxMode } = values
  const plan = arrangeSandboxes(values, botIds)

  // The group's shared sandboxes as they are, and what changes: new ones,
  // ones on a new system (replaced, files and all), ones that are no longer
  // used, and ones with a new size.
  const existing = await db
    .select()
    .from(sandboxes)
    .where(and(eq(sandboxes.groupChatId, id), eq(sandboxes.userId, userId)))
  const before = (key: string) => existing.find((row) => row.id === key)
  const fresh = plan.sandboxes.filter(
    (shared) => !before(shared.key) || before(shared.key)!.os !== shared.os
  )
  const removed = existing.filter(
    (row) => !plan.sandboxes.some((shared) => shared.key === row.id)
  )
  const resized = plan.sandboxes.filter((shared) => {
    const row = before(shared.key)
    return (
      row &&
      row.os === shared.os &&
      (row.cpu !== shared.cpu || row.memory !== shared.memory)
    )
  })
  const made = await makeShared(fresh, userId)

  const chat = await db
    .transaction(async (tx) => {
      // Scoped to the signed-in user: another user's chat matches no row.
      const [chat] = await tx
        .update(chats)
        .set({ name, sandboxMode })
        .where(
          and(
            eq(chats.id, id),
            eq(chats.userId, userId),
            eq(chats.kind, "group")
          )
        )
        .returning()
      if (!chat) {
        throw new Error("Group not found")
      }
      await assertOwnBots(tx, userId, botIds)

      // Where each shared sandbox is now: a replaced one keeps its row, and
      // with it every bot placed in it.
      const ids = new Map<string, string>()
      for (const shared of plan.sandboxes) {
        const row = before(shared.key)
        const one = made.find((made) => made.shared.key === shared.key)
        if (row && one) {
          await tx
            .update(sandboxes)
            .set({
              ...sharedRow(one, userId, id),
              desktopUrl: null,
              desktopUrlExpiresAt: null,
            })
            .where(eq(sandboxes.id, row.id))
          ids.set(shared.key, row.id)
        } else if (row) {
          await tx
            .update(sandboxes)
            .set({ name: shared.name })
            .where(eq(sandboxes.id, row.id))
          ids.set(shared.key, row.id)
        } else if (one) {
          const [inserted] = await tx
            .insert(sandboxes)
            .values(sharedRow(one, userId, id))
            .returning({ id: sandboxes.id })
          ids.set(shared.key, inserted.id)
        }
      }
      if (removed.length > 0) {
        await tx.delete(sandboxes).where(
          inArray(
            sandboxes.id,
            removed.map((row) => row.id)
          )
        )
      }
      const sandboxFor = (botId: string) => {
        const key = plan.placement[botId]
        return key && key !== OWN_SANDBOX ? (ids.get(key) ?? null) : null
      }

      const groupRoleIds = await tx
        .select({ id: groupRoles.id, kind: groupRoles.kind })
        .from(groupRoles)
        .where(eq(groupRoles.chatId, id))
      const member = groupRoleIds.find((role) => role.kind === "member")?.id
      // A role from this group, or Member for anything else.
      const roleFor = (botId: string) =>
        groupRoleIds.some((role) => role.id === roles[botId])
          ? roles[botId]
          : member

      const own = await tx
        .select({ id: bots.id })
        .from(bots)
        .where(eq(bots.groupChatId, id))
      const kept = [...botIds, ...own.map((bot) => bot.id)]

      await tx
        .delete(chatMembers)
        .where(
          and(eq(chatMembers.chatId, id), notInArray(chatMembers.botId, kept))
        )
      const joinedAt = Date.now()
      for (const [index, botId] of botIds.entries()) {
        const roleId = roleFor(botId)
        const sandboxId = sandboxFor(botId)
        await tx
          .insert(chatMembers)
          .values({
            chatId: id,
            botId,
            roleId,
            sandboxId,
            joinedAt: new Date(joinedAt + index),
          })
          .onConflictDoUpdate({
            target: [chatMembers.chatId, chatMembers.botId],
            set: { roleId, sandboxId },
          })
      }
      for (const { id: botId } of own) {
        if (!roles[botId]) continue
        await tx
          .update(chatMembers)
          .set({ roleId: roleFor(botId) })
          .where(and(eq(chatMembers.chatId, id), eq(chatMembers.botId, botId)))
      }
      return chat
    })
    .catch(async (error) => {
      await dropMade(made, userId)
      throw error
    })

  // Saved: now the old sandboxes can go, and the kept ones change size.
  // Daytona can refuse a resize; that comes back as `resizeError`.
  const replacedIds = existing
    .filter((row) => made.some((one) => one.shared.key === row.id))
    .map((row) => row.daytonaId)
  await Promise.all(
    [...replacedIds, ...removed.map((row) => row.daytonaId)].map((daytonaId) =>
      deleteSandbox(daytonaId, { userId }).catch((error) =>
        console.error(`Couldn't delete sandbox ${daytonaId}`, error)
      )
    )
  )
  let resizeError: string | null = null
  for (const shared of resized) {
    const row = before(shared.key)!
    try {
      const allocation = await resizeSandbox(row.daytonaId, shared, { userId })
      await db.update(sandboxes).set(allocation).where(eq(sandboxes.id, row.id))
    } catch (error) {
      resizeError = messageOf(error)
    }
  }

  revalidatePath("/", "layout")
  return { chat, resizeError }
}

// Deletes a group chat and its messages, with its roles, flags, tasks and
// own bots and the sandboxes its bots share. The user's bots stay, with
// their own sandboxes and memories.
export async function deleteGroupChat(chatId: string) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const id = chatIdSchema.parse(chatId)
  const shared = await db
    .select({ id: knowledgeCollections.id })
    .from(knowledgeCollections)
    .where(
      and(
        eq(knowledgeCollections.groupChatId, id),
        eq(knowledgeCollections.userId, userId)
      )
    )
  await deleteKnowledgeFiles({ collectionIds: shared.map((one) => one.id) })
  // The sandboxes its bots share go first: if Daytona can't delete one, the
  // group stays, and deleting it again retries.
  const own = await db
    .select({ daytonaId: sandboxes.daytonaId })
    .from(sandboxes)
    .where(and(eq(sandboxes.groupChatId, id), eq(sandboxes.userId, userId)))
  await Promise.all(own.map((row) => deleteSandbox(row.daytonaId, { userId })))
  await dropChatSchedules([id], userId)
  const [chat] = await db
    .delete(chats)
    .where(
      and(eq(chats.id, id), eq(chats.userId, userId), eq(chats.kind, "group"))
    )
    .returning({ id: chats.id })
  if (!chat) {
    throw new Error("Group not found")
  }

  revalidatePath("/", "layout")
}

// The user flags a bot's message in one of their groups. The bot answers it
// first, then a moderator reviews it: the chat carries on with those turns.
// Returns the flag.
export async function flagMessage(chatId: string, input: MessageFlagInsert) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const id = chatIdSchema.parse(chatId)
  const { messageId, botId, rule, reason } =
    messageFlagInsertSchema.parse(input)

  const flag = await db.transaction(async (tx) => {
    // Scoped to the signed-in user, and to a bot in the group.
    const [member] = await tx
      .select({ botId: chatMembers.botId })
      .from(chatMembers)
      .innerJoin(chats, eq(chats.id, chatMembers.chatId))
      .where(
        and(
          eq(chatMembers.chatId, id),
          eq(chatMembers.botId, botId),
          eq(chats.userId, userId),
          eq(chats.kind, "group")
        )
      )
    if (!member) {
      throw new Error("Bot not found")
    }
    const [open] = await tx
      .select({ id: messageFlags.id })
      .from(messageFlags)
      .where(
        and(
          eq(messageFlags.chatId, id),
          eq(messageFlags.messageId, messageId),
          or(
            eq(messageFlags.status, "awaiting_response"),
            eq(messageFlags.status, "awaiting_review")
          )
        )
      )
    if (open) {
      throw new Error("Already flagged")
    }
    const [flag] = await tx
      .insert(messageFlags)
      .values({ chatId: id, messageId, botId, rule: rule || null, reason })
      .returning()
    return flag
  })

  revalidatePath(`/chats/${id}`)
  return flag
}

// Puts one of the user's groups on autopilot, or takes it off, and starts
// its run of autopilot turns afresh. Returns whether it's on.
export async function setAutopilot(chatId: string, on: boolean) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const id = chatIdSchema.parse(chatId)
  const [chat] = await db
    .update(chats)
    .set({ autopilot: z.boolean().parse(on), autopilotTurns: 0 })
    .where(
      and(eq(chats.id, id), eq(chats.userId, userId), eq(chats.kind, "group"))
    )
    .returning({ autopilot: chats.autopilot })
  if (!chat) {
    throw new Error("Group not found")
  }
  await recordEvent({
    chatId: id,
    byUser: true,
    category: "decided",
    title: chat.autopilot
      ? "Put the group on autopilot"
      : "Took the group off autopilot",
  })

  revalidatePath(`/chats/${id}`)
  return chat.autopilot
}
