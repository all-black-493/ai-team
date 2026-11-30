import { eq } from "drizzle-orm"

import { db } from "@/db"
import { chats, githubConnections } from "@/db/schema"
import { repositoryOf, type Workspace } from "@/lib/workspace-sandbox"
import { workspaceFolder } from "@/lib/workspace"

// Not scoped to a user: callers check who's asking first. The agent imports
// it too.
export async function getWorkspace(chatId: string): Promise<Workspace | null> {
  const chat = await db.query.chats.findFirst({
    where: eq(chats.id, chatId),
    columns: {
      repoUrl: true,
      baseBranch: true,
      workBranch: true,
      pullRequestUrl: true,
    },
  })
  if (!chat?.repoUrl || !chat.baseBranch || !chat.workBranch) return null
  return {
    chatId,
    repoUrl: chat.repoUrl,
    baseBranch: chat.baseBranch,
    workBranch: chat.workBranch,
    pullRequestUrl: chat.pullRequestUrl,
  }
}

export async function hasGithub(userId: string) {
  const connection = await db.query.githubConnections.findFirst({
    where: eq(githubConnections.userId, userId),
    columns: { userId: true },
  })
  return Boolean(connection)
}

// The prompt's part about the chat's repository, for a bot with a sandbox.
export function workspacePrompt(workspace: Workspace | null, github: boolean) {
  if (!workspace) return {}
  const { owner, repo } = repositoryOf(workspace)
  return {
    workspace: `${owner}/${repo}`,
    workspacePath: `~/${workspaceFolder(repo, workspace.chatId)}`,
    workBranch: workspace.workBranch,
    baseBranch: workspace.baseBranch,
    github: github || undefined,
    noGithub: !github || undefined,
    pullRequest: workspace.pullRequestUrl ?? undefined,
  }
}
