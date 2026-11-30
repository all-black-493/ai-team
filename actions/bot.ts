"use server"

import { auth } from "@clerk/nextjs/server"
import { and, eq, inArray } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import {
  botInsertSchema,
  bots,
  chatMembers,
  chats,
  sandboxes,
  type BotInsert,
} from "@/db/schema"
import { isModelId } from "@/lib/models"
import {
  applySandboxPolicy,
  createSandbox,
  deleteSandbox,
  messageOf,
  resizeSandbox,
  specOf,
} from "@/lib/sandbox"
import { dropChatSchedules } from "@/lib/automation-schedules"

// Server Function arguments come straight from the client.
const botIdSchema = z.string().min(1)
const modelSchema = z.string().refine(isModelId, "Not a model bots can use")

const sandboxName = (botName: string) => `${botName}'s sandbox`

export async function createBot(input: BotInsert) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  // Client validation is not trusted; parse again on the server.
  const { sandbox: settings, ...values } = botInsertSchema.parse(input)

  // Every bot gets its own sandbox, on the system and at the size picked.
  // It's created before the transaction so the slow call doesn't hold one
  // open, and deleted again if the bot isn't saved.
  const spec = specOf(settings)
  const made = await createSandbox(spec, { userId })

  // Every bot starts with a direct chat. One transaction, so a failure
  // leaves no bot without its chat. (node-postgres has no db.batch.)
  const bot = await db
    .transaction(async (tx) => {
      const [bot] = await tx
        .insert(bots)
        .values({
          ...values,
          instructions: values.instructions || null,
          userId,
        })
        .returning()

      await tx.insert(sandboxes).values({
        ...spec,
        ...made,
        userId,
        name: sandboxName(bot.name),
        botId: bot.id,
      })

      // Direct chats have no name of their own; they show the bot's.
      const [chat] = await tx
        .insert(chats)
        .values({ userId, kind: "direct" })
        .returning({ id: chats.id })

      await tx.insert(chatMembers).values({ chatId: chat.id, botId: bot.id })

      return bot
    })
    .catch(async (error) => {
      await deleteSandbox(made.daytonaId, { userId }).catch((cleanupError) =>
        console.error(
          `Couldn't delete sandbox ${made.daytonaId} of an unsaved bot`,
          cleanupError
        )
      )
      throw error
    })

  // The new chat shows in the sidebar, which lives in the root layout.
  revalidatePath("/", "layout")
  return bot
}

const policyKeys = [
  "networkPolicy",
  "allowedDomains",
  "autoStopMinutes",
  "autoArchiveDays",
] as const

