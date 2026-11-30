"use client"

import { useCallback, useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  ArrowUpRightIcon,
  ChevronRightIcon,
  GitBranchIcon,
  GitCommitIcon,
  GitPullRequestIcon,
  RefreshCwIcon,
  UploadIcon,
} from "lucide-react"
import { Controller, useForm } from "react-hook-form"

import {
  commitWorkspace,
  connectRepository,
  createPullRequest,
  disconnectRepository,
  pushBranch,
  workspaceChanges,
} from "@/actions/workspace"
import {
  CommitFile,
  CommitFileAdditions,
  CommitFileChanges,
  CommitFileDeletions,
  CommitFileInfo,
  CommitFilePath,
  CommitFileStatus,
} from "@/components/ai-elements/commit"
import { GithubDialog } from "@/components/github-dialog"
import { chatSandboxes } from "@/components/sandbox-sheet"
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { ChatWithBot } from "@/chats/queries"
import { chatRepositorySchema, type ChatRepository } from "@/db/schema"
import { cn } from "@/lib/utils"
import {
  commitSchema,
  pullRequestSchema,
  workBranchFor,
  type CommitInput,
  type PullRequestInput,
} from "@/lib/workspace"
import type { WorkspaceChanges } from "@/lib/workspace-sandbox"
import type { GithubStatus } from "@/queries/github"

type Repository = NonNullable<ChatWithBot["repository"]>

// The chat header's view of the repository its bots work on: connect one,
// then review what the chat's branch changes in each of its sandboxes,
// commit, push and open a pull request.
export function WorkspaceSheet({
  chat,
  github,
}: {
  chat: ChatWithBot
  github: GithubStatus | null
}) {
  const [editing, setEditing] = useState(false)
  const sandboxes = chatSandboxes(chat)
  if (sandboxes.length === 0) return null

  return (
    <Sheet onOpenChange={(open) => !open && setEditing(false)}>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Repository"
            title={chat.repository?.name ?? "Repository"}
          />
        }
      >
        <GitBranchIcon />
      </SheetTrigger>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Repository</SheetTitle>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4">
          {chat.repository && !editing ? (
            <Workspace
              chat={chat}
              repository={chat.repository}
              github={github}
              onEdit={() => setEditing(true)}
            />
          ) : (
            <RepositoryForm
              chat={chat}
              onDone={() => setEditing(false)}
              onCancel={chat.repository ? () => setEditing(false) : undefined}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function RepositoryForm({
  chat,
  onDone,
  onCancel,
}: {
  chat: ChatWithBot
  onDone: () => void
  onCancel?: () => void
}) {
  const router = useRouter()
  const form = useForm({
    resolver: zodResolver(chatRepositorySchema),
    defaultValues: {
      repoUrl: chat.repository?.url ?? "",
      baseBranch: chat.repository?.baseBranch ?? "",
      workBranch: chat.repository?.workBranch ?? "",
    },
  })

  async function onSubmit(values: ChatRepository) {
    try {
      const result = await connectRepository(chat.id, values)
      if (!result.ok) {
        form.setError("repoUrl", { message: result.error })
        return
      }
      toast.add({
        title: "Repository connected",
        description: `Bots work on ${result.value.workBranch}.`,
        type: "success",
      })
      router.refresh()
      onDone()
    } catch {
      toast.add({
        title: "Couldn't connect the repository",
        description: "Something went wrong. Please try again.",
        type: "error",
      })
    }
  }

  const isSubmitting = form.formState.isSubmitting

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-4"
    >
      <FieldGroup>
        <Controller
          name="repoUrl"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="repo-url">GitHub repository</FieldLabel>
              <Input
                {...field}
                value={field.value ?? ""}
                id="repo-url"
                placeholder="https://github.com/owner/repo"
                autoComplete="off"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Controller
            name="baseBranch"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="repo-base">Base branch</FieldLabel>
                <Input
                  {...field}
                  value={field.value ?? ""}
                  id="repo-base"
                  placeholder="The default branch"
                  autoComplete="off"
                  className="font-mono"
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
          <Controller
            name="workBranch"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="repo-branch">
                  Chat&apos;s branch
                </FieldLabel>
                <Input
                  {...field}
                  value={field.value ?? ""}
                  id="repo-branch"
                  placeholder={workBranchFor(chat.title, chat.id)}
                  autoComplete="off"
                  className="font-mono"
                  aria-invalid={fieldState.invalid}
                />
                {fieldState.invalid && (
                  <FieldError errors={[fieldState.error]} />
                )}
              </Field>
            )}
          />
        </div>
      </FieldGroup>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Spinner data-icon="inline-start" />}
          Connect
        </Button>
      </div>
    </form>
  )
}

