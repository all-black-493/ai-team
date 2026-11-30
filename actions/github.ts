"use server"

import { auth } from "@clerk/nextjs/server"
import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"

import { db } from "@/db"
import {
  githubConnectionSchema,
  githubConnections,
  type GithubConnectionInsert,
} from "@/db/schema"
import { githubLogin } from "@/lib/github"
import { encrypt } from "@/lib/secrets"
import { attempt } from "@/lib/result"

async function session() {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }
  return userId
}

// Checks the token with GitHub, then keeps it encrypted. Returns the login
// it belongs to.
export async function connectGithub(input: GithubConnectionInsert) {
  return attempt(async () => {
    const userId = await session()
    const { token } = githubConnectionSchema.parse(input)
    const login = await githubLogin(token)
    const values = { login, token: encrypt(token) }
    await db
      .insert(githubConnections)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: githubConnections.userId, set: values })
    revalidatePath("/", "layout")
    return { login }
  })
}

export async function disconnectGithub() {
  return attempt(async () => {
    const userId = await session()
    await db
      .delete(githubConnections)
      .where(eq(githubConnections.userId, userId))
    revalidatePath("/", "layout")
  })
}
