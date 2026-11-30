"use client"

import { useEffect, useState } from "react"
import { GitBranchIcon } from "lucide-react"

import { workingTrees, type WorkingTree } from "@/actions/workspace"
import {
  CommitFile,
  CommitFileAdditions,
  CommitFileChanges,
  CommitFileDeletions,
  CommitFileInfo,
  CommitFilePath,
  CommitFileStatus,
} from "@/components/ai-elements/commit"
import { ChatAvatar } from "@/components/chat-avatar"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

function totals(files: Extract<WorkingTree, { state: "ready" }>["files"]) {
  return files.reduce(
    (sum, file) => ({
      additions: sum.additions + (file.additions ?? 0),
      deletions: sum.deletions + (file.deletions ?? 0),
    }),
    { additions: 0, deletions: 0 }
  )
}

function describe(tree: WorkingTree) {
  if (tree.state !== "ready") {
    return tree.state === "asleep" ? "Sandbox asleep" : "Not cloned yet"
  }
  const parts = [
    tree.files.length > 0
      ? plural(tree.files.length, "file") + " changed"
      : "No changes",
  ]
  if (tree.dirty) parts.push("some not committed")
  if (tree.unpushed === null && tree.commits > 0) parts.push("not pushed")
  else if (tree.unpushed)
    parts.push(`${plural(tree.unpushed, "commit")} to push`)
  return parts.join(" · ")
}

// Each of the chat's sandboxes and where its working tree is: the branch,
// what it changes, and what isn't committed or pushed. Read when the chat
// opens and after each answer, from running sandboxes only.
export function WorkingTrees({
  chatId,
  busy,
}: {
  chatId: string
  busy: boolean
}) {
  const [trees, setTrees] = useState<WorkingTree[]>([])

  useEffect(() => {
    if (busy) return
    let live = true
    workingTrees(chatId)
      .then((result) => live && result.ok && setTrees(result.value))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [chatId, busy])

  if (trees.length === 0) return null

  return (
    <div
      role="group"
      aria-label="Working trees"
      className="flex min-w-0 flex-wrap gap-1.5"
    >
      {trees.map((tree) => (
        <TreeChip key={tree.sandboxId} tree={tree} />
      ))}
    </div>
  )
}

function TreeChip({ tree }: { tree: WorkingTree }) {
  const names = tree.bots.map((bot) => bot.name).join(", ")
  const ready = tree.state === "ready" ? tree : null
  const { additions, deletions } = ready
    ? totals(ready.files)
    : { additions: 0, deletions: 0 }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="xs"
            className="max-w-full min-w-0"
            aria-label={`${names}'s working tree: ${describe(tree)}`}
          />
        }
      >
        <span className="flex shrink-0 -space-x-1">
          {tree.bots.slice(0, 3).map((bot) => (
            <ChatAvatar
              key={bot.id}
              seed={bot.avatar}
              className="size-4 rounded-sm ring-1 ring-card"
            />
          ))}
        </span>
        <GitBranchIcon />
        <span className="truncate font-mono">
          {ready?.branch ?? (tree.state === "asleep" ? "asleep" : "not cloned")}
        </span>
        {ready && (additions > 0 || deletions > 0) && (
          <span className="shrink-0 font-mono">
            <span className="text-added">+{additions}</span>{" "}
            <span className="text-removed">−{deletions}</span>
          </span>
        )}
        {ready?.dirty && (
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-warning"
          />
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <PopoverHeader>
          <PopoverTitle>{names}</PopoverTitle>
          <PopoverDescription>{describe(tree)}</PopoverDescription>
        </PopoverHeader>
        {ready && ready.files.length > 0 && (
          <div className="flex max-h-64 flex-col overflow-y-auto">
            {ready.files.map((file) => (
              <CommitFile key={file.path}>
                <CommitFileInfo>
                  <CommitFileStatus status={file.status} />
                  <CommitFilePath>{file.path}</CommitFilePath>
                </CommitFileInfo>
                <CommitFileChanges>
                  {file.additions !== null && (
                    <CommitFileAdditions count={file.additions} />
                  )}
                  {file.deletions !== null && (
                    <CommitFileDeletions count={file.deletions} />
                  )}
                </CommitFileChanges>
              </CommitFile>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