function Workspace({
  chat,
  repository,
  github,
  onEdit,
}: {
  chat: ChatWithBot
  repository: Repository
  github: GithubStatus | null
  onEdit: () => void
}) {
  const router = useRouter()
  const sandboxes = chatSandboxes(chat)
  const [sandboxId, setSandboxId] = useState(sandboxes[0]?.id ?? "")
  const [githubOpen, setGithubOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  function disconnect() {
    startTransition(async () => {
      const result = await disconnectRepository(chat.id).catch(() => null)
      if (!result?.ok) {
        toast.add({
          title: "Couldn't disconnect the repository",
          description:
            result?.error ?? "Something went wrong. Please try again.",
          type: "error",
        })
        return
      }
      router.refresh()
    })
  }

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={repository.url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 font-mono text-sm hover:underline"
          >
            {repository.name}
            <ArrowUpRightIcon className="size-3.5" />
          </a>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={onEdit}>
              Change
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={disconnect}
            >
              Disconnect
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Badge variant="secondary" className="font-mono">
            {repository.workBranch}
          </Badge>
          from
          <Badge variant="outline" className="font-mono">
            {repository.baseBranch}
          </Badge>
          {repository.pullRequestUrl && (
            <a
              href={repository.pullRequestUrl}
              target="_blank"
              rel="noreferrer"
              className="ml-1 flex items-center gap-1 hover:text-foreground"
            >
              <GitPullRequestIcon className="size-3.5" />
              Pull request
            </a>
          )}
        </div>
      </div>
      {!github?.login && (
        <Alert>
          <AlertDescription>
            Connect GitHub to push the branch and open a pull request.
          </AlertDescription>
          <AlertAction>
            <Button size="sm" onClick={() => setGithubOpen(true)}>
              Connect
            </Button>
          </AlertAction>
        </Alert>
      )}
      <GithubDialog
        status={github}
        open={githubOpen}
        onOpenChange={setGithubOpen}
      />
      {sandboxes.length > 1 && (
        <ToggleGroup
          value={[sandboxId]}
          onValueChange={(next) => next[0] && setSandboxId(next[0])}
          variant="outline"
          size="sm"
          className="flex-wrap"
        >
          {sandboxes.map((sandbox) => (
            <ToggleGroupItem key={sandbox.id} value={sandbox.id}>
              {sandbox.bots.map((bot) => bot.name).join(", ")}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      <Changes
        key={`${sandboxId}-${repository.url}-${repository.workBranch}`}
        chat={chat}
        repository={repository}
        sandboxId={sandboxId}
        canPush={Boolean(github?.login)}
      />
    </>
  )
}

type Loaded =
  | { state: "loading" }
  | { state: "error"; error: string }
  | { state: "ready"; changes: WorkspaceChanges }

function Changes({
  chat,
  repository,
  sandboxId,
  canPush,
}: {
  chat: ChatWithBot
  repository: Repository
  sandboxId: string
  canPush: boolean
}) {
  const router = useRouter()
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" })
  const [pushing, startPush] = useTransition()

  const load = useCallback(async () => {
    const result = await workspaceChanges(chat.id, sandboxId).catch(() => null)
    setLoaded(
      result?.ok
        ? { state: "ready", changes: result.value }
        : {
            state: "error",
            error: result?.error ?? "Couldn't read the branch.",
          }
    )
  }, [chat.id, sandboxId])

  useEffect(() => {
    let live = true
    workspaceChanges(chat.id, sandboxId)
      .catch(() => null)
      .then((result) => {
        if (!live) return
        setLoaded(
          result?.ok
            ? { state: "ready", changes: result.value }
            : {
                state: "error",
                error: result?.error ?? "Couldn't read the branch.",
              }
        )
      })
    return () => {
      live = false
    }
  }, [chat.id, sandboxId])

  function refresh() {
    setLoaded({ state: "loading" })
    void load()
  }

  function push() {
    startPush(async () => {
      const result = await pushBranch(chat.id, sandboxId).catch(() => null)
      if (!result?.ok) {
        toast.add({
          title: "Couldn't push",
          description:
            result?.error ?? "Something went wrong. Please try again.",
          type: "error",
        })
        return
      }
      toast.add({ title: `Pushed ${repository.workBranch}`, type: "success" })
      await load()
    })
  }

  if (loaded.state === "loading") {
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  if (loaded.state === "error") {
    return (
      <Alert variant="destructive">
        <AlertDescription>{loaded.error}</AlertDescription>
        <AlertAction>
          <Button size="sm" variant="outline" onClick={refresh}>
            Try again
          </Button>
        </AlertAction>
      </Alert>
    )
  }

  const { changes } = loaded
  const nothing = changes.files.length === 0 && changes.commits.length === 0
  const lastCommit = changes.commits[0]?.subject

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">
          {nothing
            ? "No changes yet"
            : `${changes.files.length} ${changes.files.length === 1 ? "file" : "files"} changed`}
          {changes.branch && changes.branch !== repository.workBranch && (
            <> · checked out on {changes.branch}</>
          )}
          {changes.unpushed === null
            ? changes.commits.length > 0 && " · not pushed yet"
            : changes.unpushed > 0 &&
              ` · ${changes.unpushed} ${changes.unpushed === 1 ? "commit" : "commits"} to push`}
        </span>
        <div className="ml-auto flex gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh"
            title="Refresh"
            onClick={refresh}
          >
            <RefreshCwIcon />
          </Button>
          {canPush && changes.commits.length > 0 && changes.unpushed !== 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={pushing}
              onClick={push}
            >
              {pushing ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <UploadIcon data-icon="inline-start" />
              )}
              Push
            </Button>
          )}
        </div>
      </div>
      {changes.dirty && (
        <CommitForm chatId={chat.id} sandboxId={sandboxId} onCommitted={load} />
      )}
      {canPush && changes.commits.length > 0 && !repository.pullRequestUrl && (
        <PullRequestForm
          chatId={chat.id}
          sandboxId={sandboxId}
          title={lastCommit ?? chat.title}
          onOpened={() => {
            router.refresh()
            void load()
          }}
        />
      )}
      {changes.commits.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs text-muted-foreground">Commits</h3>
          {changes.commits.map((commit) => (
            <div
              key={commit.sha}
              className="flex min-w-0 items-center gap-2 text-sm"
            >
              <GitCommitIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {commit.sha}
              </span>
              <span className="truncate">{commit.subject}</span>
            </div>
          ))}
        </section>
      )}
      {changes.files.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs text-muted-foreground">Files</h3>
          {changes.files.map((file) => (
            <FileDiff
              key={file.path}
              file={file}
              diff={diffOf(changes.diff, file.path)}
            />
          ))}
          {changes.truncated && (
            <p className="text-xs text-muted-foreground">
              The diff is too long to show whole.
            </p>
          )}
        </section>
      )}
    </div>
  )
}

function CommitForm({
  chatId,
  sandboxId,
  onCommitted,
}: {
  chatId: string
  sandboxId: string
  onCommitted: () => Promise<void>
}) {
  const form = useForm({
    resolver: zodResolver(commitSchema),
    defaultValues: { message: "" },
  })

  async function onSubmit(values: CommitInput) {
    try {
      const result = await commitWorkspace(chatId, sandboxId, values)
      if (!result.ok) {
        form.setError("message", { message: result.error })
        return
      }
      toast.add({
        title: result.value ? "Committed" : "Nothing to commit",
        type: "success",
      })
      form.reset()
      await onCommitted()
    } catch {
      toast.add({
        title: "Couldn't commit",
        description: "Something went wrong. Please try again.",
        type: "error",
      })
    }
  }

  const isSubmitting = form.formState.isSubmitting

  return (
    <form onSubmit={form.handleSubmit(onSubmit)}>
      <FieldGroup>
        <Controller
          name="message"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="commit-message">
                Commit what isn&apos;t committed
              </FieldLabel>
              <div className="flex gap-2">
                <Input
                  {...field}
                  id="commit-message"
                  placeholder="Describe the change"
                  autoComplete="off"
                  aria-invalid={fieldState.invalid}
                />
                <Button type="submit" variant="outline" disabled={isSubmitting}>
                  {isSubmitting ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <GitCommitIcon data-icon="inline-start" />
                  )}
                  Commit
                </Button>
              </div>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
      </FieldGroup>
    </form>
  )
}

function PullRequestForm({
  chatId,
  sandboxId,
  title,
  onOpened,
}: {
  chatId: string
  sandboxId: string
  title: string
  onOpened: () => void
}) {
  const [open, setOpen] = useState(false)
  const form = useForm({
    resolver: zodResolver(pullRequestSchema),
    defaultValues: { title, body: "" },
  })

  async function onSubmit(values: PullRequestInput) {
    try {
      const result = await createPullRequest(chatId, sandboxId, values)
      if (!result.ok) {
        toast.add({
          title: "Couldn't open the pull request",
          description: result.error,
          type: "error",
        })
        return
      }
      toast.add({
        title: result.value.created
          ? "Pull request opened"
          : "A pull request is already open",
        type: "success",
      })
      window.open(result.value.url, "_blank", "noreferrer")
      onOpened()
    } catch {
      toast.add({
        title: "Couldn't open the pull request",
        description: "Something went wrong. Please try again.",
        type: "error",
      })
    }
  }

  const isSubmitting = form.formState.isSubmitting

  if (!open) {
    return (
      <Button
        variant="outline"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        <GitPullRequestIcon data-icon="inline-start" />
        Open a pull request
      </Button>
    )
  }

  return (
    <form
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-3 rounded-lg border p-3"
    >
      <FieldGroup>
        <Controller
          name="title"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="pr-title">Title</FieldLabel>
              <Input
                {...field}
                id="pr-title"
                autoComplete="off"
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="body"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="pr-body">Description</FieldLabel>
              <Textarea
                {...field}
                id="pr-body"
                rows={4}
                aria-invalid={fieldState.invalid}
              />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
      </FieldGroup>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Spinner data-icon="inline-start" />}
          Push and open
        </Button>
      </div>
    </form>
  )
}

