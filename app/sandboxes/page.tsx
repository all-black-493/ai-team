import { auth } from "@clerk/nextjs/server"
import { ServerIcon } from "lucide-react"

import { SandboxMonitor } from "@/components/sandbox-monitor"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { getUserSandboxes } from "@/queries/sandboxes"

export default async function Page() {
  await auth.protect()
  const sandboxes = await getUserSandboxes()

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8">
      <h1 className="font-display text-heading">Sandboxes</h1>
      {sandboxes.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ServerIcon />
            </EmptyMedia>
            <EmptyTitle>No sandboxes yet</EmptyTitle>
            <EmptyDescription>
              Each bot gets one when you create it.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <SandboxMonitor
          sandboxes={sandboxes}
          summary
          className="md:grid-cols-2"
        />
      )}
    </main>
  )
}
