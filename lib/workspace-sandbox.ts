import type { Sandbox } from "@daytona/sdk"

import { branchExists } from "@/lib/github"
import { parseRepository } from "@/lib/knowledge"
import { repositoryUrl, workspaceFolder } from "@/lib/workspace"

export type Workspace = {
  chatId: string
  repoUrl: string
  baseBranch: string
  workBranch: string
  pullRequestUrl: string | null
}

export const BOT_EMAIL = "bot@ai-team.local"

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

async function sh(sandbox: Sandbox, script: string, timeout = 120) {
  return sandbox.process.executeCommand(
    `sh -c ${quote(script)}`,
    undefined,
    undefined,
    timeout
  )
}

export function repositoryOf(workspace: Pick<Workspace, "repoUrl">) {
  const parsed = parseRepository(workspace.repoUrl)
  if (!parsed) throw new Error("The chat's repository link isn't GitHub's")
  return {
    owner: parsed.owner,
    repo: parsed.repo,
    url: `${repositoryUrl(parsed.owner, parsed.repo)}.git`,
  }
}

export async function workspaceDir(sandbox: Sandbox, workspace: Workspace) {
  const home = (await sandbox.getUserHomeDir()) ?? "/root"
  return `${home}/${workspaceFolder(repositoryOf(workspace).repo, workspace.chatId)}`
}

// Clones the chat's repository the first time a sandbox needs it, on the
// chat's branch: the remote one if a bot elsewhere already pushed it, or a
// new one from the base branch.
export async function ensureWorkspace(
  sandbox: Sandbox,
  workspace: Workspace,
  { token, author }: { token: string | null; author: string }
) {
  const dir = await workspaceDir(sandbox, workspace)
  const branch = quote(workspace.workBranch)
  // Already cloned: back on the chat's branch if it's on another, such as
  // after the user changed it, keeping uncommitted work where git can.
  const existing = await sh(
    sandbox,
    `cd ${quote(dir)} 2>/dev/null && test -d .git || exit 3
[ "$(git rev-parse --abbrev-ref HEAD)" = ${branch} ] && exit 0
git checkout -q ${branch} 2>/dev/null || git checkout -q -b ${branch}`
  )
  if (existing.exitCode !== 3) return { dir, created: false }

  const { owner, repo, url } = repositoryOf(workspace)
  const remote = await branchExists(owner, repo, workspace.workBranch, token)
  await sandbox.git.clone(
    url,
    dir,
    remote ? workspace.workBranch : workspace.baseBranch,
    undefined,
    token ? "x-access-token" : undefined,
    token ?? undefined
  )
  const setup = [
    `cd ${quote(dir)}`,
    `git config user.name ${quote(author)}`,
    `git config user.email ${quote(BOT_EMAIL)}`,
    ...(remote ? [] : [`git checkout -q -b ${quote(workspace.workBranch)}`]),
  ].join(" && ")
  const { exitCode, result } = await sh(sandbox, setup)
  if (exitCode !== 0) {
    throw new Error(result.trim() || "Couldn't set up the chat's branch")
  }
  return { dir, created: true }
}

export type ChangedFile = {
  path: string
  status: "added" | "modified" | "deleted" | "renamed"
  additions: number | null
  deletions: number | null
}

export type WorkspaceChanges = {
  cloned: boolean
  dir: string
  branch: string | null
  // Whether anything isn't committed yet.
  dirty: boolean
  // Commits not pushed yet; null before the branch is first pushed.
  unpushed: number | null
  commits: { sha: string; subject: string }[]
  files: ChangedFile[]
  diff: string
  truncated: boolean
}

const MAX_DIFF = 300_000
const MAX_UNTRACKED = 50

