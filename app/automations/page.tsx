import { auth } from "@clerk/nextjs/server"

import { AutomationList } from "@/components/automation-list"
import { getAutomations } from "@/queries/automations"
import { getUserChats } from "@/queries/bot"

export default async function Page() {
  await auth.protect()
  const [automations, chats] = await Promise.all([
    getAutomations(),
    getUserChats(),
  ])

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <h1 className="font-display text-heading">Automations</h1>
      <AutomationList
        automations={automations}
        chats={chats.map(({ id, title, kind, members }) => ({
          id,
          title,
          kind,
          members,
        }))}
      />
    </div>
  )
}
