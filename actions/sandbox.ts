"use server"

import { auth } from "@clerk/nextjs/server"
import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/db"
import { sandboxResizeSchema, sandboxes, type SandboxResize } from "@/db/schema"
import {
  killProcess,
  listProcesses,
  messageOf,
  powerSandbox,
  resizeSandbox,
} from "@/lib/sandbox"
import { ownedSandboxes } from "@/queries/sandboxes"

// Server Function arguments come straight from the client.
const sandboxIdSchema = z.string().min(1)
const powerSchema = z.enum(["start", "stop", "restart"])
const pidSchema = z.number().int().min(2)

// One of the signed-in user's sandboxes, or it throws.
async function ownSandbox(sandboxId: string) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }
  const [row] = await ownedSandboxes([sandboxIdSchema.parse(sandboxId)])
  if (!row) {
    throw new Error("Sandbox not found")
  }
  return { ...row, owner: { userId, botId: row.botId } }
}

// Gives a sandbox more or fewer vCPUs and memory. Returns what it has now,
// or Daytona's reason when it refuses.
export async function resizeSandboxAction(
  sandboxId: string,
  input: SandboxResize
) {
  const row = await ownSandbox(sandboxId)
  const size = sandboxResizeSchema.parse(input)
  try {
    const allocation = await resizeSandbox(row.daytonaId, size, row.owner)
    await db.update(sandboxes).set(allocation).where(eq(sandboxes.id, row.id))
    revalidatePath("/sandboxes")
    return { ok: true as const, allocation }
  } catch (error) {
    return { ok: false as const, error: messageOf(error) }
  }
}

export async function powerSandboxAction(sandboxId: string, action: string) {
  const row = await ownSandbox(sandboxId)
  try {
    await powerSandbox(row.daytonaId, powerSchema.parse(action), row.owner)
    return { ok: true as const }
  } catch (error) {
    return { ok: false as const, error: messageOf(error) }
  }
}

// The processes using the most memory in a sandbox, starting it if needed.
export async function sandboxProcesses(sandboxId: string) {
  const row = await ownSandbox(sandboxId)
  return listProcesses(row.daytonaId, row.owner)
}

// Ends a process in a sandbox, to free its memory. Daytona's own daemons,
// which keep the sandbox working, can't be ended.
export async function endSandboxProcess(sandboxId: string, pid: number) {
  const row = await ownSandbox(sandboxId)
  try {
    await killProcess(row.daytonaId, pidSchema.parse(pid), row.owner)
    return { ok: true as const }
  } catch (error) {
    return { ok: false as const, error: messageOf(error) }
  }
}
