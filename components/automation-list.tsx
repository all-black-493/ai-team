"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { formatDistanceToNowStrict } from "date-fns"
import {
  CalendarClockIcon,
  EllipsisIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"

import {
  deleteAutomation,
  runAutomationNow,
  setAutomationEnabled,
} from "@/actions/automation"
import {
  AutomationDialog,
  type AutomationChat,
} from "@/components/automation-dialog"
import { ChatAvatar } from "@/components/chat-avatar"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { describeSchedule } from "@/lib/automation"
import type { UserAutomation } from "@/queries/automations"

const STATUS: Record<
  NonNullable<UserAutomation["lastStatus"]>,
  { label: string; variant: "secondary" | "destructive" | "outline" }
> = {
  done: { label: "Done", variant: "secondary" },
  failed: { label: "Failed", variant: "destructive" },
  skipped: { label: "Skipped", variant: "outline" },
}

export function AutomationList({
  automations,
  chats,
  chatId,
}: {
  automations: UserAutomation[]
  chats: AutomationChat[]
  // Only this chat's, with new ones starting in it.
  chatId?: string
}) {
  const [creating, setCreating] = useState(false)
  const canCreate = chats.some((chat) => chat.members.length > 0)
  const create = (
    <Button disabled={!canCreate} onClick={() => setCreating(true)}>
      <PlusIcon data-icon="inline-start" />
      New automation
    </Button>
  )

  return (
    <div className="flex flex-col gap-4">
      {automations.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClockIcon />
            </EmptyMedia>
            <EmptyTitle>No automations yet</EmptyTitle>
            <EmptyDescription>
              {canCreate
                ? "Have a bot do something on a schedule, like a morning report."
                : "Create a bot first."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{create}</EmptyContent>
        </Empty>
      ) : (
        <>
          <div className="flex justify-end">{create}</div>
          <ItemGroup className="gap-3">
            {automations.map((automation) => (
              <AutomationRow
                key={automation.id}
                automation={automation}
                chats={chats}
                showChat={!chatId}
              />
            ))}
          </ItemGroup>
        </>
      )}
      <AutomationDialog
        chats={chats.filter((chat) => chat.members.length > 0)}
        chatId={chatId}
        open={creating}
        onOpenChange={setCreating}
      />
    </div>
  )
}

function AutomationRow({
  automation,
  chats,
  showChat,
}: {
  automation: UserAutomation
  chats: AutomationChat[]
  showChat: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const chat = chats.find((one) => one.id === automation.chatId)
  const bot = automation.bot ?? chat?.members[0]
  const status = automation.lastStatus && STATUS[automation.lastStatus]

  function act(
    run: () => Promise<{ ok: boolean; error?: string }>,
    done?: string
  ) {
    startTransition(async () => {
      try {
        const result = await run()
        if (!result.ok) {
          toast.add({
            title: "That didn't work",
            description: result.error,
            type: "error",
          })
          return
        }
        if (done) toast.add({ title: done, type: "success" })
        router.refresh()
      } catch {
        toast.add({
          title: "That didn't work",
          description: "Something went wrong. Please try again.",
          type: "error",
        })
      }
    })
  }

  return (
    <Item variant="outline" className="items-start">
      <ItemContent className="min-w-0 gap-1.5">
        <ItemTitle className="flex-wrap">
          {automation.name}
          {!automation.enabled && <Badge variant="outline">Paused</Badge>}
        </ItemTitle>
        <ItemDescription className="line-clamp-2">
          {automation.prompt}
        </ItemDescription>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            {describeSchedule(automation.cron)} ({automation.timezone})
          </span>
          {automation.enabled && automation.nextRunAt && (
            <time
              dateTime={automation.nextRunAt.toISOString()}
              suppressHydrationWarning
            >
              Next in {formatDistanceToNowStrict(automation.nextRunAt)}
            </time>
          )}
          {showChat && chat && (
            <Link
              href={`/chats/${chat.id}`}
              className="flex items-center gap-1.5 hover:text-foreground"
            >
              <ChatAvatar
                seed={chat.members[0]?.avatar ?? chat.id}
                className="size-4 rounded-sm"
              />
              {chat.title}
            </Link>
          )}
          {chat?.kind === "group" && bot && <span>{bot.name} answers</span>}
        </div>
        {automation.lastRunAt && status && (
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Badge variant={status.variant}>{status.label}</Badge>
            <time
              dateTime={automation.lastRunAt.toISOString()}
              suppressHydrationWarning
              className="shrink-0 text-muted-foreground"
            >
              {formatDistanceToNowStrict(automation.lastRunAt, {
                addSuffix: true,
              })}
            </time>
            {automation.lastResult && (
              <span className="truncate text-muted-foreground">
                {automation.lastResult}
              </span>
            )}
          </div>
        )}
      </ItemContent>
      <ItemActions>
        <Switch
          checked={automation.enabled}
          disabled={pending}
          aria-label={automation.enabled ? "Pause" : "Turn on"}
          onCheckedChange={(enabled) =>
            act(() => setAutomationEnabled(automation.id, enabled))
          }
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${automation.name} actions`}
              />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuGroup>
              <DropdownMenuItem
                disabled={pending}
                onClick={() =>
                  act(
                    () => runAutomationNow(automation.id),
                    `${automation.name} is running`
                  )
                }
              >
                <PlayIcon />
                Run now
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setDeleting(true)}
              >
                <Trash2Icon />
                Delete
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ItemActions>
      <AutomationDialog
        chats={chats.filter((one) => one.members.length > 0)}
        automation={automation}
        open={editing}
        onOpenChange={setEditing}
      />
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {automation.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops running. What it already did stays in the chat.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                act(() => deleteAutomation(automation.id), "Automation deleted")
              }
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Item>
  )
}
