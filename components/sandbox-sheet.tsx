"use client"

import { CpuIcon } from "lucide-react"

import {
  SandboxMonitor,
  type MonitorSandbox,
} from "@/components/sandbox-monitor"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import type { ChatWithBot } from "@/chats/queries"

// The sandboxes a chat's bots work in, one each however many bots share it.
export function chatSandboxes(chat: ChatWithBot): MonitorSandbox[] {
  const byId = new Map<string, MonitorSandbox>()
  for (const member of chat.members) {
    if (!member.sandbox) continue
    const known = byId.get(member.sandbox.id)
    const bot = { id: member.id, name: member.name, avatar: member.avatar }
    if (known) known.bots.push(bot)
    else byId.set(member.sandbox.id, { ...member.sandbox, bots: [bot] })
  }
  return [...byId.values()]
}

// The chat header's live view of its sandboxes. Polling runs only while the
// sheet is open.
export function SandboxSheet({ chat }: { chat: ChatWithBot }) {
  const sandboxes = chatSandboxes(chat)
  if (sandboxes.length === 0) return null
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Sandboxes"
            title="Sandboxes"
          />
        }
      >
        <CpuIcon />
      </SheetTrigger>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Sandboxes</SheetTitle>
        </SheetHeader>
        <div className="px-4 pb-4">
          <SandboxMonitor sandboxes={sandboxes} />
        </div>
      </SheetContent>
    </Sheet>
  )
}
