import "server-only"

import { auth } from "@clerk/nextjs/server"
import { eq } from "drizzle-orm"

import { db } from "@/db"
import { githubConnections } from "@/db/schema"
import { canEncrypt } from "@/lib/secrets"

export type GithubStatus = { login: string | null; available: boolean }

// Who the signed-in user is on GitHub, if they've connected it, and whether
// the app can keep a token at all (ENCRYPTION_KEY).
export async function getGithubStatus(): Promise<GithubStatus | null> {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) return null
  const connection = await db.query.githubConnections.findFirst({
    where: eq(githubConnections.userId, userId),
    columns: { login: true },
  })
  return { login: connection?.login ?? null, available: canEncrypt() }
}
