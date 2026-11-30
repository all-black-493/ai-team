"use server"

import { auth } from "@clerk/nextjs/server"
import { and, eq, inArray } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { recordEvent } from "@/chats/budget-data"
import { getChat } from "@/chats/queries"
import { getWorkspace } from "@/chats/workspace"
import { db } from "@/db"
import {
  chatRepositorySchema,
  chats,
  githubConnections,
  sandboxes,
  type ChatRepository,
} from "@/db/schema"
import {
  branchExists,
  githubToken,
  openPullRequest,
  repositoryInfo,
} from "@/lib/github"
import { parseRepository } from "@/lib/knowledge"
import { attempt } from "@/lib/result"
import { getStartedSandbox, runningSandbox } from "@/lib/sandbox"
import {
  commitSchema,
  pullRequestSchema,
  repositoryUrl,
  workBranchFor,
  type CommitInput,
  type PullRequestInput,
} from "@/lib/workspace"
import {
  commitAll,
  ensureWorkspace,
  pushWorkspace,
  readChanges,
  repositoryOf,
  type ChangedFile,
} from "@/lib/workspace-sandbox"

const idSchema = z.string().min(1)

async function ownChat(chatId: string) {
  const { isAuthenticated, userId } = await auth()
  if (!isAuthenticated) {
    throw new Error("Unauthorized")
  }
  const chat = await getChat(idSchema.parse(chatId))
  if (!chat) {
    throw new Error("Chat not found")
  }
  return { chat, userId }
}

// One of the sandboxes the chat's bots work in, started, with the chat's
// repository cloned in it.
async function workspaceSandbox(chatId: string, sandboxId: string) {
  const { chat, userId } = await ownChat(chatId)
  const id = idSchema.parse(sandboxId)
  const bots = chat.members.filter((member) => member.sandbox?.id === id)
  const row = await db.query.sandboxes.findFirst({
    where: and(eq(sandboxes.id, id), eq(sandboxes.userId, userId)),
    columns: { daytonaId: true },
  })
  if (!row || bots.length === 0) {
    throw new Error("That sandbox isn't one of this chat's")
  }
  const workspace = await getWorkspace(chat.id)
  if (!workspace) {
    throw new Error("Connect a repository to this chat first")
  }
  const owner = { userId, botId: bots[0].id }
  const token = await githubToken(userId)
  const sandbox = await getStartedSandbox(row.daytonaId, owner)
  await ensureWorkspace(sandbox, workspace, { token, author: bots[0].name })
  return { chat, userId, workspace, sandbox, token }
}

// Points the chat at a GitHub repository. Its bots clone it the next time
// they use their sandboxes, on the chat's own branch, made from the base
// branch (the repository's default unless given).
export async function connectRepository(chatId: string, input: ChatRepository) {
  return attempt(async () => {
    const { chat, userId } = await ownChat(chatId)
    const values = chatRepositorySchema.parse(input)
    const parsed = parseRepository(values.repoUrl ?? "")
    if (!parsed) throw new Error("Use a GitHub repository link")
    const token = await githubToken(userId)
    const info = await repositoryInfo(parsed.owner, parsed.repo, token)
    const baseBranch = values.baseBranch || parsed.ref || info.defaultBranch
    if (
      baseBranch !== info.defaultBranch &&
      !(await branchExists(parsed.owner, parsed.repo, baseBranch, token))
    ) {
      throw new Error(`The repository has no branch called ${baseBranch}.`)
    }
    const workBranch = values.workBranch || workBranchFor(chat.title, chat.id)
    if (workBranch === baseBranch) {
      throw new Error("Give the chat a branch of its own, not the base branch.")
    }
    const repoUrl = repositoryUrl(parsed.owner, parsed.repo)
    const unchanged =
      chat.repository?.url === repoUrl &&
      chat.repository.workBranch === workBranch
    await db
      .update(chats)
      .set({
        repoUrl,
        baseBranch,
        workBranch,
        ...(!unchanged && { pullRequestUrl: null }),
      })
      .where(and(eq(chats.id, chat.id), eq(chats.userId, userId)))
    await recordEvent({
      chatId: chat.id,
      byUser: true,
      category: "changed",
      title: `Connected ${parsed.owner}/${parsed.repo}`,
      detail: `On ${workBranch}, from ${baseBranch}`,
    })
    revalidatePath(`/chats/${chat.id}`)
    return { repoUrl, baseBranch, workBranch }
  })
}

// The clones in the chat's sandboxes stay; its bots just stop working on
// them.
export async function disconnectRepository(chatId: string) {
  return attempt(async () => {
    const { chat, userId } = await ownChat(chatId)
    await db
      .update(chats)
      .set({
        repoUrl: null,
        baseBranch: null,
        workBranch: null,
        pullRequestUrl: null,
      })
      .where(and(eq(chats.id, chat.id), eq(chats.userId, userId)))
    if (chat.repository) {
      await recordEvent({
        chatId: chat.id,
        byUser: true,
        category: "changed",
        title: `Disconnected ${chat.repository.name}`,
      })
    }
    revalidatePath(`/chats/${chat.id}`)
  })
}