// One file's part of the branch's diff.
function diffOf(diff: string, path: string) {
  const blocks = diff.split(/^(?=diff --git )/m)
  return (
    blocks.find((block) => {
      const header = block.slice(0, block.indexOf("\n"))
      return header.endsWith(` b/${path}`)
    }) ?? ""
  )
}

function FileDiff({
  file,
  diff,
}: {
  file: WorkspaceChanges["files"][number]
  diff: string
}) {
  const lines = diff
    .split("\n")
    .filter(
      (line) =>
        !/^(diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) )/.test(
          line
        )
    )
  return (
    <Collapsible>
      <CollapsibleTrigger
        render={<CommitFile className="w-full cursor-pointer text-left" />}
        nativeButton={false}
      >
        <CommitFileInfo>
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform in-data-panel-open:rotate-90" />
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
      </CollapsibleTrigger>
      <CollapsibleContent>
        {lines.some(Boolean) ? (
          <pre className="my-1 max-h-96 overflow-auto rounded-md border bg-muted/40 py-1 font-mono text-xs">
            {lines.map((line, index) => (
              <div
                key={index}
                className={cn(
                  "px-3 whitespace-pre",
                  line.startsWith("+") && "bg-added/15",
                  line.startsWith("-") && "bg-removed/15",
                  line.startsWith("@@") && "text-muted-foreground"
                )}
              >
                {line || " "}
              </div>
            ))}
          </pre>
        ) : (
          <p className="px-2 py-1 text-xs text-muted-foreground">
            No text changes to show.
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