// Saves a bot and its sandbox's settings. A new system replaces the sandbox,
// files and all; a new size resizes it, and new network and idle settings
// apply to it as it is. Daytona can refuse a resize or a network setting:
// that comes back as `resizeError` or `networkError`, and the rest is saved.
export async function updateBot(botId: string, input: BotInsert) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const id = botIdSchema.parse(botId)
  const { sandbox: settings, ...values } = botInsertSchema.parse(input)
  const spec = specOf(settings)

  // Scoped to the signed-in user: another user's bot matches no row.
  const before = await db.query.bots.findFirst({
    where: and(eq(bots.id, id), eq(bots.userId, userId)),
    with: { sandbox: true },
  })
  if (!before) {
    throw new Error("Bot not found")
  }
  const owner = { userId, botId: id }
  const current = before.sandbox
  const replaced = !current || current.os !== spec.os
  // A different system is a different sandbox. The new one is made first,
  // so nothing is saved if Daytona can't make it.
  const made = replaced ? await createSandbox(spec, owner) : null

  const [bot] = await db
    .update(bots)
    .set({ ...values, instructions: values.instructions || null })
    .where(and(eq(bots.id, id), eq(bots.userId, userId)))
    .returning()

  let networkError: string | null = null
  let resizeError: string | null = null

  if (made) {
    // Point the bot at the new sandbox, then delete the old one.
    const row = {
      ...spec,
      ...made,
      name: sandboxName(bot.name),
      desktopUrl: null,
      desktopUrlExpiresAt: null,
    }
    if (current) {
      await db.update(sandboxes).set(row).where(eq(sandboxes.id, current.id))
      await deleteSandbox(current.daytonaId, owner).catch((error) =>
        console.error(
          `Couldn't delete replaced sandbox ${current.daytonaId}`,
          error
        )
      )
    } else {
      await db.insert(sandboxes).values({ ...row, userId, botId: bot.id })
    }
  } else if (current) {
    let allocation = {
      cpu: current.cpu,
      memory: current.memory,
      disk: current.disk,
    }
    if (spec.cpu !== current.cpu || spec.memory !== current.memory) {
      try {
        allocation = await resizeSandbox(current.daytonaId, spec, owner)
      } catch (error) {
        resizeError = messageOf(error)
      }
    }
    if (policyKeys.some((key) => spec[key] !== current[key])) {
      const applied = await applySandboxPolicy(current.daytonaId, spec, owner)
      networkError = applied.networkError
    }
    await db
      .update(sandboxes)
      .set({
        ...Object.fromEntries(policyKeys.map((key) => [key, spec[key]])),
        ...allocation,
        name: sandboxName(bot.name),
      })
      .where(eq(sandboxes.id, current.id))
  }

  // The bot's name and face show in the sidebar and the chat header.
  revalidatePath("/", "layout")
  return {
    bot,
    networkError,
    resizeError,
    replaced: replaced && Boolean(current),
  }
}

// Switches the model a bot runs on, from the composer of its chat. Its next
// answer uses it.
export async function setBotModel(botId: string, model: string) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const id = botIdSchema.parse(botId)
  const value = modelSchema.parse(model)

  const [bot] = await db
    .update(bots)
    .set({ model: value })
    .where(and(eq(bots.id, id), eq(bots.userId, userId)))
    .returning({ id: bots.id })
  if (!bot) {
    throw new Error("Bot not found")
  }
}

export async function deleteBot(botId: string) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }

  const id = botIdSchema.parse(botId)

  const direct = await db
    .select({ id: chats.id })
    .from(chats)
    .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
    .where(
      and(
        eq(chats.userId, userId),
        eq(chats.kind, "direct"),
        eq(chatMembers.botId, id)
      )
    )
  await dropChatSchedules(
    direct.map((chat) => chat.id),
    userId
  )

  await db.transaction(async (tx) => {
    // A direct chat is only ever with this bot, so it goes too. Delete it
    // first: removing the bot cascades away the memberships that link them.
    // Group chats stay and just lose the bot.
    await tx
      .delete(chats)
      .where(
        and(
          eq(chats.userId, userId),
          eq(chats.kind, "direct"),
          inArray(
            chats.id,
            tx
              .select({ id: chatMembers.chatId })
              .from(chatMembers)
              .where(eq(chatMembers.botId, id))
          )
        )
      )

    const [own] = await tx
      .select({ daytonaId: sandboxes.daytonaId })
      .from(sandboxes)
      .where(and(eq(sandboxes.botId, id), eq(sandboxes.userId, userId)))
    // Its sandbox's row goes with it.
    const [bot] = await tx
      .delete(bots)
      .where(and(eq(bots.id, id), eq(bots.userId, userId)))
      .returning({ id: bots.id })
    // Not this user's bot: throwing rolls back the chat delete above.
    if (!bot) {
      throw new Error("Bot not found")
    }

    // Last, and inside the transaction: if the sandbox can't be deleted, the
    // bot isn't either, and deleting it again retries both. Recorded without
    // the bot: the event is written on another connection, and its reference
    // to the bot would wait on this transaction's delete of it.
    if (own) {
      await deleteSandbox(own.daytonaId, { userId })
    }
  })

  revalidatePath("/", "layout")
}
