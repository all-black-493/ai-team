"use client"

import { CalendarClockIcon } from "lucide-react"

import { AutomationList } from "@/components/automation-list"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import type { ChatWithBot } from "@/chats/queries"
import type { UserAutomation } from "@/queries/automations"

// The chat header's list of the chat's automations.
export function ChatAutomations({
  chat,
  automations,
}: {
  chat: ChatWithBot
  automations: UserAutomation[]
}) {
  if (chat.members.length === 0) return null
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Automations"
            title="Automations"
          />
        }
      >
        <CalendarClockIcon />
      </SheetTrigger>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Automations</SheetTitle>
        </SheetHeader>
        <div className="px-4 pb-4">
          <AutomationList
            automations={automations}
            chatId={chat.id}
            chats={[
              {
                id: chat.id,
                title: chat.title,
                kind: chat.kind,
                members: chat.members.map(({ id, name, avatar }) => ({
                  id,
                  name,
                  avatar,
                })),
              },
            ]}
          />
        </div>
      </SheetContent>
    </Sheet>
  )
}
