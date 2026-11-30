import { z } from "zod"

const shortId = (chatId: string) =>
  chatId
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 6)

// A chat's repository is cloned into this folder of each sandbox its bots
// work in, and worked on in a branch of the chat's own. A bot's own sandbox
// serves all its chats, so each chat has a folder of its own.
export function workspaceFolder(repo: string, chatId: string) {
  return `${repo.replace(/[^\w.-]/g, "-")}-${shortId(chatId)}`
}

export function workBranchFor(title: string, chatId: string) {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
  return `ai-team/${slug ? `${slug}-` : ""}${shortId(chatId)}`
}

// What git accepts as a branch name, give or take its rarer rules.
export function isBranchName(value: string) {
  return (
    /^[\w./-]+$/.test(value) &&
    !value.startsWith("/") &&
    !value.endsWith("/") &&
    !value.endsWith(".lock") &&
    !value.startsWith("-") &&
    !value.includes("..") &&
    !value.includes("//")
  )
}

export function repositoryUrl(owner: string, repo: string) {
  return `https://github.com/${owner}/${repo}`
}

export const commitSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Say what changed.")
    .max(500, "Keep the message under 500 characters."),
})

export type CommitInput = z.infer<typeof commitSchema>

export const pullRequestSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give it a title.")
    .max(200, "Keep the title under 200 characters."),
  body: z.string().trim().max(20_000, "Keep it under 20,000 characters."),
})

export type PullRequestInput = z.infer<typeof pullRequestSchema>
