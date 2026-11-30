import { messageOf, readSandbox } from "@/lib/sandbox"
import { ownedSandboxes } from "@/queries/sandboxes"

// The live monitor polls this: how each of the user's sandboxes is doing
// right now. A stopped sandbox reports its state and no usage.
export async function GET(request: Request) {
  const ids =
    new URL(request.url).searchParams
      .get("ids")
      ?.split(",")
      .filter(Boolean)
      .slice(0, 50) ?? []
  const rows = await ownedSandboxes(ids)
  const readings = Object.fromEntries(
    await Promise.all(
      rows.map(async (row) => {
        try {
          return [row.id, await readSandbox(row.daytonaId)] as const
        } catch (error) {
          return [row.id, { error: messageOf(error) }] as const
        }
      })
    )
  )
  return Response.json(
    { readings },
    { headers: { "Cache-Control": "private, no-store" } }
  )
}
