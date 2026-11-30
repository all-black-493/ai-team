import { RequestError } from "@octokit/request-error"
import { Octokit } from "@octokit/rest"
import { eq } from "drizzle-orm"

import { db } from "@/db"
import { githubConnections } from "@/db/schema"
import { decrypt } from "@/lib/secrets"

function github(token: string | null) {
  return new Octokit({ auth: token ?? undefined, userAgent: "ai-team" })
}

const statusOf = (error: unknown) =>
  error instanceof RequestError ? error.status : undefined

// GitHub's reason, with the detail it gives for a refused change, such as
// "No commits between main and the branch".
function reasonOf(error: unknown) {
  if (!(error instanceof RequestError)) throw error
  const data = error.response?.data as
    { message?: string; errors?: { message?: string }[] } | undefined
  const detail = data?.errors?.find((item) => item.message)?.message
  return new Error(
    [data?.message ?? error.message, detail].filter(Boolean).join(": ")
  )
}

// The user's GitHub token, or null when they haven't connected GitHub.
export async function githubToken(userId: string | null | undefined) {
  if (!userId) return null
  const connection = await db.query.githubConnections.findFirst({
    where: eq(githubConnections.userId, userId),
  })
  return connection ? decrypt(connection.token) : null
}

export async function githubLogin(token: string) {
  try {
    const { data } = await github(token).rest.users.getAuthenticated()
    return data.login
  } catch (error) {
    if (statusOf(error) === 401) {
      throw new Error("GitHub didn't accept that token.")
    }
    throw reasonOf(error)
  }
}

export async function repositoryInfo(
  owner: string,
  repo: string,
  token: string | null
) {
  try {
    const { data } = await github(token).rest.repos.get({ owner, repo })
    return { defaultBranch: data.default_branch, private: data.private }
  } catch (error) {
    if (statusOf(error) === 404) {
      throw new Error(
        token
          ? "GitHub can't find that repository, or your token can't see it."
          : "GitHub can't find that repository. For a private one, connect GitHub first."
      )
    }
    throw reasonOf(error)
  }
}

export async function branchExists(
  owner: string,
  repo: string,
  branch: string,
  token: string | null
) {
  try {
    await github(token).rest.repos.getBranch({ owner, repo, branch })
    return true
  } catch (error) {
    if (statusOf(error) === 404) return false
    throw reasonOf(error)
  }
}

// Opens a pull request from the branch, or returns the one already open.
export async function openPullRequest(
  token: string,
  {
    owner,
    repo,
    head,
    base,
    title,
    body,
  }: {
    owner: string
    repo: string
    head: string
    base: string
    title: string
    body?: string
  }
) {
  const octokit = github(token)
  try {
    const { data: open } = await octokit.rest.pulls.list({
      owner,
      repo,
      state: "open",
      head: `${owner}:${head}`,
    })
    if (open[0]) return { url: open[0].html_url, created: false }
    const { data } = await octokit.rest.pulls.create({
      owner,
      repo,
      head,
      base,
      title,
      body: body ?? "",
    })
    return { url: data.html_url, created: true }
  } catch (error) {
    throw reasonOf(error)
  }
}