// Everything on the chat's branch that isn't on the base branch: commits,
// changed files and their diff, including files not added to git yet.
export async function readChanges(
  sandbox: Sandbox,
  workspace: Workspace,
  { diff: withDiff = true }: { diff?: boolean } = {}
): Promise<WorkspaceChanges> {
  const dir = await workspaceDir(sandbox, workspace)
  const empty = {
    dir,
    branch: null,
    dirty: false,
    unpushed: null,
    commits: [],
    files: [],
    diff: "",
    truncated: false,
  }
  const base = quote(`origin/${workspace.baseBranch}`)
  const script = `cd ${quote(dir)} 2>/dev/null || exit 3
base=$(git merge-base HEAD ${base} 2>/dev/null) || base=HEAD
untracked() { git ls-files --others --exclude-standard | head -n ${MAX_UNTRACKED}; }
echo @@branch; git rev-parse --abbrev-ref HEAD
echo @@dirty; git status --porcelain | head -n 1
echo @@unpushed; git rev-list --count '@{u}..HEAD' 2>/dev/null
echo @@commits; git log --format='%h%x09%s' -n 50 "$base..HEAD"
echo @@numstat; git diff --numstat "$base"
untracked | while IFS= read -r f; do git diff --no-index --numstat -- /dev/null "$f"; done
echo @@status; git diff --name-status "$base"
untracked | while IFS= read -r f; do printf 'A\\t%s\\n' "$f"; done
${withDiff ? `echo @@diff; { git diff "$base"; untracked | while IFS= read -r f; do git diff --no-index -- /dev/null "$f"; done; } | head -c ${MAX_DIFF + 1}` : ""}`
  const { exitCode, result } = await sh(sandbox, script)
  if (exitCode === 3) return { cloned: false, ...empty }

  const sections = new Map<string, string>()
  let current = ""
  const lines = result.split("\n")
  const diffStart = lines.indexOf("@@diff")
  for (const line of lines.slice(0, diffStart === -1 ? undefined : diffStart)) {
    if (line.startsWith("@@")) current = line.slice(2)
    else sections.set(current, `${sections.get(current) ?? ""}${line}\n`)
  }
  const rows = (name: string) =>
    (sections.get(name) ?? "").split("\n").filter(Boolean)
  const diff = diffStart === -1 ? "" : lines.slice(diffStart + 1).join("\n")

  const counts = new Map<string, [number | null, number | null]>()
  for (const row of rows("numstat")) {
    const [added, deleted, ...rest] = row.split("\t")
    const path = rest.join("\t").replace(/^\/dev\/null => /, "")
    counts.set(path, [
      added === "-" ? null : Number(added),
      deleted === "-" ? null : Number(deleted),
    ])
  }
  const STATUSES: Record<string, ChangedFile["status"]> = {
    A: "added",
    M: "modified",
    D: "deleted",
    R: "renamed",
  }
  const files = rows("status").map((row): ChangedFile => {
    const [code, ...paths] = row.split("\t")
    const path = paths.at(-1) ?? ""
    const [additions, deletions] = counts.get(path) ?? [null, null]
    return {
      path,
      status: STATUSES[code[0]] ?? "modified",
      additions,
      deletions,
    }
  })
  const unpushed = rows("unpushed")[0]

  return {
    cloned: true,
    dir,
    branch: rows("branch")[0] ?? null,
    dirty: rows("dirty").length > 0,
    unpushed: unpushed === undefined ? null : Number(unpushed),
    commits: rows("commits").map((row) => {
      const [sha, ...subject] = row.split("\t")
      return { sha, subject: subject.join("\t") }
    }),
    files,
    diff: diff.slice(0, MAX_DIFF),
    truncated: diff.length > MAX_DIFF,
  }
}

// Commits everything in the workspace. Returns null when there's nothing to
// commit.
export async function commitAll(
  sandbox: Sandbox,
  workspace: Workspace,
  { message, author }: { message: string; author: string }
) {
  const dir = await workspaceDir(sandbox, workspace)
  const status = await sh(sandbox, `cd ${quote(dir)} && git status --porcelain`)
  if (status.exitCode !== 0) throw new Error("The repository isn't cloned yet")
  if (!status.result.trim()) return null
  await sandbox.git.add(dir, ["."])
  const { sha } = await sandbox.git.commit(dir, message, author, BOT_EMAIL)
  return sha
}

export async function pushWorkspace(
  sandbox: Sandbox,
  workspace: Workspace,
  token: string
) {
  const dir = await workspaceDir(sandbox, workspace)
  await sandbox.git.push(
    dir,
    "x-access-token",
    token,
    workspace.workBranch,
    "origin",
    true
  )
}