// What the chat's branch changes in one of its sandboxes. Starts the
// sandbox, and clones the repository there if no bot has yet.
export async function workspaceChanges(chatId: string, sandboxId: string) {
  return attempt(async () => {
    const { workspace, sandbox } = await workspaceSandbox(chatId, sandboxId)
    return readChanges(sandbox, workspace)
  })
}

async function authorFor(userId: string) {
  const connection = await db.query.githubConnections.findFirst({
    where: eq(githubConnections.userId, userId),
    columns: { login: true },
  })
  return connection?.login ?? "AI Team"
}

// Commits everything not committed yet. Returns the commit, or null when
// there was nothing to commit.
export async function commitWorkspace(
  chatId: string,
  sandboxId: string,
  input: CommitInput
) {
  return attempt(async () => {
    const { message } = commitSchema.parse(input)
    const { chat, userId, workspace, sandbox } = await workspaceSandbox(
      chatId,
      sandboxId
    )
    const sha = await commitAll(sandbox, workspace, {
      message,
      author: await authorFor(userId),
    })
    if (sha) {
      await recordEvent({
        chatId: chat.id,
        byUser: true,
        category: "did",
        title: `Committed to ${workspace.workBranch}`,
        detail: message,
      })
    }
    return sha
  })
}

async function requireToken(token: string | null) {
  if (!token) {
    throw new Error("Connect GitHub to push and open pull requests.")
  }
  return token
}

export async function pushBranch(chatId: string, sandboxId: string) {
  return attempt(async () => {
    const { chat, workspace, sandbox, token } = await workspaceSandbox(
      chatId,
      sandboxId
    )
    await pushWorkspace(sandbox, workspace, await requireToken(token))
    await recordEvent({
      chatId: chat.id,
      byUser: true,
      category: "did",
      title: `Pushed ${workspace.workBranch}`,
    })
  })
}

// Pushes the branch, then opens its pull request, or finds the one open.
export async function createPullRequest(
  chatId: string,
  sandboxId: string,
  input: PullRequestInput
) {
  return attempt(async () => {
    const { title, body } = pullRequestSchema.parse(input)
    const { chat, userId, workspace, sandbox, token } = await workspaceSandbox(
      chatId,
      sandboxId
    )
    const key = await requireToken(token)
    await pushWorkspace(sandbox, workspace, key)
    const { owner, repo } = repositoryOf(workspace)
    const pullRequest = await openPullRequest(key, {
      owner,
      repo,
      head: workspace.workBranch,
      base: workspace.baseBranch,
      title,
      body,
    })
    await db
      .update(chats)
      .set({ pullRequestUrl: pullRequest.url })
      .where(and(eq(chats.id, chat.id), eq(chats.userId, userId)))
    if (pullRequest.created) {
      await recordEvent({
        chatId: chat.id,
        byUser: true,
        category: "did",
        title: `Opened a pull request: ${title}`,
        detail: pullRequest.url,
      })
    }
    revalidatePath(`/chats/${chat.id}`)
    return pullRequest
  })
}

export type WorkingTree = {
  sandboxId: string
  bots: { id: string; name: string; avatar: string }[]
} & (
  | { state: "asleep" | "not-cloned" }
  | {
      state: "ready"
      branch: string | null
      dirty: boolean
      unpushed: number | null
      commits: number
      files: ChangedFile[]
    }
)

// Where each of the chat's sandboxes is with its repository, for the
// composer. Only running sandboxes are read: this never starts one, or
// clones the repository.
export async function workingTrees(chatId: string) {
  return attempt(async (): Promise<WorkingTree[]> => {
    const { chat, userId } = await ownChat(chatId)
    const workspace = await getWorkspace(chat.id)
    if (!workspace) return []
    const bySandbox = new Map<string, WorkingTree["bots"]>()
    for (const member of chat.members) {
      if (!member.sandbox) continue
      const bots = bySandbox.get(member.sandbox.id) ?? []
      bots.push({ id: member.id, name: member.name, avatar: member.avatar })
      bySandbox.set(member.sandbox.id, bots)
    }
    if (bySandbox.size === 0) return []
    const rows = await db
      .select({ id: sandboxes.id, daytonaId: sandboxes.daytonaId })
      .from(sandboxes)
      .where(
        and(
          inArray(sandboxes.id, [...bySandbox.keys()]),
          eq(sandboxes.userId, userId)
        )
      )
    return Promise.all(
      rows.map(async (row): Promise<WorkingTree> => {
        const base = { sandboxId: row.id, bots: bySandbox.get(row.id) ?? [] }
        const sandbox = await runningSandbox(row.daytonaId)
        if (!sandbox) return { ...base, state: "asleep" }
        const changes = await readChanges(sandbox, workspace, { diff: false })
        if (!changes.cloned) return { ...base, state: "not-cloned" }
        return {
          ...base,
          state: "ready",
          branch: changes.branch,
          dirty: changes.dirty,
          unpushed: changes.unpushed,
          commits: changes.commits.length,
          files: changes.files,
        }
      })
    )
  })
}
